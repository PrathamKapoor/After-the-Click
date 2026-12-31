// Drift check: release claims in scripts/claims.json must be reflected
// consistently in README, KNOWN_LIMITATIONS, the judge guide and the
// Developer Explorer. Stale "once published" status and mixed family labels
// are flagged. Exits non-zero on drift.
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const claims=JSON.parse(readFileSync(root+'/scripts/claims.json','utf8'));
const files={
  'README.md':root+'/README.md',
  'KNOWN_LIMITATIONS.md':root+'/KNOWN_LIMITATIONS.md',
  'docs/OPENVERSE-JUDGE-GUIDE.md':root+'/docs/OPENVERSE-JUDGE-GUIDE.md',
  'judge-web/src/DeveloperExplorer.tsx':root+'/judge-web/src/DeveloperExplorer.tsx'
};
let problems=0;
for(const claim of claims.claims){
  const id=claim.id;
  // Every claim must be traceable to at least one doc surface (evidence ref).
  const evidenceRef=claim.evidenceRef;
  let refSeen=false;
  for(const [name,path] of Object.entries(files)){
    try{
      const text=readFileSync(path,'utf8');
      if(text.includes(evidenceRef))refSeen=true;
      // Stale 'once published' / pending language must not contradict a verified claim.
      if(claim.status==='verified-local'&&/once published/.test(text)){console.log('note: '+name+' still says once published for a verified claim '+id);problems++;}
    }catch{}
  }
  if(!refSeen){console.log('drift: evidence ref not surfaced for '+id+': '+evidenceRef);problems++;}
}
// 42 portable controls must be attributed to reservation+documents fixtures, not StudyPilot.
const de=readFileSync(files['judge-web/src/DeveloperExplorer.tsx'],'utf8');
if(de.includes('StudyPilot')&&de.includes('42/42')&&!de.includes('7 schedules')){console.log('drift: 42/42 and StudyPilot not separated in Developer Explorer');problems++;}
// README must not equate exit 0 with evidence support under advisory mode.
const readme=readFileSync(files['README.md'],'utf8');
if(/exit `0`.*evidence/.test(readme)||/exit 0 indicates/.test(readme)){console.log('drift: README conflates exit 0 with evidence support');problems++;}
console.log(problems===0?'claims drift check: no drift detected':'claims drift check: '+problems+' problem(s)');
process.exitCode=problems===0?0:1;
