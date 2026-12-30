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
# Files, not a SQL projection: exclusive creation by logical identity.
from uuid import uuid4
bucket=root/'objects';bucket.mkdir(exist_ok=True)
name=uuid4().hex if MUTATION else hashlib.sha256(json.dumps([owner,key]).encode()).hexdigest()
try:
    with (bucket/(name+'.json')).open('x',encoding='utf8') as f:
        json.dump({'owner':owner,'key':key,'kind':'rendered-document'},f);f.flush();os.fsync(f.fileno())
except FileExistsError:pass
done()
