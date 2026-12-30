#!/usr/bin/env node
// Explicit local file intake only. No traversal, execution, dependencies or hidden files.
import {readFileSync,lstatSync,realpathSync} from 'node:fs';
import {resolve,relative,isAbsolute,sep} from 'node:path';
import {proposeOnboarding} from '../src/platform/onboarding-proposal.ts';
try {
  const [root,...names]=process.argv.slice(2);
  if(!root||!names.length||names.length>400)throw Error('Usage: node scripts/atc-onboard.mjs SOURCE_DIR RELATIVE_FILE [...]');
  const base=realpathSync(root);if(lstatSync(root).isSymbolicLink()||!lstatSync(base).isDirectory())throw Error('Select a real directory.');
  let totalBytes=0;
  const files=names.map(name=>{
    if(isAbsolute(name)||name.split(/[\\/]/).some(p=>!p||p.startsWith('.')||/^(?:node_modules|credentials?|secrets?|private[_-]?keys?)\b/i.test(p))||!/(?:\.(?:js|jsx|ts|tsx|mjs|cjs|py|sql|toml)|(?:package|tsconfig)\.json|requirements\.txt)$/.test(name))throw Error('Unsupported source selection: '+name);
    const selected=resolve(base,name); const rel=relative(base,realpathSync(selected));
    if(rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel)||resolve(base,rel)!==selected)throw Error('Selection escapes directory or uses symlink.');
    const stat=lstatSync(selected);if(!stat.isFile()||stat.isSymbolicLink()||stat.size>512*1024)throw Error('Not a bounded regular source file.');
    totalBytes+=stat.size;if(totalBytes>4*1024*1024)throw Error('Selection exceeds 4 MiB total.');
    const bytes=readFileSync(selected);if(bytes.length!==stat.size)throw Error('File changed during read.');const content=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
    return {path:name.replaceAll('\\','/'),content};
  });
  console.log(JSON.stringify(proposeOnboarding(files),null,2));
}catch(e){console.error(String(e.message));process.exitCode=1;}
