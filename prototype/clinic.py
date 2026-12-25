"""Local HLT-07 demo. All simulated events and visits share one SQLite transaction."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
import sqlite3
import time

MSK = timezone(timedelta(hours=3))
START = int(datetime(2026, 12, 17, 10, tzinfo=MSK).timestamp())
PATIENTS = {"P-01": "POL-01", "P-02": "POL-02"}
MODES = ("auto", "manual", "deny", "saved", "missing", "timeout", "invalid")
DELAYS = (5, 15, 30)
SCHEMA = Path(__file__).resolve().parents[1] / "materials" / "booking.sql"
EXTRA = """
CREATE TABLE config(id INTEGER PRIMARY KEY, anchor INTEGER, wall INTEGER, running INTEGER,
                    mode TEXT, mis TEXT, generation INTEGER);
CREATE TABLE mis(id INTEGER PRIMARY KEY AUTOINCREMENT, patient TEXT, token TEXT,
                 slot TEXT, active INTEGER DEFAULT 1, UNIQUE(patient,token));
CREATE UNIQUE INDEX mis_one_active ON mis(slot) WHERE active=1;
CREATE TABLE provider(req TEXT PRIMARY KEY, result TEXT, ready INTEGER, push INTEGER);
CREATE TABLE events(seq INTEGER PRIMARY KEY, at INTEGER, req TEXT, kind TEXT,
                    result TEXT, attempt INTEGER, duration INTEGER, next_at INTEGER);
CREATE TABLE timers(req TEXT, at INTEGER, kind TEXT, PRIMARY KEY(req,kind));
CREATE TABLE sessions(token TEXT PRIMARY KEY, role TEXT);
"""

def local(t):
    return datetime.fromtimestamp(t, MSK)

def utc(t):
    return datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

def epoch(s):
    return int(datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp())

def deadline(start, visit):
    d, remaining = local(start), 4 * 3600
    while remaining:
        opening = d.replace(hour=9, minute=0, second=0, microsecond=0)
        closing = opening + timedelta(hours=9)
        if d.weekday() >= 5 or d >= closing:
            d = opening + timedelta(days=1)
            continue
        d = max(d, opening)
        part = min(int((closing-d).total_seconds()), remaining)
        remaining -= part
        d += timedelta(seconds=part)
    return min(int(d.timestamp()), visit)

def classify(row, now, result, previous=None):
    if row is None:
        return "UNKNOWN_REQUEST"
    if row["visit"] != "CONFIRMED" or not row["current_revision"]:
        return "STALE"
    if previous:
        return "DUPLICATE" if previous == result else "CONFLICT"
    if row["payment_mode"] == "SELF_PAY":
        return "PAYMENT_FIXED"
    if row["status"] == "EXPIRED" or now >= epoch(row["decision_due_at"]):
        return "LATE"
    if row["status"] not in ("PENDING", "PAUSED"):
        return "STALE"
    return "APPLY"

class Problem(Exception):
    def __init__(self, status, code):
        self.status, self.code = status, code
        super().__init__(code)

class Clinic:
    def __init__(self, db):
        self.db = sqlite3.connect(db, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.sql = self.db.execute
        self.sql("PRAGMA foreign_keys=ON")
        if not self.one("SELECT 1 FROM sqlite_master WHERE name='config'"):
            self.db.executescript(SCHEMA.read_text() + EXTRA)
            with self.db:
                self.reset("auto", "ok", True)
        else:
            # Resume the saved clock; a long idle period never restarts the retry budget.
            with self.db:
                self.process(self.now())

    def one(self, q, args=()):
        return self.sql(q, args).fetchone()

    def cfg(self):
        return self.one("SELECT * FROM config WHERE id=1")

    def now(self):
        c = self.cfg()
        return c["anchor"] + (max(0, int(time.time()) - c["wall"]) if c["running"] and c["wall"] else 0)

    def set_clock(self, now, run):
        c = self.cfg()
        self.sql("UPDATE config SET anchor=?,wall=?,running=?",
                 (now, int(time.time()) if (c["wall"] or now != START) else None, int(run)))

    def reset(self, mode, mis, run):
        old = self.cfg()
        for table in ("timers", "events", "provider", "notification", "insurer_decision",
                      "approval_request", "appointment", "booking_command", "mis", "slot", "policy", "patient"):
            self.sql("DELETE FROM " + table)
        self.sql("DELETE FROM sqlite_sequence WHERE name='mis'")
        self.sql("INSERT OR REPLACE INTO config VALUES(1,?,NULL,?,?,?,?)",
                 (START, int(run), mode, mis, old["generation"]+1 if old else 1))
        for p, policy in PATIENTS.items():
            self.sql("INSERT INTO patient VALUES(?)", (p,))
            self.sql("INSERT INTO policy VALUES(?,?)", (policy,p))
        # One working week. S-17 is the case slot.
        k = 20
        for day in range(21,26):
            for h,m in [(9,0),(9,30),(10,30),(11,0),(11,30),(12,0),(13,30),(14,0),(14,30),(15,0),(16,0),(17,30)]:
                t = int(datetime(2026,12,day,h,m,tzinfo=MSK).timestamp())
                sid = "S-17" if (day,h,m)==(22,14,30) else f"S-{k}"
                k += 1
                self.sql("INSERT INTO slot VALUES(?,'C-01','D-07','SV-01',?,?,2500)",
                         (sid,utc(t),utc(t+1800)))

    def log(self, t, req, kind, result, attempt=None, duration=0, nxt=None):
        self.sql("INSERT INTO events(at,req,kind,result,attempt,duration,next_at) VALUES(?,?,?,?,?,?,?)",
                 (t,req,kind,result,attempt,duration,nxt))

    def schedule(self, req, at, kind):
        self.sql("INSERT OR REPLACE INTO timers VALUES(?,?,?)",(req,at,kind))

    def plan(self, req, status, action=None, at=None):
        self.sql("DELETE FROM timers WHERE req=? AND kind IN ('POST','GET','TIMEOUT')",(req,))
        if action and at >= epoch(self.request(req)["decision_due_at"]):
            action, at = None, None
        self.sql("UPDATE approval_request SET status=?,next_action=?,next_at=? WHERE id=?",
                 (status,action,utc(at) if at else None,req))
        if action:
            self.schedule(req,at,action)
        if status not in ("PENDING","PAUSED"):
            self.sql("DELETE FROM timers WHERE req=? AND kind='EXPIRE'",(req,))

    def request(self, req):
        return self.one("""SELECT r.*,a.status AS visit,a.payment_mode,
            r.revision=(SELECT max(revision) FROM approval_request WHERE appointment_id=a.id) AS current_revision
            FROM approval_request r JOIN appointment a ON r.appointment_id=a.id WHERE r.id=?""",(req,))

    def decide(self, req, result, t):
        r = self.request(req)
        old = self.one("SELECT decision FROM insurer_decision WHERE request_id=?",(req,))
        reason = classify(r,t,result,old[0] if old else None)
        if reason != "APPLY":
            if reason == "LATE" and r["status"] in ("PENDING","PAUSED"):
                self.plan(req,"EXPIRED")
            self.log(t,req,"EVENT",reason)
            return reason
        ok = result == "APPROVED"
        self.plan(req,result)
        self.sql("INSERT INTO insurer_decision VALUES(?,?,?,?,?)",
                 (req,result,None if ok else "NOT_IN_PROGRAM","L-"+req[2:] if ok else None,utc(t)))
        if ok:
            self.sql("UPDATE appointment SET payment_mode='DMS' WHERE id=?",(r["appointment_id"],))
            self.log(t,req,"MIS","LETTER")
        self.sql("INSERT INTO notification VALUES(?,'DECISION',?)",(req,utc(t)))
        self.log(t,req,"EVENT",result)
        return result

    def failure(self, req, t, n, code):
        paused = n == 4 or code == "422"
        delay = 900 if paused else DELAYS[n-1]
        self.plan(req,"PAUSED" if paused else "PENDING","GET" if paused else "POST",t+delay)
        nxt = self.request(req)["next_at"]
        self.log(t,req,"POST",code,n,3000 if code=="TIMEOUT" else 0,epoch(nxt) if nxt else None)

    def send(self, req, t):
        mode = self.cfg()["mode"]
        n = self.request(req)["post_count"]+1
        self.sql("UPDATE approval_request SET post_count=?,next_action=NULL,next_at=NULL WHERE id=?",(n,req))
        if mode in ("saved","auto","manual","deny"):
            due = None if mode=="manual" else t+(60 if mode=="saved" else 10)
            created = self.sql("INSERT OR IGNORE INTO provider VALUES(?,NULL,?,?)",
                               (req,due,int(mode!="saved"))).rowcount
            if created and due:
                self.schedule(req,due,"REJECT" if mode=="deny" else "ACCEPT")
        if mode=="timeout":
            self.schedule(req,t+3,"TIMEOUT")
        elif mode in ("saved","missing","invalid"):
            self.failure(req,t,n,"422" if mode=="invalid" else "503")
        else:
            self.plan(req,"PENDING","GET",t+900)
            self.log(t,req,"POST","202",n,0,t+900)

    def process(self, end, jump=False):
        while True:
            job = self.one("""SELECT * FROM timers WHERE at<=? ORDER BY at,
                        CASE kind WHEN 'EXPIRE' THEN 0 WHEN 'ACCEPT' THEN 1 WHEN 'REJECT' THEN 1 ELSE 2 END
                        LIMIT 1""",(end,))
            if not job:
                return
            req,t,kind = job
            self.sql("DELETE FROM timers WHERE req=? AND kind=?",(req,kind))
            r = self.request(req)
            if kind in ("ACCEPT","REJECT"):
                result = "APPROVED" if kind=="ACCEPT" else "DENIED"
                self.sql("UPDATE provider SET result=? WHERE req=?",(result,req))
                if self.one("SELECT push FROM provider WHERE req=?",(req,))[0]:
                    self.decide(req,result,t if jump else end)
                continue
            if not r or r["status"] not in ("PENDING","PAUSED"):
                continue
            if not jump and kind in ("POST","GET"):
                t = end
            if t >= epoch(r["decision_due_at"]) or kind=="EXPIRE":
                self.plan(req,"EXPIRED")
                self.log(t,req,"TIMER","EXPIRED")
            elif kind=="POST":
                self.send(req,t)
            elif kind=="TIMEOUT":
                self.failure(req,t,r["post_count"],"TIMEOUT")
            elif kind=="GET":
                p = self.one("SELECT result FROM provider WHERE req=?",(req,))
                code = "404" if not p else p["result"] or "PENDING"
                if code in ("APPROVED","DENIED"):
                    self.log(t,req,"GET",code)
                    self.decide(req,code,t)
                else:
                    self.plan(req,r["status"],"GET",t+900)
                    nxt = self.request(req)["next_at"]
                    self.log(t,req,"GET",code,nxt=epoch(nxt) if nxt else None)

    def slots(self, now):
        return [{"id":s["id"],"start":epoch(s["starts_at"]),"available":bool(s["free"] and epoch(s["starts_at"])>now)}
                for s in self.sql("""SELECT s.*,m.id IS NULL AS free FROM slot s
                  LEFT JOIN mis m ON m.slot=s.id AND m.active=1 ORDER BY starts_at""")]

    def card(self, role, bid):
        r = self.one("""SELECT a.id,a.status,a.payment_mode,a.slot_id,s.*,r.id AS req,
              r.status AS dms,r.decision_due_at,d.reason_code
              FROM appointment a JOIN slot s ON s.id=a.slot_id
              JOIN approval_request r ON r.appointment_id=a.id
              LEFT JOIN insurer_decision d ON d.request_id=r.id
              WHERE a.patient_id=? AND a.id=? ORDER BY r.revision DESC""",(role,bid))
        if not r:
            raise Problem(404,"NOT_FOUND")
        return dict(bookingId=r["id"],slotId=r["slot_id"],clinic="Клиника № 1",doctor="Терапевт № 7",
                    service="Первичный прием терапевта",startsAt=local(epoch(r["starts_at"])).isoformat(),
                    endsAt=local(epoch(r["ends_at"])).isoformat(),priceRub=r["price_rub"],status=r["status"],
                    paymentMode=r["payment_mode"],dmsStatus=r["dms"],reasonCode=r["reason_code"],
                    decisionDueAt=local(epoch(r["decision_due_at"])).isoformat())

    def book(self, p, key, body, t):
        sid = body.get("slotId")
        if not key or len(key)>100:
            raise Problem(400,"KEY_REQUIRED")
        if body.get("policyId")!=PATIENTS[p]:
            raise Problem(403,"POLICY_FORBIDDEN")
        cmd = self.one("SELECT * FROM booking_command WHERE patient_id=? AND command_key=?",(p,key))
        if cmd:
            if cmd["slot_id"]!=sid or cmd["service_id"]!=body.get("serviceId"):
                raise Problem(409,"KEY_REUSED")
            existing = self.one("SELECT id FROM appointment WHERE patient_id=? AND command_key=?",(p,key))
            if existing:
                return 200,self.card(p,existing[0])
        slot = self.one("SELECT * FROM slot WHERE id=? AND service_id=?",(sid,body.get("serviceId")))
        if not slot:
            raise Problem(400,"BAD_SLOT")
        if t>=epoch(slot["starts_at"]):
            raise Problem(409,"SLOT_TAKEN")
        if not cmd:
            self.sql("INSERT INTO booking_command VALUES(?,?,?,'SV-01',?,?)",(p,key,sid,PATIENTS[p],utc(t)))
        prior = self.one("SELECT * FROM mis WHERE patient=? AND token=?",(p,key))
        if not prior:
            if self.one("SELECT 1 FROM mis WHERE slot=? AND active=1",(sid,)):
                return 409,{"error":"SLOT_TAKEN"}
            mode = self.cfg()["mis"]
            if mode=="busy":
                self.sql("INSERT INTO mis(patient,token,slot) VALUES('outside',?,?)",(sid,sid))
                return 409,{"error":"SLOT_TAKEN"}
            mid = self.sql("INSERT INTO mis(patient,token,slot) VALUES(?,?,?)",(p,key,sid)).lastrowid
            if mode=="lost":
                self.log(t,"M-"+str(100+mid),"MIS","TIMEOUT",1,3000)
                return 504,{"error":"MIS_TIMEOUT"}
        else:
            mid = prior["id"]
        num=str(100+mid)
        bid,req="B-"+num,"R-"+num
        self.sql("""INSERT INTO appointment VALUES(?,?,?,?,?,?,'CONFIRMED','UNDECIDED',?)""",
                 (bid,"M-"+num,p,key,sid,PATIENTS[p],utc(t)))
        due = deadline(t,epoch(slot["starts_at"]))
        self.sql("INSERT INTO approval_request VALUES(?,?,1,'PENDING',?,?,0,'POST',?)",
                 (req,bid,utc(t),utc(due),utc(t)))
        self.schedule(req,t,"POST")
        self.schedule(req,due,"EXPIRE")
        self.sql("UPDATE config SET wall=coalesce(wall,?)",(int(time.time()),))
        self.log(t,req,"MIS","CONFIRMED")
        return 201,self.card(p,bid)

    def pay(self, p, bid, t):
        card = self.card(p,bid)
        if card["paymentMode"]=="SELF_PAY":
            return 200,card
        if (card["status"]!="CONFIRMED" or t>=epoch(card["startsAt"]) or
            card["dmsStatus"] not in ("PAUSED","DENIED","EXPIRED")):
            return 409,dict(card,error="PAYMENT_LOCKED")
        req = self.one("SELECT id FROM approval_request WHERE appointment_id=? ORDER BY revision DESC",(bid,))[0]
        self.sql("UPDATE appointment SET payment_mode='SELF_PAY' WHERE id=?",(bid,))
        if card["dmsStatus"]=="PAUSED":
            self.plan(req,"CLOSED")
        self.log(t,req,"PAYMENT","SELF_PAY")
        return 200,self.card(p,bid)

    def journal(self,t):
        count=self.one("""SELECT count(*) FROM events WHERE kind='POST' AND result IN ('503','TIMEOUT')
                        AND at>? AND at<=?""",(t-300,t))[0]
        return dict(now=t,alert=count>=3,failures=count,events=[dict(e) for e in self.sql(
            "SELECT * FROM events ORDER BY seq DESC LIMIT 100")])

    def overview(self):
        t=self.now()
        rows = [dict(r) for r in self.sql("""SELECT r.id,r.status,r.appointment_id,r.post_count,r.next_at,
                r.next_action,r.decision_due_at,a.payment_mode,a.status AS visit,
                p.req IS NOT NULL AS received,p.result FROM approval_request r
                JOIN appointment a ON a.id=r.appointment_id LEFT JOIN provider p ON p.req=r.id
                ORDER BY r.rowid DESC""")]
        return dict(self.journal(t), config=dict(self.cfg()), requests=rows,
                    letters=self.one("SELECT count(*) FROM insurer_decision WHERE letter_id IS NOT NULL")[0],
                    notifications=self.one("SELECT count(*) FROM notification")[0])

    def control(self, data):
        action=data.get("action")
        t=self.now()
        if action in ("reset","config"):
            mode,mis=data.get("mode"),data.get("mis")
            if mode not in MODES or mis not in ("ok","lost","busy"):
                raise Problem(400,"INVALID_MODE")
            if action=="reset":
                self.reset(mode,mis,bool(data.get("run")))
            else:
                self.sql("UPDATE config SET mode=?,mis=?",(mode,mis))
        elif action=="clock":
            t2=data.get("to",t)
            if not isinstance(t2,int) or not t<=t2<=START+14*86400:
                raise Problem(400,"INVALID_TIME")
            self.process(t2,jump=True)
            self.set_clock(t2,bool(data.get("run")))
        elif action in ("APPROVED","DENIED","cancel"):
            req=data.get("requestId")
            r=self.request(req)
            if not r:
                raise Problem(404,"NOT_FOUND")
            if action=="cancel":
                bid=r["appointment_id"]
                self.sql("UPDATE mis SET active=0 WHERE id=?",(int(bid[2:])-100,))
                self.sql("UPDATE appointment SET status='CANCELLED' WHERE id=?",(bid,))
                if r["status"] in ("PENDING","PAUSED"):
                    self.plan(req,"CLOSED")
                self.log(t,req,"MIS","CANCELLED")
            else:
                self.sql("DELETE FROM timers WHERE req=? AND kind IN ('ACCEPT','REJECT')",(req,))
                self.sql("UPDATE provider SET result=coalesce(result,?) WHERE req=?",(action,req))
                self.decide(req,action,t)
        else:
            raise Problem(400,"INVALID_COMMAND")
        return self.overview()
