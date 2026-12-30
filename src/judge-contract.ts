export const judgeProtocol = 'atc.judge.compare/1';
export const judgeEvaluator = 'atc.managed-obligations/1';
export const judgeBuilds = ['A', 'B', 'C'] as const;
export const judgeSchedules = ['saved', 'closed', 'late_save', 'late_stop'] as const;
export const judgeEffects = ['booking', 'job'] as const;
export type JudgeParameters = {
  baseline: typeof judgeBuilds[number]; candidate: typeof judgeBuilds[number];
  schedule: typeof judgeSchedules[number]; withhold: boolean;
  effects: readonly (typeof judgeEffects[number])[]; repeats: number; workflow: 'workshop';
};
export const judgeDefaults: JudgeParameters = {
  baseline:'A', candidate:'B', schedule:'saved', withhold:false, effects:judgeEffects, repeats:1, workflow:'workshop'
};
export type JudgeGuide = ReturnType<typeof import('./contracts.ts').guidance>;
export type JudgeReleaseScope = Pick<import('./contracts.ts').Manifest, 'build' | 'revision' | 'configDigest' | 'action'>;
export type JudgeProvenance = {
  mode: 'stateless-judge'; version: string; evaluator: typeof judgeEvaluator; protocol: typeof judgeProtocol;
  sourceRevision: string | null; sourceRevisionOrigin: 'vercel-git' | 'build-manifest' | 'local-git' | 'unavailable';
  sourceTree?: string | null; lockfileDigest?: string | null;
  engine: 'managed-sqlite'; runtime: string;
};
export type JudgeContext = {guide:JudgeGuide; manifests:JudgeReleaseScope[]; provenance:JudgeProvenance};
export type JudgeRequest = Awaited<ReturnType<typeof createJudgeRequest>>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const hash = /^[0-9a-f]{64}$/;
export function judgeAssert(condition:unknown, field:string): asserts condition {
  if (!condition) throw new Error(`Comparison validation failed at ${field}.`);
}
export function judgeObject(value:unknown, required:string, optional=''): Record<string,unknown> {
  judgeAssert(value !== null && typeof value === 'object' && !Array.isArray(value),required);
  const obj = value as Record<string,unknown>;
  const keys = required.split(' ');
  const allowed = [...keys,...optional.split(' ').filter(Boolean)];
  judgeAssert(keys.every(key=>Object.hasOwn(obj,key)) && Object.keys(obj).every(key=>allowed.includes(key)), required);
  return obj;
}
function canonical(value:unknown):unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([left],[right])=>left<right?-1:left>right?1:0)
      .filter(([,item])=>item!==undefined).map(([key,item])=>[key,canonical(item)]));
  }
  return value;
}
export const canonicalJudgeJson = (value:unknown) => JSON.stringify(canonical(value));
export const sameJudgeValue = (a:unknown,b:unknown) => canonicalJudgeJson(a) === canonicalJudgeJson(b);
export async function judgeDigest(value:unknown) {
  const bytes = new TextEncoder().encode(canonicalJudgeJson(value));
  const digest = await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(digest),part=>part.toString(16).padStart(2,'0')).join('');
}
export async function createJudgeRequest(params:JudgeParameters, context:JudgeContext, requestId:string, generation:number) {
  const {baseline,candidate,schedule,withhold,effects,repeats,workflow} = params;
  judgeAssert(uuid.test(requestId) && Number.isSafeInteger(generation) && generation > 0,'request identity');
  judgeAssert(judgeBuilds.includes(baseline) && judgeBuilds.includes(candidate),'release IDs');
  judgeAssert(judgeSchedules.includes(schedule) && typeof withhold==='boolean' && workflow==='workshop','workflow, schedule or visibility');
  judgeAssert(Array.isArray(effects) && effects.length>0 && sameJudgeValue(effects,judgeEffects.filter(effect=>effects.includes(effect))),'selected effects');
  judgeAssert(Number.isSafeInteger(repeats) && repeats>=1 && repeats<=3,'repetitions');
  const normalized:JudgeParameters = {baseline,candidate,schedule,withhold,effects:[...effects],repeats,workflow};
  const releases = [baseline,candidate].map(build=>{
    const release = context.manifests.find(item=>item.build===build);
    judgeAssert(release && hash.test(release.configDigest),'release configuration');
    const {revision,configDigest,action} = release;
    return {build,revision,configDigest,action};
  });
  const {guide,provenance} = context;
  judgeAssert(guide.schemaVersion===1 && guide.guide==='GUIDE-01' && Number.isSafeInteger(guide.revision),'guide identity');
  judgeAssert(provenance.protocol===judgeProtocol && provenance.evaluator===judgeEvaluator,'protocol or evaluator version');
  judgeAssert(provenance.sourceRevision===null ? provenance.sourceRevisionOrigin==='unavailable' :
    /^[0-9a-f]{40}$/.test(provenance.sourceRevision) && ['local-git','vercel-git','build-manifest'].includes(provenance.sourceRevisionOrigin),'deployment source identity');
  const clauses = guide.clauses.filter(clause=>effects.some(effect=>effect===clause.effect));
  judgeAssert(clauses.length===effects.length && new Set(clauses.map(item=>item.effect)).size===clauses.length,'reviewed clause scope');
  const request = {
    schema:judgeProtocol,evaluator:judgeEvaluator,requestId,generation,application:'workshop',parameters:normalized,
    releases, schedules:[schedule], provenance,
    review:{id:guide.guide, revision:guide.revision, textDigest:await judgeDigest(guide.text),
      guideDigest:await judgeDigest(guide), clauses}
  };
  return {...request,requestDigest:await judgeDigest(request)};
}
export async function validateJudgeRequest(input:unknown, context:JudgeContext):Promise<JudgeRequest> {
  const obj = judgeObject(input,'schema evaluator requestId generation application parameters releases schedules provenance review requestDigest');
  const params = judgeObject(obj.parameters,'baseline candidate schedule withhold effects repeats workflow');
  judgeAssert(typeof obj.requestId==='string' && typeof obj.generation==='number','request identity');
  const expected = await createJudgeRequest(params as JudgeParameters,context,obj.requestId,obj.generation);
  for (const [field,value] of Object.entries(expected)) {
    judgeAssert(sameJudgeValue(obj[field],value),`request.${field}`);
  }
  return expected;
}
