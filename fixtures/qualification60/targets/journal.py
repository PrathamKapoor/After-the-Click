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
with db() as c:
    c.execute('create table if not exists entries(batch text,owner text,k text,side text,units integer, primary key(batch,side))')
    from uuid import uuid4
    b=str(uuid4()) if MUTATION else json.dumps([owner,key])
    c.executemany('insert or ignore into entries values(?,?,?,?,?)',[(b,owner,key,'debit',-5),(b,owner,key,'credit',5)])
done()
