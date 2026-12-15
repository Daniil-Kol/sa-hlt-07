"""Checks run against a temporary database. No network or demo state required."""
import tempfile
import unittest
from pathlib import Path
from clinic import Clinic, Problem, START, PATIENTS, deadline, local
from server import api

class Check(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.path=Path(self.temp.name)/"test.sqlite"
        self.app=Clinic(self.path)
        self.reset("manual")

    def tearDown(self):
        self.app.db.close()
        self.temp.cleanup()

    def reset(self,mode,mis="ok"):
        with self.app.db:
            self.app.reset(mode,mis,False)

    def book(self,patient="P-01",key="K-101",slot="S-17"):
        with self.app.db:
            code,data=self.app.book(patient,key,dict(slotId=slot,serviceId="SV-01",policyId=PATIENTS[patient]),self.app.now())
            self.app.process(self.app.now())
            return code,data

    def go(self,sec):
        with self.app.db:
            return self.app.control(dict(action="clock",to=START+sec,run=False))

    def event(self,action,req="R-101"):
        with self.app.db:
            return self.app.control(dict(action=action,requestId=req))

    def test_limit(self):
        for sec,expected in [(14399,"APPROVED"),(14400,"EXPIRED"),(18000,"EXPIRED")]:
            with self.subTest(sec=sec):
                self.reset("manual")
                self.book()
                self.go(sec)
                s=self.event("APPROVED")
                self.assertEqual(s["requests"][0]["status"],expected)
                self.assertEqual(s["letters"],int(sec<14400))
                if sec>=14400:
                    self.assertEqual(s["events"][0]["result"],"LATE")
                    self.assertEqual(s["notifications"],0)

    def test_weekend(self):
        fri=START+31*3600
        self.assertEqual(local(deadline(fri,START+9*86400)).strftime("%d %H:%M"),"21 12:00")
        self.assertEqual(deadline(START,START+90),START+90)

    def test_saved_restart(self):
        self.reset("saved")
        self.assertEqual(self.book()[0],201)
        self.assertEqual(self.book()[0],200)
        for t,alert in [(5,False),(20,True),(50,True)]:
            s=self.go(t)
            self.assertEqual(s["alert"],alert)
        self.assertEqual(s["requests"][0]["status"],"PAUSED")
        self.assertEqual(s["requests"][0]["post_count"],4)
        self.app.db.close()
        self.app=Clinic(self.path)
        self.assertFalse(self.go(305)["alert"])
        s=self.go(950)
        self.assertEqual(s["requests"][0]["payment_mode"],"DMS")
        self.assertEqual([x["at"]-START for x in s["events"] if x["kind"]=="POST"],[50,20,5,0])
        self.assertEqual(sum(e["kind"]=="GET" for e in s["events"]),1)
        s=self.event("APPROVED")
        self.assertEqual(s["events"][0]["result"],"DUPLICATE")
        self.assertEqual((s["notifications"],s["letters"]),(1,1))
        self.assertEqual(self.app.pay("P-01","B-101",self.app.now())[0],409)

    def test_no_receipt(self):
        self.reset("missing")
        self.book()
        s=self.go(950)
        self.assertEqual(s["events"][0]["result"],"404")
        self.assertEqual(s["requests"][0]["status"],"PAUSED")
        s=self.go(14400)
        self.assertEqual(s["requests"][0]["status"],"EXPIRED")
        self.assertEqual(s["requests"][0]["post_count"],4)
        self.assertEqual(s["requests"][0]["visit"],"CONFIRMED")

    def test_timeout_and_payment(self):
        self.reset("timeout")
        self.book()
        self.assertEqual(self.go(61)["requests"][0]["status"],"PENDING")
        s=self.go(62)
        self.assertEqual(s["requests"][0]["status"],"PAUSED")
        self.assertEqual([e["at"]-START for e in s["events"] if e["kind"]=="POST"],[62,29,11,3])
        self.assertEqual(self.app.pay("P-01","B-101",START+62)[0],200)
        self.assertEqual(self.event("APPROVED")["events"][0]["result"],"PAYMENT_FIXED")
        self.assertEqual(self.go(1800)["requests"][0]["payment_mode"],"SELF_PAY")

    def test_mis_lost(self):
        self.reset("manual","lost")
        self.assertEqual(self.book()[0],504)
        self.assertFalse(self.app.overview()["requests"])
        self.assertEqual(self.book()[1]["bookingId"],"B-101")
        self.assertEqual(self.book()[0],200)
        self.assertEqual(self.app.one("SELECT count(*) FROM mis")[0],1)

    def test_rebook(self):
        self.book()
        self.assertEqual(self.book("P-02")[0],409)
        self.event("cancel")
        self.assertEqual(self.book("P-02","K-102")[1]["bookingId"],"B-102")
        s=self.event("APPROVED")
        self.assertEqual(s["events"][0]["result"],"STALE")
        self.assertEqual(s["requests"][0]["status"],"PENDING")
        self.assertEqual(s["requests"][1]["visit"],"CANCELLED")

    def test_roles(self):
        self.book()
        for role,code in [("P-02",404),("SUP-01",403),("guest",401)]:
            token=api(self.app,"patient","POST","/session",{},dict(role=role))[1]["token"]
            with self.assertRaises(Problem) as ex:
                api(self.app,"patient","POST","/appointments/B-101/self-pay",{"Authorization":"Bearer "+token},{})
            self.assertEqual(ex.exception.status,code)

    def test_denial(self):
        self.reset("deny")
        self.book()
        s=self.go(10)
        self.assertEqual(s["requests"][0]["status"],"DENIED")
        self.assertEqual(s["letters"],0)
        self.assertEqual(self.app.pay("P-01","B-101",START+10)[1]["paymentMode"],"SELF_PAY")

    def test_stop_after_wrong_input(self):
        self.reset("invalid")
        self.book()
        s=self.go(30)
        self.assertEqual(s["requests"][0]["post_count"],1)
        self.assertEqual(s["requests"][0]["next_action"],"GET")

if __name__=="__main__":
    unittest.main()
