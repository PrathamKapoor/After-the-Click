#!/usr/bin/env python3
"""Freeze a NEW transfer archive; never overwrites an existing manifest or ZIP.
The RELEASE-MANIFEST, gallery, source and Git handoff must already be in stage.
Validates links within the offline HTML gallery, computes the closed SHA list,
writes a ZIP, then runs the independent file/Git verifier on archive AND stage."""
from __future__ import annotations
import argparse,hashlib,json,os,posixpath,runpy,subprocess,sys,unicodedata,zipfile
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit,unquote
here=Path(__file__).resolve().parent
def h(p):
 d=hashlib.sha256()
 with p.open('rb') as f:
  for b in iter(lambda:f.read(1024*1024),b''):d.update(b)
 return d.hexdigest()
class Links(HTMLParser):
 def __init__(self):super().__init__(convert_charrefs=True);self.urls=[]
 def handle_starttag(self,tag,attrs):
  self.urls.extend(v for k,v in attrs if k in ('href','src','poster','track') and v)
def main():
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('root',type=Path);p.add_argument('zip',type=Path);a=p.parse_args();root=a.root.resolve();out=a.zip.resolve()
 assert root.is_dir() and not a.root.is_symlink() and out!=root and root not in out.parents and not out.exists(),'fresh external archive path required'
 assert not (root/'SHA256SUMS.txt').exists(),'stage already sealed; use a new copy to repack'
 verify=runpy.run_path(str(here/'Verify-Transfer.py'));files=[];seen=set()
 for parent,dirs,names in os.walk(root,followlinks=False):
  for n in dirs+names:
   path=Path(parent)/n;rel=path.relative_to(root).as_posix();verify['portable'](rel)
   assert not path.is_symlink() and not (hasattr(path,'is_junction') and path.is_junction()),'link in stage'
   key=verify['path_key'](rel);assert key not in seen,'case collision';seen.add(key)
  for n in names:
   path=Path(parent)/n;assert path.is_file(),'non-regular file';files.append((path.relative_to(root).as_posix(),path))
 allfiles=dict(files);refs=0
 for name,path in files:
  if not name.startswith('Review/') or path.suffix.lower() not in ('.htm','.html'):continue
  doc=Links();doc.feed(path.read_text(encoding='utf-8-sig'))
  for url in doc.urls:
   u=urlsplit(url)
   if u.scheme.lower() in ('https','http','mailto','data') or not u.path:continue
   assert not u.scheme and not u.netloc and not u.path.startswith(('/','\\')),'absolute/nonportable gallery link: '+name
   rel=posixpath.normpath(posixpath.join(posixpath.dirname(name),unquote(u.path)))
   assert rel in allfiles,'missing offline gallery asset: '+name+' -> '+rel
   refs+=1
 files.sort();digest=''.join(h(path)+'  '+name+'\n' for name,path in files)
 with (root/'SHA256SUMS.txt').open('x',encoding='utf-8',newline='\n') as f:f.write(digest)
 files.append(('SHA256SUMS.txt',root/'SHA256SUMS.txt'))
 with zipfile.ZipFile(out,'x',compression=zipfile.ZIP_DEFLATED,compresslevel=6,allowZip64=True) as z:
  for n,f in files:z.write(f,root.name+'/'+n)
 outer=h(out);cmd=[sys.executable,str(here/'Verify-Transfer.py'),str(out),'--sha256',outer,'--extracted',str(root),'--root-name',root.name];r=subprocess.run(cmd,text=True,capture_output=True,timeout=600)
 if r.returncode:raise ValueError('ZIP verification failed; do not deliver: '+r.stderr[:1200])
 print(json.dumps({'sha256':outer,'bytes':out.stat().st_size,'files':len(files),'galleryFileLinks':refs,'verifiedAgainstStaging':json.loads(r.stdout)},indent=2))
if __name__=='__main__':main()
