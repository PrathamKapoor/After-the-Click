// Render the gate's human-facing auxiliary views deterministically from its receipt.
// impact and sourceMapping describe reported provenance, not independent authority.
const text=(s)=>String(s).replace(/[\r\n|<>\x00-\x1f]/g,' ').slice(0,300);
export function receiptViews(receipt,gate,extension='ts'){
 const {input,evaluation:{result:evaluation}}=receipt.payload;
 const {impact,sourceMapping:mappings,gateDecision:decision,evaluatorExit,gateMode,gateExit=0}=gate;
  const gm=gateMode??{};
  const findings=input.reviewed.obligations.map((o,i)=>({obligationId:o.id,text:o.text,expected:o.predicate,baselineStatus:evaluation.baseline.clauses[i]?.status??'Unresolved',candidateStatus:evaluation.candidate.clauses[i]?.status??'Unresolved',sourceMapping:mappings.filter(m=>m.obligationId===o.id)}));
  const summary=['## After the Click — '+text(evaluation.finding),'','Gate decision: **'+decision.toUpperCase()+'**','Policy mode (contradicted/unresolved): '+(gm.contradicted??'?')+'/'+(gm.unresolved??'?'),'Evaluator exit: '+evaluatorExit+' · Gate (outer) exit: '+gateExit,'','Baseline: `'+input.comparison.baseline.revision+'`','Candidate: `'+input.comparison.candidate.revision+'`','','| Reviewed obligation | Baseline | Candidate |','|---|---|---|'];
  for(const [i,ob] of input.reviewed.obligations.entries())summary.push('| '+text(ob.text)+' | '+text(evaluation.baseline.clauses[i]?.status??'Unresolved')+' | '+text(evaluation.candidate.clauses[i]?.status??'Unresolved')+' |');
  summary.push('','### Independent durable readback','| Release | Effect | Record count |','|---|---|---|');
  for(const side of ['baseline','candidate']) {const s=input.comparison[side],rs=input.readbacks.filter(r=>r.revision===s.revision&&s.cases.some(c=>c.cutoffNs===r.cutoffNs));if(!rs.length)summary.push('| '+side+' | Unavailable | Unknown |');for(const r of rs)for(const read of r.reads)summary.push('| '+side+' | '+text(read.effect)+' | '+read.count+' |');}
  summary.push('','Reviewed target: `'+text(impact.reviewedTarget)+'` — '+(impact.targetChanged?'changed':'unchanged')+'. '+impact.otherChangedPaths.length+' other changed path(s) outside the verified scope.','','Artifacts: `input.json`, `receipt.json`, `findings.json` and `gate-result.json` (download the after-the-click-evidence artifact).','Receipt SHA-256: `'+receipt.digest+'`','','Reproduce offline from the gate installation: `node scripts/atc-cli.'+(extension)+' compare input.json --trusted-readback`','', 'A receipt records a scoped evaluation; its digest alone does not authenticate evidence. No response-equivalence or delivery claim.');
 return {findings:{schemaVersion:1,baseline:input.comparison.baseline.revision,candidate:input.comparison.candidate.revision,receiptDigest:receipt.digest,impact,findings},summary:summary.join('\n')+'\n'};
}
