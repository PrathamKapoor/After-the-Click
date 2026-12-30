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
    c.executescript('create table if not exists ingress(owner text,k text,primary key(owner,k)); create table if not exists outbox(id integer primary key,owner text,k text,sent integer);create table if not exists tickets(id integer primary key,source integer unique,owner text,k text)')
    first=c.execute('insert or ignore into ingress values(?,?)',(owner,key)).rowcount
    if first or MUTATION:c.execute('insert into outbox(owner,k,sent) values(?,?,0)',(owner,key))
with db() as c:
    for i,o,k in c.execute('select id,owner,k from outbox where sent=0').fetchall():
        c.execute('insert into tickets(source,owner,k) values(?,?,?)',(i,o,k));c.execute('update outbox set sent=1 where id=?',(i,))
done()
