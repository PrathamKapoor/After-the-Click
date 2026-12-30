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
    c.executescript('create table if not exists stock(sku text primary key,on_hand integer);create table if not exists movements(serial integer primary key,owner text,k text,quantity integer);insert or ignore into stock values("example",64)')
    taken=c.execute('select sum(quantity) from movements where owner=? and k=?',(owner,key)).fetchone()[0]
    if not taken or MUTATION:
        c.execute("update stock set on_hand=on_hand-1 where sku='example' and on_hand>=1")
        c.execute('insert into movements(owner,k,quantity) values(?,?,1)',(owner,key))
done()
