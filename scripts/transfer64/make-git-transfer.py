#!/usr/bin/env python3
"""Create Git/ and After-the-Click/ in a new or partially staged transfer.
Requires a clean frozen candidate on the named branch and the original verified
Build 54 transfer. Never changes source refs, index, local settings or remote."""
from __future__ import annotations
import argparse,csv,hashlib,json,os,re,shutil,subprocess,tempfile
from pathlib import Path
BASE='4aa62c5d567b811543cbbe2d98a1008b0865fdca'
BRANCH='feature/openverse-builds-55-64'
NAME='PrathamKapoor'; EMAIL='77502608+PrathamKapoor@users.noreply.github.com'
ORIGIN='https://github.com/PrathamKapoor/After-the-Click.git'
retained={'Build-54-Baseline.bundle':('Publication.bundle','522c758a89fe53ff58a758ce666f29f91a6d5c176a078b6c66616e948c999427'),
'Build-48-Baseline.bundle':('Build-48-Baseline.bundle','4dbb5bdfa9877c559223a68745c4c710a71019aeb9dae7b5b65d871751d5453b'),
'Original-Campaign.bundle':('Original-Campaign.bundle','cfc324e0c519c9b9a772040788d7f108e6814add9ca24065b2b7e81efba11574')}
def check(v,m):
 if not v:raise ValueError(m)
env={k:v for k,v in os.environ.items() if not k.startswith('GIT_')}
env.update(GIT_CONFIG_NOSYSTEM='1',GIT_CONFIG_GLOBAL=os.devnull,GIT_TERMINAL_PROMPT='0',GIT_OPTIONAL_LOCKS='0')
def git(root,*a,binary=False):
 r=subprocess.run(['git','--no-optional-locks','-c','core.fsmonitor=false','-c','core.hooksPath='+os.devnull,'-C',str(root),*map(str,a)],env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=180)
 if r.returncode:raise RuntimeError('Git '+a[0]+' failed: '+r.stderr.decode(errors='replace')[:600])
 return r.stdout if binary else r.stdout.decode('utf-8').strip()
def main():
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('source',type=Path);p.add_argument('build54_root',type=Path);p.add_argument('staging_root',type=Path);a=p.parse_args();src,old,out=(x.resolve() for x in (a.source,a.build54_root,a.staging_root))
 check(not (src==out or src in out.parents or out in src.parents or old==out or old in out.parents or out in old.parents),'use a separate staging path')
 check(git(src,'branch','--show-current')==BRANCH,'expected frozen campaign branch')
 check(git(src,'status','--porcelain','--untracked-files=all')=='','source not clean')
 head=git(src,'rev-parse','HEAD');tree=git(src,'rev-parse','HEAD^{tree}');git(src,'merge-base','--is-ancestor',BASE,head)
 check(git(src,'config','--local','--get','user.name')==NAME and git(src,'config','--local','--get','user.email')==EMAIL,'source identity mismatch')
 check(all(hashlib.sha256((old/'Git'/n).read_bytes()).hexdigest()==h for n,h in retained.values()),'input recovery bundle changed')
 check(not (out/'Git').exists() and not (out/'After-the-Click').exists(),'destination Git portions already exist; no overwrite')
 out.mkdir(parents=True,exist_ok=True); g=out/'Git';g.mkdir();repo=out/'After-the-Click';repo.mkdir()
 git(src,'bundle','create',g/'Publication.bundle','refs/heads/'+BRANCH)
 for dest,(name,_) in retained.items():shutil.copyfile(old/'Git'/name,g/dest)
 (g/'Changes.patch').write_bytes(git(src,'diff','--no-ext-diff','--binary','--full-index',BASE,head,'--',binary=True))
 git(repo,'init','-q','--initial-branch=transfer-intake');git(repo,'config','--local','core.logallrefupdates','false');git(repo,'config','--local','core.autocrlf','false')
 git(repo,'fetch','--no-tags','--no-write-fetch-head',g/'Publication.bundle','refs/heads/'+BRANCH+':refs/heads/'+BRANCH)
 git(repo,'switch',BRANCH);git(repo,'config','--local','core.logallrefupdates','true');git(repo,'config','--local','user.name',NAME);git(repo,'config','--local','user.email',EMAIL);git(repo,'config','--local','user.useConfigOnly','true');git(repo,'remote','add','origin',ORIGIN)
 # Fresh git init may copy template .sample hooks. None are needed in a transfer.
 for f in (repo/'.git/hooks').glob('*'):
  check(f.is_file() and f.name.endswith('.sample'),'unexpected active template hook');f.unlink()
 check(not (repo/'.git/objects/info/alternates').exists() and not (repo/'.git/commondir').exists(),'not standalone')
 check(git(repo,'rev-parse','HEAD')==head and git(repo,'rev-parse','HEAD^{tree}')==tree and not git(repo,'status','--porcelain','--untracked-files=all'),'transfer identity/cleanliness failed')
 git(repo,'fsck','--full','--no-reflogs','--no-dangling')
 for f in g.glob('*.bundle'):git(repo,'bundle','verify',f)
 with tempfile.TemporaryDirectory(prefix='atc64-recovery-') as t:
  work=Path(t);git(work,'clone','-q','--no-local','--single-branch','-b','feature/release-intelligence',g/'Build-54-Baseline.bundle',work/'from54')
  check(git(work/'from54','rev-parse','HEAD')==BASE,'retained baseline mismatch')
  git(work/'from54','apply','--cached','--binary',g/'Changes.patch')
  check(git(work/'from54','write-tree')==tree,'alternative patch tree does not match')
  git(work,'clone','-q','--no-local','--single-branch','-b',BRANCH,g/'Publication.bundle',work/'candidate')
  check(git(work/'candidate','rev-parse','HEAD')==head and git(work/'candidate','rev-parse','HEAD^{tree}')==tree,'standalone bundle clone mismatch')
 fields=['commit','parents','tree','authorName','authorEmail','committerName','committerEmail','authorTime','committerTime','subject']
 records=[]
 for line in git(repo,'log','--reverse','--format=%H%x09%P%x09%T%x09%an%x09%ae%x09%cn%x09%ce%x09%aI%x09%cI%x09%s',BASE+'..'+head).splitlines():
  row=dict(zip(fields,line.split('\t',9)));check(all(row[k]==v for k,v in [('authorName',NAME),('committerName',NAME),('authorEmail',EMAIL),('committerEmail',EMAIL)]),'unexpected campaign identity');records.append(row)
 (g/'COMMIT-MANIFEST.json').write_text(json.dumps(records,indent=2)+'\n',encoding='utf8')
 with (g/'COMMIT-MANIFEST.csv').open('w',newline='',encoding='utf8') as fp:w=csv.DictWriter(fp,fieldnames=fields);w.writeheader();w.writerows(records)
 (g/'BRANCH-GRAPH.txt').write_text(git(repo,'log','--graph','--oneline','--decorate','--all','-150')+'\n',encoding='utf8')
 status={'version':1,'branch':BRANCH,'head':head,'tree':tree,'base':BASE,'newCommits':len(records),'statusPorcelain':git(repo,'status','--porcelain','--untracked-files=all'),'upstream':None,'canonicalOrigin':ORIGIN,'standaloneBundleClone':True,'alternativePatchTreeMatch':True,'retainedBundleHashes':{k:v[1] for k,v in retained.items()},'remoteInspected':False,'remoteChanged':False}
 (g/'RECOVERY-REHEARSAL.json').write_text(json.dumps(status,indent=2)+'\n',encoding='utf8');print(json.dumps(status))
if __name__=='__main__':main()
