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
    c.executescript('create table if not exists labels(id integer primary key,owner text,k text);create table if not exists replies(cache_key text primary key,response integer)')
    token=json.dumps([owner,key]) if not MUTATION else os.urandom(12).hex()
    hit=c.execute('select response from replies where cache_key=?',(token,)).fetchone()
    if hit is None:
        label=c.execute('insert into labels(owner,k) values(?,?)',(owner,key)).lastrowid
        c.execute('insert into replies values(?,?)',(token,label))
done()
