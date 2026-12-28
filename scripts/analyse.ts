import { lstatSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { analyseProject, confirmManifest, scoreArchitecture } from '../src/source-analysis.ts';
import type { ArchitectureOracle, DraftManifest } from '../src/source-analysis.ts';

function jsonFile<T>(file: string): T {
  const info = lstatSync(file);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 2 * 1024 * 1024) {
    throw new Error('Select a local JSON file under 2 MiB.');
  }
  return JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,'')) as T;
}

try {
  const { values, positionals } = parseArgs({allowPositionals:true,strict:true,options:{
    include:{type:'string',multiple:true}, 'browser-action':{type:'string',multiple:true}, confirm:{type:'string'},
    oracle:{type:'string'}, draft:{type:'boolean'}, help:{type:'boolean'}
  }});
  if (values.help || positionals.length !== 1) {
    console.log('Usage: node scripts/analyse.ts PROJECT [--include RELATIVE_PATH] [--browser-action NAME] [--draft | --confirm MANIFEST.json | --oracle ORACLE.json]');
    if (!values.help) process.exitCode=1;
  } else {
    if ([values.draft,values.confirm,values.oracle].filter(Boolean).length > 1) throw new Error('Select one output mode.');
    const report = analyseProject(positionals[0],{include:values.include,browserActionWrappers:values['browser-action']});
    const result = values.confirm ? confirmManifest(report,jsonFile<DraftManifest>(values.confirm)) :
      values.oracle ? { timings:{analysisMs:report.elapsedMs}, inventory:report.files, status:'INTERNAL FIXTURE',
        scores:scoreArchitecture(report,jsonFile<ArchitectureOracle>(values.oracle)), unresolved:report.unresolved } :
      values.draft ? report.manifest : report;
    console.log(JSON.stringify(result,null,2));
  }
} catch (error) {
  const message = error instanceof Error && !(error as NodeJS.ErrnoException).code ? error.message : 'The selected local input could not be opened.';
  console.error('Source analysis: ' + message);
  process.exitCode=1;
}
