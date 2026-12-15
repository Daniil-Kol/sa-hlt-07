"""Start with python3 prototype/server.py from the repository root."""
import argparse
import json
import mimetypes
import re
import secrets
import threading
import time
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from urllib.parse import urlsplit
from clinic import Clinic, Problem, PATIENTS

BASE = Path(__file__).resolve().parent
WEB = BASE / "public"
LOCK = threading.RLock()

def api(app, port_kind, method, path, headers, data):
    t = app.now()
    app.process(t)
    if port_kind == "demo":
        if path=="/control":
            return 200,app.overview() if method=="GET" else app.control(data)
        raise Problem(404,"NOT_FOUND")
    token = headers.get("Authorization","").removeprefix("Bearer ")
    row = app.one("SELECT role FROM sessions WHERE token=?",(token,))
    role = row[0] if row else None
    if path == "/session" and method=="POST":
        account=data.get("role")
        if account not in ("P-01","P-02","SUP-01","guest"):
            raise Problem(400,"BAD_ROLE")
        app.sql("DELETE FROM sessions WHERE token=?",(token,))
        if account=="guest":
            return 200,dict(role="guest",token="")
        new=secrets.token_urlsafe(24)
        app.sql("INSERT INTO sessions VALUES(?,?)",(new,account))
        return 200,dict(role=account,token=new)
    if not role:
        raise Problem(401,"LOGIN")
    if path=="/journal" and method=="GET" and role=="SUP-01":
        return 200,app.journal(t)
    if role not in PATIENTS or path=="/journal":
        raise Problem(403,"FORBIDDEN")
    if path=="/slots" and method=="GET":
        return 200,dict(slots=app.slots(t),now=t,priceRub=2500,coverage="CHECK_REQUIRED",
                        generation=app.cfg()["generation"])
    if path=="/appointments":
        if method=="POST":
            if "generation" in data and data["generation"]!=app.cfg()["generation"]:
                raise Problem(409,"RESET")
            return app.book(role,headers.get("Idempotency-Key",""),data,t)
        rows=app.sql("SELECT id FROM appointment WHERE patient_id=? ORDER BY rowid DESC",(role,))
        return 200,dict(items=[app.card(role,r[0]) for r in rows],now=t)
    match=re.fullmatch(r"/appointments/(B-\d+)(/self-pay)?",path)
    if match:
        bid=match.group(1)
        if method=="GET" and not match.group(2):
            return 200,dict(app.card(role,bid),now=t)
        if method=="POST" and match.group(2):
            return app.pay(role,bid,t)
    raise Problem(404,"NOT_FOUND")

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):
        pass

    def send(self,status,payload,kind="application/json; charset=utf-8"):
        if not isinstance(payload,bytes):
            payload=json.dumps(payload,ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type",kind)
        self.send_header("Content-Length",str(len(payload)))
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Content-Security-Policy","default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
        self.end_headers()
        try:
            self.wfile.write(payload)
        except (BrokenPipeError,ConnectionResetError):
            pass

    def dispatch(self):
        try:
            host=self.headers.get("Host","")
            if host not in (f"127.0.0.1:{self.server.server_port}",f"localhost:{self.server.server_port}"):
                raise Problem(403,"BAD_HOST")
            path=urlsplit(self.path).path
            if self.command=="GET":
                if path=="/favicon.ico":
                    return self.send(204,b"")
                if path=="/":
                    path="/index.html"
                f=(WEB/path.lstrip("/")).resolve()
                if WEB in f.parents and f.is_file():
                    mime=mimetypes.guess_type(str(f))[0] or "application/octet-stream"
                    if f.suffix==".js":
                        mime="text/javascript; charset=utf-8"
                    raw = f.read_bytes()
                    if path=="/index.html" and self.server.kind=="demo":
                        raw=raw.replace(b'<html lang="ru">', b'<html lang="ru" data-demo="true">')
                    return self.send(200,raw,mime)
            body={}
            if self.command=="POST":
                if self.headers.get("Origin",f"http://{host}")!=f"http://{host}" or self.headers.get_content_type()!="application/json":
                    raise Problem(403,"BAD_ORIGIN")
                size=int(self.headers.get("Content-Length","0"))
                if not 0<size<=8192:
                    raise Problem(400,"BAD_BODY")
                body=json.loads(self.rfile.read(size))
                if not isinstance(body,dict) or any(isinstance(v,(list,dict)) for v in body.values()):
                    raise Problem(400,"BAD_BODY")
            with LOCK, self.server.app.db:
                status,result=api(self.server.app,self.server.kind,self.command,path,self.headers,body)
            if status==504:
                time.sleep(3)
            return self.send(status,result)
        except Problem as e:
            return self.send(e.status,dict(error=e.code))
        except (ValueError,TypeError):
            return self.send(400,dict(error="BAD_BODY"))
        except Exception:
            import traceback
            traceback.print_exc()
            return self.send(500,dict(error="SERVER_ERROR"))

    do_GET=do_POST=dispatch

def run():
    parser=argparse.ArgumentParser()
    parser.add_argument("--port",default=8765,type=int)
    parser.add_argument("--db",type=Path,default=BASE/".state"/"demo.sqlite3")
    args=parser.parse_args()
    args.db.parent.mkdir(exist_ok=True,parents=True)
    app=Clinic(args.db)
    servers=[]
    for port,kind in [(args.port,"patient"),(args.port+1,"demo")]:
        server=ThreadingHTTPServer(("127.0.0.1",port),Handler)
        server.app,server.kind=app,kind
        servers.append(server)
    for server in servers:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        print(server.kind,"http://127.0.0.1:%s/"%server.server_port,flush=True)
    try:
        while True:
            time.sleep(.2)
            with LOCK,app.db:
                app.process(app.now())
    except KeyboardInterrupt:
        for s in servers:
            s.shutdown()
        app.db.close()

if __name__=="__main__":
    run()
