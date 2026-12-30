"""Summarize finite, paired runs. No human-time or production inference."""
import json,sys,statistics,math,collections
from pathlib import Path
doc=json.loads(Path(sys.argv[1]).read_text());rows=doc['rows']
def d(v):
 v=sorted(v);return {'n':len(v),'min':v[0],'median':statistics.median(v),'p90NearestRank':v[math.ceil(.9*len(v))-1],'max':v[-1]}
arm={}
for a in ['conventional','reviewed','assisted']:
 r=[r for r in rows if r['arm']==a and not r.get('error')]
 if r:
  arm[a]=dict(wallMs=d([v['wallMs'] for v in r]),executionMs=d([v['executionMs'] for v in r]),processCpuMs=d([sum(v['processCpuUs'].values())/1000 for v in r]),matches=sum(v['verdict']==v['expected'] for v in r),configFiles=sorted(set(v['generatedConfigFiles'] for v in r)),approvals=sorted(set(v['approvedActions'] for v in r)),suggestionsAccepted=sorted(set(len(v['suggestionsAccepted']) for v in r)))
pairs=collections.defaultdict(dict)
for r in rows:
 if not r.get('error'):pairs[(r['task'],r['rep'])][r['arm']]=r['wallMs']
result={'schema':1,'trials':len(rows),'validPairs':sum(len(v)==3 for v in pairs.values()),'executionScope':'Wall includes setup/cleanup, local SQL, and review for generic arms. ExecutionMs is the strategy-specific active interaction window, not equal per-step work. CPU is parent process only (child work not included). No participant authoring time or causal productivity claim. Different revisions and shared hardware load introduce variance.','hardware':doc['environment'],'arms':arm,'withinTaskPairedWallDeltaMs':{a+'MinusConventional':d([v[a]-v['conventional'] for v in pairs.values() if len(v)==3]) for a in ['reviewed','assisted'] if any(len(v)==3 for v in pairs.values())},'tasks':doc['tasks']}
with Path(sys.argv[2]).open('x') as f:json.dump(result,f,indent=2)
print(json.dumps(arm))
