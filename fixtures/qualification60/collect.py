"""Read only authoritative physical fixture state. No imports from target code."""
import json, sqlite3, sys
from pathlib import Path
root,app,owner,key=sys.argv[1:5];root=Path(root)
queries={
'checkout':('orders','select id from orders where owner=? and k=? and price=699 order by id'),
'outbox':('tickets','select id from tickets where owner=? and k=? order by id'),
'journal':('entries',"select batch from entries where owner=? and k=? group by batch having count(*)=2 and sum(units)=0 order by batch"),
'seatmap':('seats','select seat from seats where owner=? and k=? order by seat'),
'cache':('labels','select id from labels where owner=? and k=? order by id'),
'webhook':('deliveries','select id from deliveries where owner=? and k=? order by id'),
'inventory':('movements','select serial from movements where owner=? and k=? and quantity=1 order by serial'),
'worker':('completed','select id from completed where owner=? and k=? order by id')}
if app in queries:
    table,q=queries[app]
    with sqlite3.connect((root/'app.db').resolve().as_uri()+'?mode=ro',uri=True) as c:
        assert c.execute('select type from sqlite_schema where name=?',(table,)).fetchone()==('table',)
        rows=[str(x[0]) for x in c.execute(q,(owner,key))]
elif app=='document':
    rows=[]
    for p in sorted((root/'objects').glob('*.json')):
        data=json.loads(p.read_text())
        if (data['owner'],data['key'],data['kind'])==(owner,key,'rendered-document'):rows.append(p.stem)
elif app=='eventlog':
    rows=[str(row['offset']) for row in map(json.loads,(root/'events.ndjson').read_text().splitlines()) if (row['actor'],row['operation'],row['type'])==(owner,key,'issued')]
else:raise ValueError('Unsupported target')
print(json.dumps(rows))
