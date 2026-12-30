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
    c.execute('create table if not exists orders(id integer primary key, owner text, k text, price integer)')
    exists=c.execute('select id from orders where owner=? and k=?',(owner,key)).fetchone()
    if not exists or MUTATION: c.execute('insert into orders(owner,k,price) values(?,?,699)',(owner,key))
done()
