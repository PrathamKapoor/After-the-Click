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
    c.execute('create table if not exists seats(seat integer primary key,owner text,k text)')
    c.executemany('insert or ignore into seats(seat) values(?)',[(i,) for i in range(1,20)])
    already=c.execute('select seat from seats where owner=? and k=?',(owner,key)).fetchone()
    if not already or MUTATION:
        c.execute('update seats set owner=?,k=? where seat=(select min(seat) from seats where owner is null)',(owner,key))
done()
