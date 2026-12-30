/**
 * Bounded, deliberately stateless public Workshop adapter.
 * Keep the full operator application (including approval and integration state) private.
 */
import { randomUUID } from 'node:crypto';
import { judgeProtocol, judgeEvaluator, judgeDigest, validateJudgeRequest } from './judge-contract.ts';
import type { JudgeProvenance } from './judge-contract.ts';
import { validateJudgeResponse } from './judge-response.ts';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { digest, guidance, manifests, schedules, InputError } from './contracts.ts';
import type { Claim, Manifest, Schedule } from './contracts.ts';
import { cookedRecordedDemo } from './cooked-recorded-demo.ts';
import { compareObligations, evaluate } from './evaluate.ts';
import { RegistrationRun } from './fixture.ts';
import type { RunEvidence } from './fixture.ts';

const builds = ['A', 'B', 'C'] as const;
const effects = ['booking', 'job'] as const;
type Build = typeof builds[number];
type Effect = typeof effects[number];
export type JudgeParameters = {
  baseline: Build;
  candidate: Build;
  schedule: Schedule;
  withhold: boolean;
  effects: Effect[];
  repeats: number;
  workflow: 'workshop';
};

const version = '1.0.0';
const DEFAULTS: JudgeParameters = { baseline:'A', candidate:'B', schedule:'saved', withhold:false,
  effects:[...effects], repeats:1, workflow:'workshop' };
const known = new Set(Object.keys(DEFAULTS));
const VALID_SHA = /^[0-9a-f]{40}$/i;

function readBuildManifestIdentity(): { sourceRevision: string; sourceTree: string; lockfileSha256: string } | null {
  try {
    const file = new URL('./generated-release-identity.json', import.meta.url);
    if (!existsSync(file)) return null;
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (raw.schema !== 'atc-release-identity/v1' || raw.externalAttestation !== false) return null;
    if (typeof raw.sourceRevision !== 'string' || !VALID_SHA.test(raw.sourceRevision)) return null;
    if (typeof raw.sourceTree !== 'string' || !VALID_SHA.test(raw.sourceTree)) return null;
    if (typeof raw.lockfileSha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(raw.lockfileSha256)) return null;
    return {
      sourceRevision: raw.sourceRevision.toLowerCase(),
      sourceTree: raw.sourceTree.toLowerCase(),
      lockfileSha256: raw.lockfileSha256.toLowerCase()
    };
  } catch {
    return null;
  }
}

export function judgeProvenance(env = process.env): JudgeProvenance {
  const vercelSha = env.VERCEL_GIT_COMMIT_SHA;
  const localSha = env.ATC_SOURCE_REVISION;
  // Provider-reported Vercel Git SHA always takes precedence when present.
  const verifiedVercel = env.VERCEL === '1' && !!vercelSha && VALID_SHA.test(vercelSha);
  const manifest = !verifiedVercel && env.VERCEL === '1' ? readBuildManifestIdentity() : null;
  const verifiedLocal = env.VERCEL !== '1' && !!localSha && VALID_SHA.test(localSha);
  return {
    mode:'stateless-judge' as const,
    version,
    protocol:judgeProtocol,
    evaluator:judgeEvaluator,
    sourceRevision: verifiedVercel ? vercelSha!.toLowerCase() : manifest ? manifest.sourceRevision : verifiedLocal ? localSha!.toLowerCase() : null,
    sourceRevisionOrigin: verifiedVercel ? 'vercel-git' : manifest ? 'build-manifest' : verifiedLocal ? 'local-git' : 'unavailable',
    ...(manifest ? { sourceTree: manifest.sourceTree, lockfileDigest: manifest.lockfileSha256 } : {}),
    engine:'managed-sqlite' as const,
    runtime:process.version
  };
}

export function judgeContext() {
  return {
    guide:guidance('workshop'),
    manifests:builds.map(build=>{
      const {revision,configDigest,action}=workshop(build);
      return {build,revision,configDigest,action};
    }),
    provenance:judgeProvenance()
  };
}

export function judgeMetadata() {
  return {
    ...judgeContext(),
    recorded:cookedRecordedDemo,
    defaults:{...DEFAULTS, effects:[...DEFAULTS.effects]},
    effects:[...effects],
    builds:[...builds],
    schedules:[...schedules],
    limits:{ maxRepeats:3, scope:'synthetic workshop only', persistence:false, liveCooked:false }
  };
}

/** Exact contract; defaults are allowed only for omitted fields, not null or wrong types. */
export function validateJudgeParameters(input: unknown): JudgeParameters {
  if (input === null || typeof input !== 'object' || Array.isArray(input))
    throw new InputError('body','expected a JSON object');
  const body = input as Record<string,unknown>;
  for (const key of Object.keys(body)) {
    if (!known.has(key)) throw new InputError('body','unknown comparison field');
  }
  const get = <K extends keyof JudgeParameters>(key:K):unknown =>
    Object.hasOwn(body,key) ? body[key] : DEFAULTS[key];
  const baseline = get('baseline');
  const candidate = get('candidate');
  const schedule = get('schedule');
  const withhold = get('withhold');
  const requestedEffects = get('effects');
  const repeats = get('repeats');
  const workflow = get('workflow');
  if (!builds.includes(baseline as Build) || !builds.includes(candidate as Build))
    throw new InputError('build','choose A, B or C');
  if (!schedules.includes(schedule as Schedule))
    throw new InputError('schedule','choose a supported Workshop schedule');
  if (typeof withhold !== 'boolean') throw new InputError('withhold','expected a boolean');
  if (!Array.isArray(requestedEffects) || requestedEffects.length < 1 ||
      requestedEffects.length > effects.length ||
      new Set(requestedEffects).size !== requestedEffects.length ||
      requestedEffects.some(effect => !effects.includes(effect as Effect)))
    throw new InputError('effects','choose one or two distinct Workshop obligations');
  if (!Number.isInteger(repeats) || (repeats as number) < 1 || (repeats as number) > 3)
    throw new InputError('repeats','expected an integer between 1 and 3');
  if (workflow !== 'workshop')
    throw new InputError('workflow','only the synthetic Workshop scenario is hosted');
  return {baseline:baseline as Build,candidate:candidate as Build,schedule:schedule as Schedule,withhold,
    effects: effects.filter(effect => requestedEffects.includes(effect)),
    repeats:repeats as number,workflow:'workshop'};
}

function workshop(build: Build): Manifest {
  const manifest = manifests.find(candidate => candidate.workflow === 'workshop' && candidate.build === build);
  if (!manifest) throw new Error('Workshop manifest unavailable');
  return manifest;
}

/**
 * Terminal evidence exists in a disposable SQLite database. If evidence is withheld,
 * it must not enter the evaluator or be disclosed through records, counts or traces.
 * Keep private terminal events in the evaluation input so missing readback, rather
 * than an unrelated scheduling failure, is the reason for an unresolved verdict.
 */
function redactReadback(run: RunEvidence): RunEvidence {
  return {...run,records:[],counts:{},readEffects:[],ledgerReads:[]};
}

function redactOutput(run: RunEvidence): RunEvidence {
  const trace = run.trace.filter(event =>
    event.component === 'portal' ||
    event.component === 'endpoint' ||
    event.operation === 'Intent validated'
  ).map(event => {
    // Don't expose IDs/links to suppressed evidence events, source locations,
    // activity timings for withheld durable writes, or high-water positions.
    const {record:_record,sources:_sources,...visible} = event;
    return visible;
  });
  const renumbered = trace.map((event,index)=>({...event, sequence:index+1,
    id:`event-${index+1}`, parent:index===0?null:`event-${index}`}));
  return {...redactReadback(run),trace:renumbered,cutoff:renumbered.at(-1)?.observedAt ?? 0};
}

type TempOptions = { temporaryRoot?:string; signal?:AbortSignal };

export function compareJudge(input:unknown, options:TempOptions = {}) {
  const executed = validateJudgeParameters(input);
  const comparisonId = randomUUID();
  const observedAt = Date.now();
  const executedAt = new Date(observedAt).toISOString();
  const guide = guidance(executed.workflow);
  const claim: Claim = {...guide,id:comparisonId,reviewer:'public-synthetic-fixture',
    confirmedAt:observedAt,workflow:executed.workflow,requiredSchedules:[executed.schedule],
    clauses:guide.clauses.filter(clause=>executed.effects.includes(clause.effect as Effect))};
  const provenance = judgeProvenance();
  // No shared workspace or persistent state. All identifiers are generated here,
  // and no submitted parameter can choose a filesystem path.
  options.signal?.throwIfAborted();
  const directory = mkdtempSync(join(options.temporaryRoot ?? tmpdir(),'atc-judge-'));
  try {
    const releases = [executed.baseline, executed.candidate].map(build => {
      const manifest=workshop(build);
      const observations = Array.from({length:executed.repeats}, (_,index)=>{
        options.signal?.throwIfAborted();
        const owner=randomUUID();
        const key=randomUUID();
        const run=new RegistrationRun(directory,manifest,executed.schedule,owner);
        const first=run.submit(owner,key,'workshop');
        const retry=run.submit(owner,key,'workshop');
        const evidence:RunEvidence={...run.evidence(),repetition:index+1,
          inputKey:digest({workflow:executed.workflow,action:manifest.action})};
        return {first,retry,evidence:executed.withhold ? redactReadback(evidence) : evidence};
      });
      const result=evaluate(claim,manifest,observations.map(item=>item.evidence),executed.repeats);
      const firstObservation=observations[0];
      return {build,first:firstObservation.first,retry:firstObservation.retry,
        // A compact backward-compatible count summary for the first repetition.
        // Complete per-repetition readbacks remain available in result.runs.
        counts:executed.withhold?null:firstObservation.evidence.counts,
        result:executed.withhold?{...result,runs:result.runs.map(redactOutput)}:result};
    });
    const statuses = releases.map(release => release.result.clauses.map(clause => ({
      id:clause.effect,version:claim.revision,status:clause.status,applicability:clause.applicability
    })));
    const comparison = compareObligations(statuses[0],statuses[1]);
    const response = {
      guide, comparisonId, observedAt, executedAt, revision:provenance.sourceRevision,
      provenance, executed, releases, comparison, delivery:'Unknown' as const,
      evidence:{mode:executed.withhold?'withheld' as const:'available' as const,
        retained:false,scope:'synthetic workshop comparison',countSummary:'first-repetition',
        verification:'execution-time only; exported snapshot is not a signed or currently re-verifiable ledger'}
    };
    return {...response,evidence:{...response.evidence,receiptDigest:digest(response),
      receiptDigestAlgorithm:'SHA-256 of JSON.stringify(response without receiptDigest and receiptDigestAlgorithm)'}};
  } finally {
    rmSync(directory,{recursive:true,force:true});
  }
}

/** Versioned HTTP exchange. Legacy in-process studies keep their original receipt format. */
export async function executeJudgeRequest(input:unknown, options:TempOptions = {}) {
  let request;
  try { request=await validateJudgeRequest(input,judgeContext()); }
  catch (error) { throw new InputError('request',error instanceof Error?error.message:'invalid comparison scope'); }
  const comparison=compareJudge(request.parameters,options);
  const {receiptDigest,receiptDigestAlgorithm,...evidence}=comparison.evidence;
  const snapshot={...comparison,evidence,request};
  const response={...snapshot,evidence:{...evidence,receiptDigest:await judgeDigest(snapshot),
    receiptDigestAlgorithm:'SHA-256 of canonical JSON snapshot'}};
  await validateJudgeResponse(response,request,judgeContext());
  return response;
}