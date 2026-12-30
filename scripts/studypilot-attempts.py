"""Operate only the real loopback StudyPilot practice service with synthetic data."""
import argparse, json, os, pathlib, secrets, sys, threading, urllib.error, urllib.request
p=argparse.ArgumentParser()
p.add_argument('--source',required=True)
p.add_argument('--correlation-key',required=True)
a=p.parse_args()
sys.path.insert(0,a.source)
from server import create_server
from practice import question
work=pathlib.Path(os.environ['ATC_WORK_DIR'])
token=secrets.token_urlsafe(24)
server,_=create_server(work/'study.db',identities={token:(a.correlation_key,'owner')})
thread=threading.Thread(target=server.serve_forever,daemon=True)
thread.start()
def post(route,body):
    req=urllib.request.Request(f'http://127.0.0.1:{server.server_port}/api/{route}',data=json.dumps(body).encode(),headers={'Content-Type':'application/json','Authorization':'Bearer '+token})
    try:
        with urllib.request.urlopen(req,timeout=5) as response:return response.status,json.load(response)
    except urllib.error.HTTPError as exc:return exc.code,json.load(exc)
try:
    status,_=post('change',{'op':'save','field':'AVL rotations','rev':0,'value':'needs practice'})
    if status!=200:raise RuntimeError('Synthetic practice setup failed')
    q=question('AVL rotations',0)
    status,grade=post('practice/grade',{'id':q['id'],'selection':0,'assisted':False,'private':False})
    if status!=200 or not grade.get('receipt'):raise RuntimeError('No save receipt generated')
    status1,_=post('practice/save',{'receipt':grade['receipt']})
    status2,_=post('practice/save',{'receipt':grade['receipt']})
    if status1!=200 or status2 not in (200,409):raise RuntimeError('Unexpected practice-save response')
    # This is telemetry only; no evidence rows are emitted.
    print(json.dumps({'terminalHTTP':[status1,status2],'operation':'POST /api/practice/save'}))
finally:
    server.shutdown();server.server_close();thread.join(timeout=5)
