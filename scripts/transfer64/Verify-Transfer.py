#!/usr/bin/env python3
"""Offline transfer verifier. Supply unrelated trusted SHA-256 for authenticity.
No extraction, network access, package installation or project code execution."""
from __future__ import annotations
import argparse, collections, configparser, hashlib, json, os, re, stat, subprocess, sys, unicodedata, zipfile
from pathlib import Path, PurePosixPath

ROOT='ATC64'
BRANCH='feature/openverse-builds-55-64'
ORIGIN='https://github.com/PrathamKapoor/After-the-Click.git'
NAME='PrathamKapoor'
EMAIL='77502608+PrathamKapoor@users.noreply.github.com'
BASE='4aa62c5d567b811543cbbe2d98a1008b0865fdca'
RETAINED={'Git/Build-54-Baseline.bundle':'522c758a89fe53ff58a758ce666f29f91a6d5c176a078b6c66616e948c999427',
          'Git/Build-48-Baseline.bundle':'4dbb5bdfa9877c559223a68745c4c710a71019aeb9dae7b5b65d871751d5453b',
          'Git/Original-Campaign.bundle':'cfc324e0c519c9b9a772040788d7f108e6814add9ca24065b2b7e81efba11574'}
RESERVED=re.compile(r'^(CON|PRN|AUX|NUL|CLOCK\$|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)',re.I)
hex64=re.compile(r'^[0-9a-f]{64}$')
sensitive_names={'.git-credentials','.npmrc','.netrc','.pypirc','credentials.json','id_rsa','id_ed25519','.env','.env.local','.env.production','.env.development.local','.env.preview'}
patterns={
 'private-key-material': re.compile(rb'-----BEGIN (?:RSA |OPENSSH |EC |DSA |ENCRYPTED )?PRIVATE KEY-----\s+[A-Za-z0-9+/=]{32,}'),
 'github-token': re.compile(rb'(?<![A-Za-z0-9_])(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{65,255})(?![A-Za-z0-9_])'),
 'openai-token': re.compile(rb'(?<![A-Za-z0-9_])sk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{40,}(?![A-Za-z0-9_-])'),
 'google-api-key': re.compile(rb'AIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])'),
 'slack-token': re.compile(rb'xox[baprs]-[0-9A-Za-z-]{25,}'),
 'aws-key': re.compile(rb'(?<![A-Z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Z0-9])'),
}
class Invalid(ValueError): pass
def check(ok, msg):
    if not ok:raise Invalid(msg)
def sha_file(p):
    h=hashlib.sha256()
    with p.open('rb') as f:
        for chunk in iter(lambda:f.read(1024*1024),b''):h.update(chunk)
    return h.hexdigest()
def path_key(s):
    return '/'.join(unicodedata.normalize('NFC',x).casefold() for x in s.split('/'))
def portable(path):
    check(isinstance(path,str) and bool(path) and not path.startswith(('/', '\\')) and '\\' not in path,'absolute or nonportable member')
    parts=path.split('/')
    for p in parts:
        check(p not in ('','.','..') and not p.endswith((' ','.')) and len(p.encode('utf-16-le'))//2<=255, 'invalid path component: '+repr(path))
        check(not any(ord(c)<32 or ord(c)==127 or c in '<>:"|?*' for c in p) and not RESERVED.match(p),'Windows-unsafe path: '+repr(path))
    check(not any(p.casefold() in ('node_modules','.venv','__pycache__','.vercel') for p in parts),'unwanted cache/config: '+path)
    check(parts[-1].casefold() not in sensitive_names and not (parts[-1].casefold().startswith('.env.') and parts[-1].casefold() not in ('.env.example','.env.sample')), 'sensitive filename: '+path)
def safe_git_config(data):
    # Disallow secondary config/included files, filters, aliases, credentials,
    # proxy helpers, custom hook paths, alternate transports or fsmonitor.
    parser=configparser.RawConfigParser(interpolation=None,strict=True,delimiters=('=',))
    parser.read_string(data.decode('utf-8'))
    for section in parser.sections():
        allowed={'core':{'repositoryformatversion','filemode','bare','logallrefupdates','ignorecase','autocrlf','precomposeunicode','symlinks','longpaths'},
                 'user':{'name','email','useconfigonly'},'remote "origin"':{'url','fetch'}}
        if section.startswith('branch "') and section.endswith('"'):keys={'remote','merge'}
        else:
            check(section.lower() in allowed,'unexpected local Git config section');keys=allowed[section.lower()]
        for key,val in parser.items(section):
            check(key.lower() in keys,'unexpected local Git config key')
            if section.startswith('branch "') and key=='remote':check(val in ('origin','.'),'unexpected tracked remote')
    check(parser.get('remote "origin"','url',fallback=None)==ORIGIN,'canonical origin mismatch')
    check(parser.get('user','name',fallback=None)==NAME and parser.get('user','email',fallback=None)==EMAIL,'local identity mismatch')
    check(parser.getboolean('core','bare',fallback=False) is False,'bare repository')
    check(parser.getboolean('user','useconfigonly',fallback=False) is True,'user.useConfigOnly is not true')
def parse_sums(data):
    result={}
    for raw in data.decode('utf-8-sig').splitlines():
        if not raw:continue
        m=re.fullmatch(r'([0-9a-f]{64}) [ *](.+)',raw);check(m,'malformed checksum row')
        digest,name=m.groups();portable(name);check(name not in result,'duplicate checksum entry');result[name]=digest
    check('SHA256SUMS.txt' not in result,'recursive checksum entry')
    return result
def zip_inventory(archive,expected_sha,root_name):
    check(archive.is_file(),'ZIP missing')
    check('/' not in root_name and '\\' not in root_name,'expected root must be one component')
    digest=sha_file(archive)
    if expected_sha:check(hex64.fullmatch(expected_sha) and digest==expected_sha,'outer digest mismatch')
    z=zipfile.ZipFile(archive)
    try:
        members=z.infolist();check(len(members)<=100000,'more than 100,000 members')
        check(sum(v.file_size for v in members)<=4*1024**3,'expanded data above 4 GiB bound')
        files={};seen={};dirs={};warnings=[];secret_hits=[]
        for v in members:
            full=v.filename.rstrip('/');portable(full);check(full==root_name or full.startswith(root_name+'/'),'not single expected root')
            check(not v.flag_bits&1,'encrypted entry')
            mode=(v.external_attr>>16)&0xffff
            check(stat.S_IFMT(mode) in (0,stat.S_IFDIR,stat.S_IFREG),'non-regular/linked entry: '+full)
            k=path_key(full);check(k not in seen,'case/Unicode collision or duplicate: '+full);seen[k]=full
            # Detect case-folded directory collisions even without explicit dir entries.
            for i in range(1,len(full.split('/'))):
                d='/'.join(full.split('/')[:i]);dk=path_key(d)
                check(dirs.setdefault(dk,d)==d,'case/Unicode directory collision: '+d)
            if v.is_dir():continue
            check(full.startswith(root_name+'/'),'root must be a directory')
            rel=full[len(root_name)+1:];files[rel]=v
            check(v.file_size<=1024**3,'individual member above 1 GiB')
            if len(full.encode('utf-16-le'))//2>220:warnings.append('long path; extract close to drive root: '+rel)
            if rel.startswith('After-the-Click/.git/'):
                gitrel=rel[len('After-the-Click/.git/'):]
                check(gitrel not in ('objects/info/alternates','objects/info/http-alternates','commondir','gitdir','config.worktree','shallow','index.lock','FETCH_HEAD') and not gitrel.startswith(('worktrees/','refs/replace/','modules/')),'non-standalone or stale Git metadata: '+rel)
                if gitrel.startswith('hooks/'):check(gitrel.endswith('.sample'),'active Git hook present')
        for path in files:
            full=root_name+'/'+path
            check(path_key(full) not in dirs,'member is both a directory and a file: '+path)
        must={'SHA256SUMS.txt','RELEASE-MANIFEST.json','After-the-Click/.git/config','After-the-Click/.git/HEAD','Git/Publication.bundle','Git/Original-Campaign.bundle','Git/Build-48-Baseline.bundle','Git/Build-54-Baseline.bundle','Review/index.html'}
        check(must<=set(files),'missing required artifacts: '+', '.join(sorted(must-set(files))))
        sums=parse_sums(z.read(files['SHA256SUMS.txt']))
        check(set(sums)==set(files)-{'SHA256SUMS.txt'},'checksum inventory not closed (missing or extra members)')
        check(all(sums.get(n)==h for n,h in RETAINED.items()),'retained Build 54, Build 48 or original bundle changed')
        safe_git_config(z.read(files['After-the-Click/.git/config']))
        check(z.read(files['After-the-Click/.git/HEAD']).decode().strip()=='ref: refs/heads/'+BRANCH,'unexpected checked out branch')
        manifest=json.loads(z.read(files['RELEASE-MANIFEST.json']))
        check(manifest.get('branch')==BRANCH and re.fullmatch(r'[0-9a-f]{40}',str(manifest.get('commit'))) and re.fullmatch(r'[0-9a-f]{40}',str(manifest.get('tree'))),'invalid release branch, commit or tree metadata')
        # ZIP reads check each member's CRC independently; stream hashes.
        for name,info in files.items():
            if name=='SHA256SUMS.txt':continue
            h=hashlib.sha256();tail=b''
            # Search textual source and release logs. Packed Git objects,
            # recovery bundles and binary media are not secret-scanned.
            scan=not name.startswith('After-the-Click/.git/') and not name.lower().endswith(('.bundle','.mp4','.webm','.png','.jpg','.webp','.woff','.woff2','.sqlite','.db','.gif','.pdf'))
            with z.open(info) as f:
                for chunk in iter(lambda:f.read(1024*1024),b''):
                    h.update(chunk)
                    if scan:
                        combined=tail+chunk
                        for kind,pat in patterns.items():
                            if pat.search(combined):secret_hits.append((name,kind))
                        tail=combined[-512:]
            check(h.hexdigest()==sums[name],'checksum mismatch: '+name)
        check(not secret_hits,'potential credential, values withheld: '+', '.join(f'{n} ({kind})' for n,kind in sorted(set(secret_hits))))
        return digest,sums,manifest,warnings
    finally:z.close()
def verify_git(root,commit,tree):
    repo=root/'After-the-Click'
    check((repo/'.git').is_dir() and not (repo/'.git').is_symlink(),'not a self-contained Git repo')
    env={k:v for k,v in os.environ.items() if not k.startswith('GIT_')}
    env.update(GIT_CONFIG_NOSYSTEM='1',GIT_CONFIG_GLOBAL=os.devnull,GIT_TERMINAL_PROMPT='0',GIT_OPTIONAL_LOCKS='0')
    def run(*args):
        p=subprocess.run(['git','--no-optional-locks','-c','core.fsmonitor=false','-c','core.untrackedCache=false','-c','core.hooksPath='+os.devnull,'-C',str(repo),*args],env=env,capture_output=True,text=True,timeout=150)
        check(p.returncode==0,'Git check failed: '+args[0]);return p.stdout.strip()
    check(run('branch','--show-current')==BRANCH,'branch mismatch')
    check(run('rev-parse','HEAD')==commit and run('rev-parse','HEAD^{tree}')==tree,'wrong commit or tree')
    check(not run('status','--porcelain','--untracked-files=all'),'extracted worktree dirty')
    run('fsck','--full','--no-reflogs','--no-dangling');run('merge-base','--is-ancestor',BASE,commit)
    history=run('log','--format=%an%x09%ae%x09%cn%x09%ce',BASE+'..'+commit).splitlines()
    check(all(l.split('\t')==[NAME,EMAIL,NAME,EMAIL] for l in history),'unexpected new commit identity')
    for name in ('Publication.bundle','Original-Campaign.bundle','Build-48-Baseline.bundle','Build-54-Baseline.bundle'):
        run('bundle','verify',str(root/'Git'/name))
    refs=run('bundle','list-heads',str(root/'Git'/'Publication.bundle')).splitlines()
    check(f'{commit} refs/heads/{BRANCH}' in refs,'candidate missing from publication bundle')
    return len(history)
def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('zip',type=Path);ap.add_argument('--sha256',help='outer digest from a trusted separate message');ap.add_argument('--extracted',type=Path,help='already extracted single root folder, before install/build');ap.add_argument('--commit');ap.add_argument('--tree');ap.add_argument('--root-name',default=ROOT)
    a=ap.parse_args();digest,sums,m,warnings=zip_inventory(a.zip,a.sha256,a.root_name)
    if a.commit:check(a.commit==m.get('commit'),'external commit differs from manifest')
    if a.tree:check(a.tree==m.get('tree'),'external tree differs from manifest')
    commits=None
    if a.extracted:
        root=a.extracted.resolve();check(root.name==a.root_name,'wrong extracted root');check(root.is_dir(),'extraction root missing')
        actual=set()
        for directory,subdirs,filenames in os.walk(root,followlinks=False):
            for n in subdirs+filenames:
                p=Path(directory)/n
                check(not p.is_symlink() and not (hasattr(p,'is_junction') and p.is_junction()),'link or junction in extracted tree')
            for n in filenames: actual.add((Path(directory)/n).relative_to(root).as_posix())
        check(actual==set(sums)|{'SHA256SUMS.txt'},'extracted inventory differs from ZIP')
        with zipfile.ZipFile(a.zip) as z:
            check((root/'SHA256SUMS.txt').read_bytes()==z.read(a.root_name+'/SHA256SUMS.txt'),'extracted checksum manifest changed')
        for n,d in sums.items():check(sha_file(root/PurePosixPath(n))==d,'extracted hash mismatch: '+n)
        commits=verify_git(root,a.commit or m.get('commit'),a.tree or m.get('tree'))
    print(json.dumps({'status':'PASS','sha256':digest,'externalAnchorChecked':bool(a.sha256),'membersHashed':len(sums),'crc':'all readable','extractionVerified':bool(a.extracted),'newCommitIdentities':commits,'longPathWarnings':warnings,'secretScanScope':'high-confidence text patterns only; no guarantee or scanning packed historical Git objects'},indent=2))
if __name__=='__main__':
    try:main()
    except (Invalid,OSError,ValueError,zipfile.BadZipFile,configparser.Error,subprocess.SubprocessError) as e:
        print(json.dumps({'status':'FAIL','error':str(e)}),file=sys.stderr);sys.exit(1)
