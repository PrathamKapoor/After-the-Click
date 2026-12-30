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
    c.executescript('create table if not exists inbox(id text primary key,owner text,k text); create table if not exists deliveries(id integer primary key,owner text,k text); create trigger if not exists deliver after insert on inbox begin insert into deliveries(owner,k) values (new.owner,new.k); end;')
    from uuid import uuid4
    delivery_id=str(uuid4()) if MUTATION else json.dumps([owner,key])
    c.execute('insert or ignore into inbox values(?,?,?)',(delivery_id,owner,key))
done()
