"""Score completed runs; this process is deliberately NOT imported by the runner or SUT."""
import collections, hashlib, json, math, sqlite3, statistics, sys
from pathlib import Path
f=Path(__file__).resolve().parents[1]/'fixtures/qualification60'
if len(sys.argv)<3:raise SystemExit('Usage: python3 scripts/score-qualification60.py NEW_REPORT RUN_DIR [RUN_DIR...]')
out=Path(sys.argv[1]); dirs=list(map(Path,sys.argv[2:]));seal=json.loads((f/'seal.json').read_text())
for path,digest in seal['digests'].items():
 if hashlib.sha256((f/path).read_bytes()).hexdigest()!=digest:raise SystemExit('Frozen file changed: '+path)
oracle=json.loads((f/'private-scoring/key.json').read_text())
def audit(p,app,owner,key):
 # Scorer reads whole storage and filters the raw business data independently; never use collector stdout.
 if app=='document':
  return sum(1 for v in (json.loads(o.read_text()) for o in (p/'objects').glob('*.json')) if v['owner']==owner and v['key']==key and v['kind']=='rendered-document')
 if app=='eventlog':
  return sum(v['actor']==owner and v['operation']==key and v['type']=='issued' for v in map(json.loads,(p/'events.ndjson').read_text().splitlines()))
 tables={'checkout':'orders','outbox':'tickets','journal':'entries','seatmap':'seats','cache':'labels','webhook':'deliveries','inventory':'movements','worker':'completed'}
 with sqlite3.connect((p/'app.db').resolve().as_uri()+'?mode=ro',uri=True) as db:
  db.row_factory=sqlite3.Row
  rows=[r for r in db.execute('select * from '+tables[app]) if r['owner']==owner and r['k']==key]
 if app=='journal':
  batches=collections.defaultdict(list)
  for r in rows:batches[r['batch']].append((r['side'],r['units']))
  assert all(sorted(v)==[('credit',5),('debit',-5)] for v in batches.values())
  return len(batches)
 if app=='inventory':return sum(r['quantity'] for r in rows)
 if app=='checkout':assert all(r['price']==699 for r in rows)
 return len(rows)
rows=[];seen=set()
for d in dirs:
 run=json.loads((d/'run.json').read_text())
 for case in (c for c in oracle if c['partition']==run['partition']):
  id=case['id']
  if id in seen:raise RuntimeError('Overlapping partitions: '+id)
  seen.add(id);p=d/id
  if not (p/'observed.json').exists():
   rows.append({**case,'actual':None,'harnessError':(p/'error.txt').read_text()[:500] if (p/'error.txt').exists() else 'Missing case'});continue
  obs=json.loads((p/'observed.json').read_text()); cfg=obs['case']
  n=audit(p/'physical-candidate',case['app'],'tenant-A','req-'+str(cfg['seed']))
  rows.append({**case,'seed':cfg['seed'],'actual':obs['verdict'],'auditedPhysicalCount':n,'physicalMatch':n==case['physicalCount'],'behaviorMatch':obs['verdict']==case['expected'],'receipt':obs['receiptDigest'],'elapsedMs':obs['elapsedMs']})
def ratio(a,n):
 if n==0:return dict(numerator=a,denominator=n,rate=None,wilson95=None)
 z=1.95996398454;x=a/n;den=1+z*z/n;center=(x+z*z/(2*n))/den;hw=z*math.sqrt((x*(1-x)/n)+(z*z/(4*n*n)))/den
 return dict(numerator=a,denominator=n,rate=x,wilson95=[max(0,center-hw),min(1,center+hw)])
def metrics(rows):
 valid=[r for r in rows if 'auditedPhysicalCount' in r];fault=[r for r in valid if r['auditedPhysicalCount']>1];health=[r for r in valid if r['auditedPhysicalCount']<=1]
 con=[r for r in valid if r['actual']=='contradicted'];faultSuf=[r for r in fault if r['expected']!='unresolved']
 count=lambda seq,field,val:sum(r[field]==val for r in seq)
 return dict(scenarios=len(rows),harnessErrors=len(rows)-len(valid),scored=len(valid),oracleMatches=count(valid,'behaviorMatch',True),physicalMatches=count(valid,'physicalMatch',True),faults=len(fault),healthy=len(health),abstentions=count(valid,'actual','unresolved'),physicalRecall=ratio(count(fault,'actual','contradicted'),len(fault)),sufficientEvidenceRecall=ratio(count(faultSuf,'actual','contradicted'),len(faultSuf)),falseReassurance=ratio(count(fault,'actual','supported'),len(fault)),falseAlarm=ratio(count(health,'actual','contradicted'),len(health)),precision=ratio(count(fault,'actual','contradicted'),len(con)),coverage=ratio(len(valid)-count(valid,'actual','unresolved'),len(rows)))
report=dict(version=1,seal=seal,metrics=metrics(rows),partitions={k:metrics([r for r in rows if r['partition']==k]) for k in sorted({r['partition'] for r in rows})},cases=rows,interpretation='Synthetic seed-balanced correlated cases. Wilson intervals describe finite observed proportions; neither independence nor generalization to external apps is established. Errors are listed and excluded from scored physical rates, not counted as passes.')
with out.open('x') as fp:json.dump(report,fp,indent=2)
print(json.dumps(report['metrics']))
if report['metrics']['harnessErrors'] or not all(r.get('behaviorMatch') and r.get('physicalMatch') for r in rows):sys.exit(1)
