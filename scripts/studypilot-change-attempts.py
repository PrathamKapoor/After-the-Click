"""Build 45: actual StudyPilot repeated reviewed memory-save interaction."""
import argparse, json, os, pathlib, secrets, sys, threading, urllib.error, urllib.request
p=argparse.ArgumentParser(); p.add_argument('--source',required=True); p.add_argument('--correlation-key',required=True)
a=p.parse_args();sys.path.insert(0,a.source)
from server import create_server
work=pathlib.Path(os.environ['ATC_WORK_DIR'])
token=secrets.token_urlsafe(24)
server,_=create_server(work/'study.db',identities={token:(a.correlation_key,'owner')})
thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
def post():
    req=urllib.request.Request(f'http://127.0.0.1:{server.server_port}/api/change',data=json.dumps({'op':'save','field':'AVL rotations','rev':0,'value':'needs practice'}).encode(),headers={'Content-Type':'application/json','Authorization':'Bearer '+token})
    try:
        with urllib.request.urlopen(req,timeout=5) as response:return response.status,json.load(response)
    except urllib.error.HTTPError as exc:return exc.code,json.load(exc)
try:
    first,_=post();second,_=post()
    if first!=200 or second not in (200,409):raise RuntimeError('Unexpected memory-save response')
    # Child telemetry only; an independent collector must verify actual effect.
    print(json.dumps({'terminalHTTP':[first,second],'operation':'POST /api/change','submittedRevision':0}))
finally:
    server.shutdown();server.server_close();thread.join(timeout=5)
