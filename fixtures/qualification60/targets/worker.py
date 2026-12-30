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
import subprocess
with db() as c:
    c.executescript('create table if not exists messages(m integer primary key,owner text,k text,state text);create table if not exists completed(id integer primary key,owner text,k text,source integer unique)')
    if MUTATION or c.execute('select 1 from messages where owner=? and k=?',(owner,key)).fetchone() is None:
        c.execute("insert into messages(owner,k,state) values(?,?,'pending')",(owner,key))
worker='''import sqlite3,sys
with sqlite3.connect(sys.argv[1]) as c:
 for m,o,k in c.execute("select m,owner,k from messages where state='pending'").fetchall():
  c.execute('insert or ignore into completed(owner,k,source) values(?,?,?)',(o,k,m))
  c.execute("update messages set state='complete' where m=?",(m,))
'''
subprocess.run([sys.executable,'-c',worker,str(root/'app.db')],check=True)
done()
