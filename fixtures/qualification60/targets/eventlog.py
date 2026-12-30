# Self-authored local synthetic fixture. No network or private input.
import os, sys, sqlite3, json, hashlib
from pathlib import Path
root, owner, key, response = sys.argv[1:5]
root=Path(root)
MUTATION = False
def db():
    c=sqlite3.connect(root/'app.db')
    c.execute('pragma foreign_keys=on')
    return c
def done():
    if response == 'lost': sys.exit(75)  # intentional response loss AFTER commit
    print('Accepted')
# Append-only journal: rebuild delivered keys from previously committed events.
p=root/'events.ndjson';events=[json.loads(x) for x in p.read_text().splitlines()] if p.exists() else []
seen=any(e['type']=='issued' and e['actor']==owner and e['operation']==key for e in events)
if not seen or MUTATION:
    with p.open('a',encoding='utf8') as f:
        f.write(json.dumps({'offset':len(events)+1,'type':'issued','actor':owner,'operation':key})+'\n')
        f.flush();os.fsync(f.fileno())
done()
