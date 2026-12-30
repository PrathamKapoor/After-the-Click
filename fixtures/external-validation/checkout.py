"""Synthetic independent Python commerce backend. No dependencies or real data."""
import argparse
import json
import sqlite3
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from uuid import uuid4

def init(db_path):
    with sqlite3.connect(db_path) as db:
        db.execute("CREATE TABLE IF NOT EXISTS purchases(id TEXT PRIMARY KEY, request_id TEXT NOT NULL, customer TEXT NOT NULL, item TEXT NOT NULL, qty INTEGER NOT NULL)")
        db.execute("CREATE INDEX IF NOT EXISTS request_owner ON purchases(request_id,customer)")

def make_handler(db_path, variant):
    class Handler(BaseHTTPRequestHandler):
        def respond(self, code, payload):
            data = json.dumps(payload).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            if self.path == '/health':
                self.respond(200, {'status':'ok'})
            else:
                self.respond(404, {'error':'not found'})

        def do_POST(self):
            if self.path != '/checkout':
                return self.respond(404, {'error':'not found'})
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 4096:
                    raise ValueError()
                data = json.loads(self.rfile.read(size))
                rid, customer, item, qty = (data[k] for k in ("request_id","customer","item","qty"))
                if any(not isinstance(s,str) or not s.strip() or len(s)>80 for s in (rid,customer,item)) or type(qty) is not int or not 1<=qty<=5:
                    raise ValueError()
            except (ValueError, KeyError, TypeError, UnicodeError):
                return self.respond(400, {'error':'invalid checkout'})
            with sqlite3.connect(db_path, timeout=5) as db:
                db.execute("BEGIN IMMEDIATE")
                old = db.execute("SELECT id,item,qty FROM purchases WHERE request_id=? AND customer=? ORDER BY rowid", (rid,customer)).fetchone()
                if old and (old[1],old[2]) != (item,qty):
                    return self.respond(409, {'error':'conflicting request'})
                if old and variant=='dedupe':
                    purchase_id = old[0]
                else:
                    purchase_id = str(uuid4())
                    db.execute("INSERT INTO purchases VALUES(?,?,?,?,?)", (purchase_id,rid,customer,item,qty))
                db.commit()
            self.respond(200, {'id':purchase_id, 'message':'Checkout completed'})
        def log_message(self, *_):
            pass
    return Handler

if __name__ == "__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--db", required=True)
    parser.add_argument("--variant", choices=("dedupe","repeat-write"), required=True)
    args=parser.parse_args()
    init(Path(args.db))
    server=ThreadingHTTPServer(("127.0.0.1",0), make_handler(args.db,args.variant))
    print(json.dumps({"url":f"http://127.0.0.1:{server.server_port}"}),flush=True)
    server.serve_forever()
