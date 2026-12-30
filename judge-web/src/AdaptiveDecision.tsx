/** Read-only projection from the signed-in investigation detail. Planner state cannot issue a verdict. */
export default function AdaptiveDecision({state}:{state:unknown}){
  if(!state || typeof state!=='object')return null;
  const data=state as Record<string,unknown>;const a=data.attempts as {used?:unknown;max?:unknown}|undefined;
  if(data.schemaVersion!==1||typeof data.phase!=='string'||typeof data.decision!=='string'||!Array.isArray(data.reasons)||!data.reasons.every(x=>typeof x==='string')||!a||typeof a.used!=='number'||typeof a.max!=='number'||!Number.isInteger(a.used)||!Number.isInteger(a.max)||a.used<0||a.max<a.used)return <p className="scope-note">Adaptive decision details unavailable. No finding inferred.</p>;
  return <section className="judge-decision" aria-label="Durable adaptive decision"><small className="overline">Persisted investigation state</small><h4>Why this step?</h4><p><strong>{data.decision}</strong> · {data.phase}</p><ul>{data.reasons.map((s,i)=><li key={i}>{s}</li>)}</ul><p>{a.used} of {a.max} attempts used{typeof data.deadline==='string'?' · Deadline: '+data.deadline:''}</p><small>A planner decision is not an independent verdict. Use the current evidence status and receipts below.</small></section>;
}
