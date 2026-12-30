/** Run only after platform observations have been recorded, then disclose the
 * previously sealed expected outcomes. Does not mutate observations or expectations.
 */
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
const [baselineFile,platformFile,expectedFile]=process.argv.slice(2);
if(!expectedFile)throw Error('Usage: node scripts/score-external-validation.mjs baselines.json platform.json expected.json');
const expectedBytes=await readFile(expectedFile);
const seal=(await readFile(new URL('../fixtures/external-validation/oracle.sha256',import.meta.url),'utf8')).split(/\s+/)[0];
assert.equal(createHash('sha256').update(expectedBytes).digest('hex'),seal,'sealed expected outcomes mismatch');
const expected=JSON.parse(expectedBytes), baseline=JSON.parse(await readFile(baselineFile)), platform=JSON.parse(await readFile(platformFile));
const score=(rows,field)=>{
 const out={total:0,executed:0,exactMatches:0,notExecuted:0,decisiveTruePositives:0,falsePositives:0,missedDecisiveRegressions:0,physicalRegressions:0,physicalRegressionsDetected:0,falseReassurance:0,expectedAbstentions:0,correctAbstentions:0,physicalSafe:0};
 for(const [id,exp] of Object.entries(expected)){
  if(id==='obligation')continue;
  out.total++;
  const row=rows.find(r=>r.id===id);
  const actual=row?.[field];
  if(!['supported','contradicted','unresolved'].includes(actual)){out.notExecuted++;continue}
  out.executed++;
  if(exp.verdict===actual)out.exactMatches++;
  if(exp.physical==='regression'){out.physicalRegressions++; if(actual==='contradicted')out.physicalRegressionsDetected++; if(actual==='supported')out.falseReassurance++}
  if(exp.physical==='safe')out.physicalSafe++;
  if(exp.verdict==='contradicted'){if(actual==='contradicted')out.decisiveTruePositives++;else out.missedDecisiveRegressions++}
  else if(exp.verdict==='supported'&&actual==='contradicted')out.falsePositives++;
  if(exp.verdict==='unresolved'){out.expectedAbstentions++;if(actual==='unresolved')out.correctAbstentions++}
 }
 return {...out,
   decisivePrecision:out.decisiveTruePositives+out.falsePositives?out.decisiveTruePositives/(out.decisiveTruePositives+out.falsePositives):null,
   decisiveRecall:out.decisiveTruePositives+out.missedDecisiveRegressions?out.decisiveTruePositives/(out.decisiveTruePositives+out.missedDecisiveRegressions):null,
   physicalRecall:out.physicalRegressions?out.physicalRegressionsDetected/out.physicalRegressions:null,
   correctAbstentionRate:out.expectedAbstentions?out.correctAbstentions/out.expectedAbstentions:null};
};
console.log(JSON.stringify({sealedHash:seal,obligation:expected.obligation,
 platform:score(platform.results,'verdict'),playwrightHttpOnly:score(baseline.results,'httpVerdict'),playwrightHttpIdentity:score(baseline.results,'httpIdentityVerdict'),sqlSameInformation:score(baseline.results,'sqlVerdict'),sqlPhysicalOracle:score(baseline.results,'physicalVerdict')},null,2));
