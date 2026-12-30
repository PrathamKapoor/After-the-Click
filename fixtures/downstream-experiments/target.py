"""Synthetic local asynchronous order worker. Explicit test-only fault switches."""
import argparse,json,sqlite3,time,os
from pathlib import Path
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
p=argparse.ArgumentParser()
p.add_argument('--db',required=True);p.add_argument('--key',required=True)
p.add_argument('--action',required=True,choices=['submit','worker','worker-fail','worker-hold','webhook-server','rollback-hold','retry'])
p.add_argument('--seed-duplicate',action='store_true');p.add_argument('--release')
a=p.parse_args()
def db(): return sqlite3.connect(a.db,timeout=2)
with db() as c:
 c.executescript("CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY,key TEXT); CREATE TABLE IF NOT EXISTS jobs(id INTEGER PRIMARY KEY,key TEXT,state TEXT); CREATE TABLE IF NOT EXISTS deliveries(id INTEGER PRIMARY KEY,key TEXT); CREATE TABLE IF NOT EXISTS failed_attempts(id INTEGER PRIMARY KEY,key TEXT);")
def insert(c,table,n=1):
 for _ in range(n):c.execute("INSERT INTO "+table+"(key) VALUES(?)",(a.key,))
def dispatch(c):
 prior=c.execute('SELECT count(*) FROM deliveries WHERE key=?',(a.key,)).fetchone()[0]
 if a.seed_duplicate:insert(c,'deliveries',2 if prior==0 else 1)
 elif prior==0:insert(c,'deliveries')
if a.action=='submit':
 with db() as c:insert(c,'orders');c.execute("INSERT INTO jobs(key,state) VALUES(?, 'pending')",(a.key,))
elif a.action=='worker-fail':
 with db() as c:insert(c,'failed_attempts')
 raise SystemExit(75)
elif a.action in ('worker','worker-hold'):
 with db() as c:
  pending=c.execute("SELECT id FROM jobs WHERE key=? AND state='pending'",(a.key,)).fetchone()
  if pending:dispatch(c)
  if pending and a.action=='worker':c.execute("UPDATE jobs SET state='complete' WHERE id=?",(pending[0],))
 if a.action=='worker-hold':
  # Delivery committed; acknowledgment not written. Host kills this process.
  print('checkpoint-ready',flush=True)
  while True:time.sleep(.05)
elif a.action=='webhook-server':
 class Handler(BaseHTTPRequestHandler):
  def log_message(self,*_):pass
  def do_POST(self):
   if self.path!='/webhook':self.send_error(404);return
   n=int(self.headers.get('Content-Length','0'))
   if not 0<n<=1024:self.send_error(400);return
   data=json.loads(self.rfile.read(n))
   if data!={'event_id':a.key}:self.send_error(400);return
   with db() as c:
    prior=c.execute('SELECT count(*) FROM deliveries WHERE key=?',(a.key,)).fetchone()[0]
    if a.seed_duplicate or prior==0:insert(c,'deliveries')
   body=b'{"accepted":true}'
   self.send_response(200);self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
 server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
 print(json.dumps({'port':server.server_port}),flush=True)
 server.serve_forever()
elif a.action=='rollback-hold':
 c=db();c.execute('BEGIN IMMEDIATE');insert(c,'orders')
 print('rollback-ready',flush=True)
 # Wait for host-controlled barrier; independent observer tests lock and read.
 deadline=time.monotonic()+5
 while not Path(a.release).exists() and time.monotonic()<deadline:time.sleep(.01)
 if not Path(a.release).exists():c.rollback();c.close();raise SystemExit(76)
 c.rollback();c.close();raise SystemExit(75)
elif a.action=='retry':
 with db() as c:insert(c,'orders',2 if a.seed_duplicate else 1)
