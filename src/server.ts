import { reviewedObligations } from './guidance-review.ts';
import { createServer } from 'node:http';
import type { IncomingMessage } from 'node:http';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setImmediate as yieldToHttp } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { digest, guidance, InputError, manifests, schedules, stringField } from './contracts.ts';
import type { Claim, Schedule } from './contracts.ts';
import { RegistrationRun } from './fixture.ts';
import type { RunEvidence } from './fixture.ts';
import { inspectSource, aggregateSourceState } from './source-evidence.ts';
import { sealComparison, comparisonIntegrityStore } from './evidence-integrity.ts';
import { compareObligations, evaluate } from './evaluate.ts';
import { acceptEvents, validatePair } from './validation.ts';
import { caseService } from './case-service.ts';
import { retention, retentionMs as day } from './retention.ts';
import { analyseProject, confirmManifest } from './source-analysis.ts';
import type { DraftManifest } from './source-analysis.ts';
import { importOtlp, importOtlpLimits } from './evidence-import.ts';
import { transferLibrary } from './library/transfer.ts';
import { libraryClaim } from './library/workflow.ts';
import { evaluateExternalComparison } from './external-comparisons.ts';
import { judgeAccount, permitsJudgeRoute } from './judge-policy.ts';
import { createCookedService, isCookedScenario } from './cooked-service.ts';
import { cookedRecordedDemo } from './cooked-recorded-demo.ts';
import { compareJudge } from './judge-stateless.ts';
import type { ReviewedCookedBinding } from './cooked-service.ts';
import { createCookedWorkspace } from './cooked-workspace.ts';

const accounts = { engineer: 'engineer', reviewer: 'reviewer', support: 'support', student: 'student', 'student-2': 'student' } as const;
const defaultCookedPath = fileURLToPath(new URL('../.local/cooked-clean/', import.meta.url));
const cookedSourceFiles = ['src/app/api/pickup/route.ts', 'src/components/pickup/tickets.tsx'];
type GuidanceReview = Omit<ReviewedCookedBinding, 'decision' | 'scenario'> & {
  decision: 'confirm' | 'edit' | 'reject' | 'defer';
  scenario?: ReviewedCookedBinding['scenario'];
};
function reviewMaterial(review: GuidanceReview) {
  const obligations = (review.obligations ?? []).map(obligation => ({ ...obligation,
    evidenceRequirements: [...new Set(obligation.evidenceRequirements)].sort()
  })).sort((left, right) => left.id.localeCompare(right.id));
  return digest({ revision: review.revision, candidate: review.candidate.id, scenario: review.scenario,
    interpretation: review.interpretation, obligations });
}

const approvesInterpretation = (decision: string) => decision === 'confirm' || decision === 'edit';
const assets: Record<string, [string, string]> = {
  '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'],
  '/styles/66-design-tokens.css': ['styles/66-design-tokens.css', 'text/css'],
  '/alignment.js': ['alignment.js','text/javascript'], '/replay.js': ['replay.js','text/javascript'],
  '/mark.svg': ['mark.svg','image/svg+xml'],
  '/favicon.svg': ['favicon.svg','image/svg+xml'],
  '/demo/release/browser/01-pass-ready.png':['demo/release/browser/01-pass-ready.png','image/png'],
  '/demo/release/browser/02-native-503-alert.png':['demo/release/browser/02-native-503-alert.png','image/png'],
  '/demo/release/browser/03-retry-confirmed.png':['demo/release/browser/03-retry-confirmed.png','image/png'],
  '/fonts/archivo.woff2': ['fonts/archivo.woff2','font/woff2'],
  '/fonts/inter.woff2': ['fonts/inter.woff2','font/woff2'],
  '/fonts/geist-mono.woff2': ['fonts/geist-mono.woff2','font/woff2']
};
async function body(req: IncomingMessage, limit = 64000): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > limit) throw new InputError('body', 'too large', 413);
    chunks.push(bytes);
  }
  try {
    const data: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data as Record<string, unknown>;
  } catch { /* Return a safe validation error. */ }
  throw new InputError('body', 'expected a JSON object');
}
function supportRelease(side: ReturnType<typeof evaluate>) {
  const runs = new Map(side.runs.map((run, index) => [run.id, 'run-' + (index + 1)]));
  const records = new Map(side.runs.map(run => [run.id,
    new Map(run.records.map((record, index) => [record.id, 'record-' + (index + 1)]))]));
  return {
    build: side.build, revision: side.revision, status: side.status, applicability:side.applicability,
    evidenceDiagnostics:side.evidenceDiagnostics,
    clauses: side.clauses.map(clause => ({ ...clause, witnesses: clause.witnesses.map(id => runs.get(id)),
      recordWitnesses: (clause.recordWitnesses ?? []).flatMap(witness => {
        const runId = runs.get(witness.runId);
        return runId ? [{ runId, records: witness.records.flatMap(id => records.get(witness.runId)?.get(id) ?? []) }] : [];
      }) })),
    runs: side.runs.map(run => {
      const references = records.get(run.id)!;
      return {
        id: runs.get(run.id), workflow: run.workflow, repetition: run.repetition, inputKey:run.inputKey,
        schedule: run.schedule, screen: run.screen, counts: run.counts, delivery: run.delivery,
        records: run.records.map(record => ({ id: references.get(record.id), effect: record.effect, attempt: record.attempt })),
        trace: run.trace.map(event => ({ component: event.component, operation: event.operation,
          id: event.id, attempt: event.attempt, record: event.record ? references.get(event.record) : undefined }))
      };
    })
  };
}
export function createApp(dir: string, clock = Date.now, onRun?: (completed: number) => Promise<void>,
  options: { mode?: 'operator' | 'judge'; cookedSnapshot?:string; publicOrigin?:string } = {}) {
  const judge = options.mode === 'judge';
  const publicOrigin=judge?options.publicOrigin:undefined;
  const cookieBase='; Path=/; HttpOnly; SameSite=Strict'+(publicOrigin?'; Secure':'');
  const cookedPath = resolve(options.cookedSnapshot ?? process.env.COOKED_SOURCE_DIR ?? defaultCookedPath);
  const cookedSource = () => {
    if (!existsSync(resolve(cookedPath,cookedSourceFiles[0]))) {
      throw new InputError('snapshot','Cooked source is unavailable. Run scripts/cooked-prepare.mjs and configure COOKED_SOURCE_DIR.',503);
    }
    return analyseProject(cookedPath,{include:cookedSourceFiles});
  };
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(dir + '/workspace.sqlite');
  db.exec(`CREATE TABLE IF NOT EXISTS claims (id TEXT PRIMARY KEY, owner TEXT NOT NULL, value TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS comparisons (id TEXT PRIMARY KEY, owner TEXT NOT NULL, submission TEXT NOT NULL,
      digest TEXT NOT NULL, value TEXT NOT NULL, expires INTEGER NOT NULL, UNIQUE(owner,submission));
    CREATE TABLE IF NOT EXISTS reviews (id TEXT PRIMARY KEY, comparison TEXT NOT NULL, digest TEXT NOT NULL, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS guidance_reviews (id TEXT PRIMARY KEY, owner TEXT NOT NULL, value TEXT NOT NULL, expires INTEGER NOT NULL);`);
  const inspectIntegrity = comparisonIntegrityStore(dir, db, clock);
  const files = retention(dir, db, clock);
  const cases = caseService(dir, clock, undefined, (owner, ref, expires) => files.reserve('case', owner, ref, expires), db);
  const guidanceRow = db.prepare('SELECT value FROM guidance_reviews WHERE id=? AND owner=? AND expires>?');
  const subsequentGuidance = db.prepare(`SELECT newer.value FROM guidance_reviews AS newer
    JOIN guidance_reviews AS selected ON selected.id=? AND selected.owner=newer.owner
    WHERE newer.owner=? AND newer.expires>? AND newer.rowid>selected.rowid
      AND json_extract(newer.value,'$.candidate.id')=?`);
  function superseded(owner: string, review: GuidanceReview) {
    return subsequentGuidance.all(review.id, owner, clock(), review.candidate.id).some(row => {
      const newer: GuidanceReview = JSON.parse(String(row.value));
      const compatibleDecision = newer.decision === review.decision ||
        (approvesInterpretation(newer.decision) && approvesInterpretation(review.decision));
      if (compatibleDecision && isCookedScenario(newer.scenario) && isCookedScenario(review.scenario) &&
        newer.scenario!==review.scenario) return false;
      return !compatibleDecision || reviewMaterial(newer) !== reviewMaterial(review);
    });
  }
  function currentBinding(owner: string, id: string): ReviewedCookedBinding | undefined {
    const row = guidanceRow.get(id, owner, clock());
    if (!row) return;
    const review: GuidanceReview = JSON.parse(String(row.value));
    if (review.reviewer !== owner || !approvesInterpretation(review.decision) ||
        !isCookedScenario(review.scenario) || !review.obligations?.length) return;
    if (superseded(owner, review)) return;
    const source = cookedSource();
    if (source.sourceDigest !== review.revision) return;
    const candidate = source.guidance.find(item => item.id === review.candidate.id && item.revision === review.candidate.revision &&
      item.source.digest === review.candidate.source.digest);
    if (!candidate) return;
    return { ...review, candidate, decision: 'confirm', scenario: review.scenario };
  }
  const cooked = createCookedService(db, { clock, snapshot:cookedPath, validateBinding(owner, binding) {
    const current = currentBinding(owner, binding.id);
    return Boolean(current && reviewMaterial(current) === reviewMaterial(binding));
  } });
  const cookedWorkspace = createCookedWorkspace(db, {
    source: (session, run) => cooked.investigationSource(session.account, session.role, run),
    inspect: (session, run, checks) => cooked.inspectInvestigation(session.account, session.role, run, checks)
  }, clock);
  const sessions = new Map<string, { account: string; role: string; expires: number; portalScope: string }>();
  const portal = new Map<string, { run: RegistrationRun; expires: number }>();
  const active = new Map<string, { completed: number; expected: number }>();
  const jobs = new Set<Promise<void>>();
  let closing = false;
  function discardSession(token: string) {
    const session = sessions.get(token);
    sessions.delete(token);
    for (const [id, entry] of portal) if (entry.run.owner === token) portal.delete(id);
    if (session) files.closePortal(session.portalScope);
  }
  function maintain() {
    files.sweep();
    const now = clock();
    for (const [token, session] of sessions) if (session.expires <= now) discardSession(token);
    for (const [id, entry] of portal) if (entry.expires <= now) portal.delete(id);
    cases.sweep(now);
    cooked.sweep();
    cookedWorkspace.sweep();
    db.prepare('DELETE FROM guidance_reviews WHERE expires<=?').run(now);
  }
  const timer = setInterval(() => {
    try { maintain(); }
    catch { /* A transient cleanup failure can retry on the next request or tick. */ }
  }, 60_000);
  timer.unref();
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    const send = (status: number, value: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(value));
    };
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const path = url.pathname;
      const method = req.method;
      const asset = assets[path];
      if (method === 'GET' && asset) {
        const data = readFileSync(new URL('../public/' + asset[0], import.meta.url));
        res.writeHead(200, { 'Content-Type': asset[1] + (asset[1].startsWith('text/') ? '; charset=utf-8' : '') });
        return res.end(judge && path==='/' ? data.toString('utf8').replace(/<nav class="experiment-paths"[\s\S]*?<\/nav>/,'') : data);
      }
      if (method === 'GET' && path === '/health') return send(200, { status: 'ok' });
      if (method === 'GET' && path === '/ready') {
        if (closing) return send(503,{status:'not-ready',scope:'local-workspace'});
        try { db.prepare('SELECT id FROM claims LIMIT 1').get(); }
        catch { return send(503,{status:'not-ready',scope:'local-workspace'}); }
        return send(200,{status:'ready',scope:'local-workspace',storage:'sqlite',externalRunner:'not-checked'});
      }
      maintain();
      if (method === 'POST' && path === '/demo/workshop-comparison') {
        if (req.headers.origin && req.headers.origin !== (publicOrigin ?? 'http://' + req.headers.host)) {
          throw new InputError('origin', 'cross-origin writes are disabled', 403);
        }
        const { baseline, candidate, withhold } = await body(req, 1024);
        const pair = [baseline, candidate].join(':');
        if (!['A:B', 'A:A', 'B:A'].includes(pair) || typeof withhold !== 'boolean')
          throw new InputError('comparison', 'choose a Workshop preset');
        return send(200, compareJudge({ baseline, candidate, withhold, schedule: 'saved', repeats: 1, effects: ['booking', 'job'], workflow: 'workshop' }));
      }
      if (judge && (!method || !permitsJudgeRoute(method,path))) throw new InputError('route','unavailable',404);
      if (method === 'GET' && path === '/demo/cooked-recorded') return send(200,{...cookedRecordedDemo, workspaceMode: judge ? 'judge' : 'operator'});
      if (method === 'POST' && req.headers.origin && req.headers.origin !== (publicOrigin ?? 'http://' + req.headers.host)) {
        throw new InputError('origin', 'cross-origin writes are disabled', 403);
      }
      const token = /(?:^|;\s*)demo=([a-f0-9-]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '';
      if (method === 'POST' && path === '/sessions') {
        const input = await body(req);
        const requested = stringField(input.account, 'account');
        if (!Object.hasOwn(accounts, requested)) throw new InputError('account', 'unknown demo account');
        const visitor = judge ? judgeAccount(requested) : {account:requested,role:accounts[requested as keyof typeof accounts]};
        const {account,role} = visitor;
        if (sessions.has(token)) discardSession(token);
        if (judge && sessions.size >= 128) throw new InputError('session', 'demo capacity reached; try again later', 429);
        const id = randomUUID();
        sessions.set(id, { account, role, expires: clock() + day, portalScope: randomUUID() });
        res.setHeader('Set-Cookie', 'demo=' + id + cookieBase + '; Max-Age=86400');
        return send(200, judge ? { role, mode: 'judge' } : { role });
      }
      const session = sessions.get(token);
      if (!session || session.expires <= clock()) throw new InputError('session', 'sign in to continue', 401);
      const readInput = async (limit = 64000) => {
        const input = await body(req,limit);
        if (sessions.get(token) !== session || session.expires <= clock()) throw new InputError('session', 'sign in to continue', 401);
        return input;
      };
      if (path === '/session' && method === 'GET') return send(200, judge ? { role: session.role, mode: 'judge' } : { role: session.role });
      if ((path === '/reset' || path === '/logout') && method === 'POST') {
        if (path === '/reset') {
          for (const [key, entry] of sessions) if (entry.account === session.account) discardSession(key);
          cases.reset(session);
          cooked.reset(session.account);
          cookedWorkspace.reset(session.account);
          db.prepare('DELETE FROM guidance_reviews WHERE owner=?').run(session.account);
          files.resetAccount(session.account);
        } else discardSession(token);
        res.setHeader('Set-Cookie', 'demo=' + cookieBase + '; Max-Age=0');
        return send(200, { reset: true });
      }
      if (path === '/cases' && method === 'GET') return send(200, { cases: cases.list(session) });
      if (path === '/cases' && method === 'POST') return send(201, cases.create(session));
      if (path === '/training-case' && method === 'POST') {
        await readInput();
        const created = cases.create(session,true);
        return send(201, cases.read(created.ref,session,'eventualJobs'));
      }
      const caseHistory = /^\/cases\/([a-f0-9-]+)\/investigations$/.exec(path);
      if (caseHistory && method === 'GET') return send(200, { investigations: cases.listInvestigations(caseHistory[1],session) });
      if (path.startsWith('/cases/') && method === 'GET') return send(200, cases.read(path.slice(7), session, url.searchParams.get('question') ?? 'status'));
      if (path === '/checks' && method === 'POST') return send(200, cases.check(await readInput(), session));
      if (path === '/external-comparisons' && method === 'POST') {
        if (session.role !== 'engineer' && session.role !== 'reviewer') throw new InputError('role','unavailable',404);
        const result = evaluateExternalComparison(await readInput(512000),session.role);
        return send(201, { ...result, approval: 'Unverified declaration', authority: 'Unverified import' });
      }
      if (path === '/guidance-reviews' && (method === 'POST' || method === 'GET')) {
        if (session.role !== 'engineer' && session.role !== 'reviewer') throw new InputError('role','unavailable',404);
        const input = method === 'POST' ? await readInput() : {project:url.searchParams.get('project')};
        if (input.project !== 'cooked') throw new InputError('project','choose the supported Cooked source');
        const report = cookedSource();
        if (method === 'GET') {
          const reviews=db.prepare('SELECT value FROM guidance_reviews WHERE owner=? AND expires>? ORDER BY rowid DESC').all(session.account,clock()).map(row=>{
            const item=JSON.parse(String(row.value));
            return {...item,stale:item.revision!==report.sourceDigest || superseded(session.account,item)};
          });
          return send(200,{reviews});
        }
        const supplied=input.candidate as {id?:unknown;revision?:unknown} | undefined;
        const candidate=report.guidance.find(item=>item.id===supplied?.id && item.revision===supplied?.revision);
        if (!candidate) throw new InputError('candidate','source changed or candidate is unavailable',409);
        if (!['confirm','edit','reject','defer'].includes(String(input.decision))) throw new InputError('decision','choose confirm, edit, reject or defer');
        const interpretation=stringField(input.interpretation,'interpretation');
        if (interpretation.length>1000) throw new InputError('interpretation','too long');
        const obligations=reviewedObligations(input.obligations);
        if (input.scenario !== undefined && !isCookedScenario(input.scenario)) throw new InputError('scenario','unsupported scenario');
        if (isCookedScenario(input.scenario)) {
          if (!approvesInterpretation(String(input.decision)) || !obligations.length) {
            throw new InputError('scenario','confirm a separate retry interpretation with at least one typed obligation');
          }
          if (candidate.source.file !== cookedSourceFiles[0] || candidate.text !== 'Pickup service unavailable. Please try again.' ||
              candidate.trigger !== 'Static error call with status 503') throw new InputError('candidate','choose the pickup error candidate for this review');
          const units = new Map([['ticket', 'tickets'], ['held', 'credits']]);
          if (obligations.some(obligation => units.get(obligation.effect) !== obligation.unit)) {
            throw new InputError('obligations','choose a supported Cooked effect and unit');
          }
        }
        const item={id:randomUUID(),project:'cooked',candidate,revision:report.sourceDigest,decision:input.decision,interpretation,obligations,
          ...(isCookedScenario(input.scenario) ? { scenario:input.scenario } : {}),reviewer:session.account,reviewedAt:clock(),stale:false};
        db.prepare('INSERT INTO guidance_reviews VALUES (?,?,?,?)').run(item.id,session.account,JSON.stringify(item),clock()+day);
        return send(201,item);
      }
      if (path === '/cooked/guidance' && method === 'GET') {
        if (session.role !== 'engineer' && session.role !== 'reviewer') throw new InputError('role','unavailable',404);
        return send(200, cooked.guidance());
      }
      if (path === '/cooked/reviews' && method === 'POST') {
        if (session.role !== 'engineer' && session.role !== 'reviewer') throw new InputError('role','reviewer access required',403);
        const input = await readInput();
        const binding = typeof input.guidanceReviewId === 'string' ? currentBinding(session.account, input.guidanceReviewId) : undefined;
        if (!binding) throw new InputError('guidanceReviewId','confirm a current, separate retry scenario with typed obligations',409);
        return send(201, cooked.review(session.account,session.role,input,binding));
      }
      if (path === '/cooked/runs' && method === 'GET') return send(200, {runs:cooked.list(session.account,session.role)});
      const stillAuthorised = () => !closing && sessions.get(token) === session && session.expires > clock();
      const cookedReview = /^\/cooked\/reviews\/([a-f0-9-]+)\/run$/.exec(path);
      if (cookedReview && method === 'POST') {
        const input = await readInput();
        const sourceRunId = input.sourceRunId === undefined ? undefined : stringField(input.sourceRunId, 'sourceRunId');
        const run = cooked.start(session.account,session.role,cookedReview[1],sourceRunId,stillAuthorised);
        if (input.background===true) return send(202,{id:run.id,status:'running',phase:'queued',elapsedMs:0});
        return send(201,await run.done);
      }
      const cookedWorkspaceRoute = /^\/cooked\/runs\/([a-f0-9-]+)\/(investigations|wording)$/.exec(path);
      if (cookedWorkspaceRoute && (method === 'GET' || method === 'POST')) {
        const [, run, feature] = cookedWorkspaceRoute;
        const input = method === 'POST' ? await readInput() : undefined;
        if (feature === 'wording') return send(200, cookedWorkspace.wording(session, run, input));
        if (input) return send(202, cookedWorkspace.start(session, run, input, stillAuthorised));
        return send(200, cookedWorkspace.list(session, run));
      }
      const cookedInvestigation = /^\/cooked\/investigations\/([a-f0-9-]+)(?:\/(cancel|resume))?$/.exec(path);
      if (cookedInvestigation && method === 'GET' && !cookedInvestigation[2]) {
        return send(200, cookedWorkspace.get(session, cookedInvestigation[1]));
      }
      if (cookedInvestigation?.[2] && method === 'POST') {
        await readInput();
        const [, id, action] = cookedInvestigation;
        return send(200, action === 'cancel' ? cookedWorkspace.cancel(session, id) : cookedWorkspace.resume(session, id, stillAuthorised));
      }
      const cookedRun = /^\/cooked\/runs\/([a-f0-9-]+)(?:\/(reevaluate|cancel|export))?$/.exec(path);
      if (cookedRun && method === 'GET' && !cookedRun[2]) return send(200, cooked.get(session.account,session.role,cookedRun[1]));
      if (cookedRun?.[2]==='export' && method==='GET') {
        const result=cooked.get(session.account,session.role,cookedRun[1]);
        if (!('finding' in result) || result.status!=='complete') throw new InputError('export','collection is incomplete',409);
        return send(200,{schemaVersion:1,project:'cooked',historical:result.historical,
          collection:result.sourceRunId?'reused':'collected',sourceClaim:result.sourceClaim,
          scenario:result.binding?.scenario,obligations:result.binding?.obligations,evidenceState:result.evidenceState,
          evidenceRevision:result.evidenceRevision,evidenceDigest:result.evidenceDigest,integrity:result.integrity,
          finding:result.finding,transitions:result.transitions,baseline:result.baseline,candidate:result.candidate,
          comparisonDisposition:result.comparisonDisposition,evidenceDiagnostics:result.evidenceDiagnostics,
          observations:result.observations,records:result.records,elapsedMs:result.elapsedMs});
      }
      if (cookedRun?.[2]==='cancel' && method==='POST') {
        await readInput();
        return send(202,cooked.cancel(session.account,session.role,cookedRun[1]));
      }
      if (cookedRun?.[2] && method === 'POST') {
        const input=await readInput();
        return send(200, cooked.reevaluate(session.account,session.role,cookedRun[1],input.evidence));
      }
      if (path === '/investigations' && method === 'POST') {
        const input = await readInput();
        const task = cases.investigate(input, session, () => sessions.get(token) === session && session.expires > clock());
        return send(202, { id: task.id });
      }
      const investigation = /^\/investigations\/([a-f0-9-]+)(?:\/(cancel))?$/.exec(path);
      if (investigation && method === 'GET' && !investigation[2]) return send(200, cases.readInvestigation(investigation[1],session));
      if (investigation?.[2] === 'cancel' && method === 'POST') {
        await readInput();
        return send(200, cases.cancelInvestigation(investigation[1],session));
      }
      if (session.role === 'student') throw new InputError('route', 'unavailable', 404);
      const selectedManifest = (id: unknown) => {
        const manifest = manifests.find(item => item.build === id);
        if (!manifest) throw new InputError('build', 'choose a bundled revision');
        return manifest;
      };
      if (method === 'GET' && path === '/workspace') {
        return send(200, { manifests, guides: [guidance('workshop'), guidance('equipment')] });
      }
      if (method === 'POST' && path === '/trace-import') {
        if (session.role !== 'engineer') throw new InputError('trace','unavailable',404);
        const input = await readInput(importOtlpLimits.bytes);
        return send(200,importOtlp(input.trace));
      }
      if (method === 'POST' && (path === '/source-analysis' || path === '/source-analysis/confirm' || path === '/source-analysis/transfer')) {
        if (session.role !== 'engineer') throw new InputError('source analysis','unavailable',404);
        const input = await readInput(512000);
        if (input.project !== 'bundled' && input.project !== 'library' && input.project !== 'library-runtime' && input.project !== 'cooked') throw new InputError('project','choose an available local source project');
        const project = input.project === 'library'
          ? new URL('../fixtures/source-analysis/library/',import.meta.url)
          : input.project === 'library-runtime' ? new URL('./library/',import.meta.url) : new URL('../',import.meta.url);
        const report = input.project === 'cooked' ? cookedSource() : analyseProject(fileURLToPath(project),input.project === 'bundled' ? {
          include: ['src/main.ts','src/contracts.ts','src/fixture.ts','src/server.ts','public/app.js'],
          browserActionWrappers: ['action']
        } : input.project==='library-runtime' ? { include:['http.ts','lending.ts','storage.ts','workflow.ts'] } : {});
        if (path === '/source-analysis') return send(200,input.project==='library-runtime'
          ? {...report,transferGuide:{id:libraryClaim.guide,revision:libraryClaim.revision,passage:libraryClaim.text}} : report);
        let confirmed;
        try {
          confirmed = confirmManifest(report,input.draft as DraftManifest);
        } catch (error) {
          throw new InputError('manifest',error instanceof Error ? error.message : 'validation failed');
        }
        if (path === '/source-analysis/transfer') {
          if (input.project !== 'library-runtime' || input.confirmClaim !== true) {
            throw new InputError('transfer','review the library runtime mapping and confirm its guide');
          }
          return send(200,transferLibrary(report,confirmed));
        }
        return send(200,confirmed);
      }
      if (method === 'POST' && path === '/imports') {
        const input = await readInput();
        const pair = validatePair(input.manifests);
        const events = input.events === undefined ? [] : acceptEvents(input.events);
        return send(200, { manifests: pair, eventCount: events.length });
      }
      if (method === 'POST' && path === '/portal') {
        const input = await readInput();
        if (judge && [...portal.values()].filter(entry => entry.run.owner === token).length >= 8) {
          throw new InputError('portal', 'demo request limit reached; reset to start again',429);
        }
        const manifest = selectedManifest(input.build);
        if (!schedules.includes(input.schedule as Schedule)) throw new InputError('schedule', 'unknown schedule');
        const expires = clock() + day;
        const id = files.reserve('portal', session.account, session.portalScope, expires);
        const run = new RegistrationRun(dir, manifest, input.schedule as Schedule, token, clock, id);
        portal.set(run.id, { run, expires });
        return send(201, { id: run.id });
      }
      if (method === 'POST' && path.startsWith('/register/')) {
        const input = await readInput();
        const entry = portal.get(path.slice('/register/'.length));
        if (!entry || entry.expires <= clock()) throw new InputError('run', 'unavailable', 404);
        const result = entry.run.submit(token, stringField(input.key, 'key'), stringField(input.payload, 'payload'));
        return send(result.status, { screen: result.screen });
      }
      if (method === 'POST' && path === '/claims/confirm') {
        const input = await readInput();
        if (judge && Number(db.prepare('SELECT COUNT(*) AS n FROM claims WHERE owner=? AND expires>?').get(session.account,clock())?.n) >= 16) {
          throw new InputError('claim','demo review limit reached; reset to start again',429);
        }
        if (input.workflow !== 'workshop' && input.workflow !== 'equipment') throw new InputError('workflow', 'unknown workflow');
        const source = guidance(input.workflow);
        if (input.revision !== undefined && input.revision !== source.revision) throw new InputError('revision', 'source changed');
        const effects = input.effects;
        if (!Array.isArray(effects) || !effects.length || new Set(effects).size !== effects.length ||
            effects.some(effect => !source.clauses.some(clause => clause.effect === effect))) throw new InputError('effects', 'choose distinct guided predicates');
        if (input.text !== undefined && input.text !== source.text) throw new InputError('text', 'source changed');
        const requested = input.schedules ?? schedules;
        if (!Array.isArray(requested) || !requested.length || new Set(requested).size !== requested.length ||
          requested.some(schedule => !schedules.includes(schedule))) throw new InputError('schedules','select distinct bundled schedules');
        const claim: Claim = { ...source, clauses: source.clauses.filter(c => effects.includes(c.effect)), id: randomUUID(),
          workflow: input.workflow, reviewer: session.account, confirmedAt: clock(), requiredSchedules: schedules.filter(s => requested.includes(s)) };
        const expires = clock() + day;
        db.prepare('INSERT INTO claims VALUES (?,?,?,?)').run(claim.id, session.account, JSON.stringify(claim), expires);
        files.trackExpiry(expires);
        return send(201, claim);
      }
      if (method === 'GET' && path === '/claims') {
        const rows = db.prepare('SELECT value FROM claims WHERE owner=? AND expires>? ORDER BY rowid DESC').all(session.account,clock());
        return send(200, { claims: rows.map(row => JSON.parse(String(row.value))) });
      }
      function getComparison(id: string, account: string) {
        const row = db.prepare('SELECT value FROM comparisons WHERE id=? AND owner=? AND expires>?').get(id, account, clock());
        if (!row) throw new InputError('comparison', 'unavailable', 404);
        return JSON.parse(String(row.value));
      }
      const match = /^\/comparisons\/([a-f0-9-]+)(?:\/(rerun|export|reviews|source))?$/.exec(path);
      if (match?.[2] === 'source' && method === 'GET') {
        if (session.role !== 'engineer') throw new InputError('source','unavailable',404);
        const comparison = getComparison(match[1],session.account);
        const side = url.searchParams.get('side');
        const release = side === 'baseline' ? comparison.baseline : side === 'candidate' ? comparison.candidate : null;
        const run: RunEvidence | undefined = release?.runs.find((r: RunEvidence)=>r.id===url.searchParams.get('run'));
        const event = run?.trace.find(e=>e.id===url.searchParams.get('event'));
        if (!run || !event) throw new InputError('source','observed event unavailable',404);
        const sources = (event.sources ?? []).map(ref => inspectSource(ref));
        const evidenceIntegrity = inspectIntegrity(comparison);
        return send(200, { event: event.id, workflow: event.workflow, build: release.build, revision: event.revision,
          attempt: event.attempt, sequence: event.sequence, happenedAt: event.at, observedAt: event.observedAt,
          operation: event.operation, component: event.component, record: event.record ?? null,
          evidence: aggregateSourceState(sources), sources, evidenceIntegrity,
          ledger: run.ledgerReads.find(read=>read.effect===event.component) ?? null,
          delivery: 'UNAVAILABLE' });
      }
      if (match?.[2] === 'reviews' && (method === 'GET' || method === 'POST')) {
        if (method === 'POST' && session.role === 'support') throw new InputError('review','not permitted',403);
        const reviewInput = method === 'POST' ? await readInput() : null;
        const comparison = getComparison(match[1],session.account);
        const integrity = inspectIntegrity(comparison);
        const binding = digest(comparison);
        const replacement = db.prepare(`SELECT id FROM comparisons WHERE owner=? AND
          json_extract(value,'$.parent')=? AND expires>? ORDER BY rowid DESC LIMIT 1`)
          .get(session.account,comparison.id,clock());
        const currentClaim = comparison.claim && db.prepare(`SELECT id FROM claims WHERE owner=? AND
          json_extract(value,'$.workflow')=? AND expires>? ORDER BY rowid DESC LIMIT 1`)
          .get(session.account,comparison.claim.workflow,clock());
        const staleReason = !integrity.currentVerifiable ? 'Evidence integrity: '+integrity.reason : replacement ? 'A fresh rerun has its own evidence and review.' :
          currentClaim?.id !== comparison.claim?.id ? 'A newer claim interpretation was confirmed.' : null;
        if (method === 'GET') {
          const rows = db.prepare('SELECT value, digest FROM reviews WHERE comparison=? ORDER BY rowid').all(comparison.id);
          return send(200, { reviews: rows.map((row,index) => {
            const reason = staleReason ?? (row.digest !== binding ? 'Comparison evidence changed.' :
              index < rows.length-1 ? 'Newer wording was approved.' : null);
            return { ...JSON.parse(String(row.value)), current: reason === null, invalidationReason: reason };
          }) });
        }
        if (comparison.status !== 'complete') throw new InputError('comparison','wait for complete evidence',409);
        if (staleReason) throw new InputError('comparison',staleReason,409);
        const input = reviewInput!;
        if (input.evidence !== binding) throw new InputError('evidence','comparison evidence changed',409);
        const text = stringField(input.text,'text');
        const review = { id: randomUUID(), reviewer: session.account, text, reviewedAt: clock(), claim: comparison.claim.id,
          comparison: comparison.id, baseline: comparison.baseline.revision, candidate: comparison.candidate.revision, policy: 'demo-1',
          evidence: binding, materialDigest: digest({ text, evidence: binding, policy: 'demo-1' }) };
        db.prepare('INSERT INTO reviews VALUES (?,?,?,?)').run(review.id,comparison.id,binding,JSON.stringify(review));
        return send(201, review);
      }
      if (method === 'GET' && match && match[2] !== 'rerun') {
        const result = getComparison(match[1], session.account);
        const evidenceIntegrity = inspectIntegrity(result);
        const historical = result.status==='complete' && !evidenceIntegrity.currentVerifiable;
        const finding = historical ? 'Unresolved comparison' : result.finding;
        if (match[2] === 'export') {
          if (historical && url.searchParams.get('historical')!=='1') throw new InputError('evidence','integrity could not be verified; rerun or explicitly request a historical export',409);
          const release = (side: ReturnType<typeof evaluate>, name: 'baseline' | 'candidate') => {
            const projectedRuns = side.runs.map((run, index) => {
              const reference = `${name}-${index + 1}`;
              const records = new Map(run.records.map((record, recordIndex) =>
                [record.id, { reference: `${reference}-record-${recordIndex + 1}`, effect: record.effect }]));
              return { run, reference, records };
            });
            const byId = new Map(projectedRuns.map(run => [run.run.id, run]));
            return {
              revision: side.revision, configDigest: side.configDigest, status: side.status, applicability:side.applicability,
              evidenceDiagnostics:side.evidenceDiagnostics,
              clauses: side.clauses.map(({ effect, text, status, applicability, coverage, tested, required, witnesses, recordWitnesses = [] }) => {
                return {
                  effect, text, status, applicability, coverage, tested, required,
                  witnesses: witnesses.flatMap(id => byId.get(id)?.reference ?? []),
                  recordWitnesses: recordWitnesses.flatMap(witness => {
                    const run = byId.get(witness.runId);
                    if (!run) return [];
                    const ids = new Set(witness.records);
                    return [{ run: run.reference, records: [...run.records]
                      .filter(([id]) => ids.has(id)).map(([, record]) => record.reference) }];
                  })
                };
              }),
              runs: projectedRuns.map(({ run: { schedule, counts, screen, delivery, trace }, reference, records }) => ({
                reference, schedule, counts, screen, delivery, records: [...records.values()],
                observations: trace.map(e => ({ reference: e.id, attempt: e.attempt, component: e.component, operation: e.operation }))
              }))
            };
          };
          const { claim: _, ...replay } = result.replay;
          return send(200, { schemaVersion: 1, status: result.status, replay, evidenceIntegrity, ...(result.status === 'complete' ? {
            finding, ...(historical ? {historicalFinding:result.finding} : {}), transitions: result.transitions, evidenceDiagnostics:result.evidenceDiagnostics,
            guide: result.claim.guide, guideRevision: result.claim.revision,
            passage: result.claim.text, audience: result.claim.audience, predicates: result.claim.clauses,
            baseline: release(result.baseline, 'baseline'), candidate: release(result.candidate, 'candidate') } : {}) });
        }
        const progress = active.get(result.id);
        if (progress) return send(200, { ...result, status: 'running', progress });
        const {evidenceSeal, ...snapshot} = result;
        const payload = session.role !== 'engineer' && result.status === 'complete'
          ? { ...snapshot, baseline: supportRelease(result.baseline), candidate: supportRelease(result.candidate) } : snapshot;
        return send(200, { ...payload, evidenceIntegrity, ...(historical ? {finding,historicalFinding:result.finding} : {}),
          ...(session.role==='engineer' && evidenceSeal ? {evidenceManifestDigest:evidenceSeal.manifestDigest} : {}),
          reviewEvidence: evidenceIntegrity.currentVerifiable ? digest(result) : null });
      }
      if (method === 'POST' && (path === '/comparisons' || match?.[2] === 'rerun')) {
        const input = await readInput();
        const parent = match ? getComparison(match[1], session.account) : null;
        const params = parent?.replay ?? input;
        const key = stringField(input.key, 'key');
        const baseline = selectedManifest(params.baseline);
        const candidate = selectedManifest(params.candidate);
        const claimId = stringField(params.claim, 'claim');
        const row = db.prepare('SELECT value FROM claims WHERE id=? AND owner=? AND expires>?').get(claimId, session.account, clock());
        if (!row) throw new InputError('claim', 'confirm a current interpretation first', 409);
        const claim: Claim = JSON.parse(String(row.value));
        if (baseline.workflow !== claim.workflow || candidate.workflow !== claim.workflow) throw new InputError('build', 'workflow mappings must match');
        const selected = params.schedules ?? claim.requiredSchedules;
        const repeats = params.repeats ?? 3;
        if (!Array.isArray(selected) || !selected.length || new Set(selected).size !== selected.length ||
          selected.some(schedule => !schedules.includes(schedule)) || !Number.isInteger(repeats) ||
          Number(repeats) < 1 || Number(repeats) > 3) throw new InputError('coverage', 'choose valid schedules and 1–3 repeats');
        if (selected.length !== claim.requiredSchedules.length || claim.requiredSchedules.some(schedule => !selected.includes(schedule))) {
          throw new InputError('schedules','coverage differs from the confirmed interpretation',409);
        }
        const replay = { baseline: baseline.build, candidate: candidate.build, claim: claimId, schedules: claim.requiredSchedules, repeats: Number(repeats) };
        const signature = digest({ replay, parent: parent?.id ?? null });
        const existing = db.prepare('SELECT id,digest,expires FROM comparisons WHERE owner=? AND submission=?').get(session.account, key);
        if (existing) {
          if (existing.digest !== signature || Number(existing.expires) <= clock()) throw new InputError('key', 'submission key already used', 409);
          return send(200, { id: existing.id });
        }
        if (judge && (active.size >= 8 ||
          Number(db.prepare('SELECT COUNT(*) AS n FROM comparisons WHERE owner=? AND expires>?').get(session.account,clock())?.n) >= 12)) {
          throw new InputError('comparison','demo capacity reached; try again later or reset',429);
        }
        const id = randomUUID();
        const initial = { id, parent: parent?.id ?? null, schemaVersion: 1, status: 'incomplete', replay };
        const expires = clock() + day;
        db.prepare('INSERT INTO comparisons VALUES (?,?,?,?,?,?)').run(id, session.account, key, signature, JSON.stringify(initial), expires);
        files.trackExpiry(expires);
        const progress = { completed: 0, expected: 2 * replay.schedules.length * replay.repeats };
        active.set(id, progress);
        const comparisonExists = db.prepare('SELECT id FROM comparisons WHERE id=?');
        const compare = async (manifest: typeof baseline) => {
          const runs: RunEvidence[] = [];
          for (const schedule of replay.schedules) for (let repeat = 0; repeat < replay.repeats; repeat++) {
            await yieldToHttp();
            if (closing || expires <= clock() || !comparisonExists.get(id)) throw new Error('Comparison interrupted');
            await onRun?.(progress.completed);
            if (closing || expires <= clock() || !comparisonExists.get(id)) throw new Error('Comparison interrupted');
            let tick = clock();
            const runId = files.reserve('comparison', session.account, id, expires);
            const run = new RegistrationRun(dir, manifest, schedule, token, () => tick++, runId);
            const requestKey = randomUUID();
            run.submit(token, requestKey, claim.workflow);
            run.submit(token, requestKey, claim.workflow);
            runs.push({ ...run.evidence(), repetition:repeat+1, inputKey:digest({ workflow:claim.workflow, action:manifest.action }) });
            progress.completed++;
          }
          return evaluate(claim, manifest, runs, replay.repeats);
        };
        const job = (async () => {
          try {
            const left = await compare(baseline);
            const right = await compare(candidate);
            const comparison = compareObligations(left.clauses.map(c => ({id:c.effect, version:claim.revision, status:c.status,applicability:c.applicability})),
              right.clauses.map(c => ({id:c.effect, version:claim.revision, status:c.status,applicability:c.applicability})));
            const evidenceDiagnostics=[...left.evidenceDiagnostics.map(item=>({...item,side:'baseline'})),
              ...right.evidenceDiagnostics.map(item=>({...item,side:'candidate'}))];
            const result = { ...initial, status: 'complete', ...comparison, claim, baseline: left, candidate: right,evidenceDiagnostics };
            const evidenceSeal = sealComparison(dir,result);
            db.prepare('UPDATE comparisons SET value=? WHERE id=?').run(JSON.stringify({...result,evidenceSeal}), id);
          } catch {
            // The reserved incomplete record remains available for a clean rerun.
          } finally {
            active.delete(id);
          }
        })();
        jobs.add(job);
        void job.finally(() => jobs.delete(job));
        return send(201, { id });
      }
      return send(404, { error: 'Route unavailable' });
    } catch (error) {
      if (error instanceof InputError) return send(error.status, { error: error.message });
      return send(500, { error: 'Unable to complete the local operation' });
    }
  });
  return {
    async listen(port = 0) {
      await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, judge ? '0.0.0.0' : '127.0.0.1', resolve); });
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('TCP address missing');
      return 'http://127.0.0.1:' + address.port;
    },
    async close() {
      closing = true;
      clearInterval(timer);
      const endingCooked=cooked.close();
      await new Promise<void>(resolve => server.close(() => resolve()));
      await endingCooked;
      await Promise.all(jobs);
      await cases.close();
      await cookedWorkspace.close();
      db.close();
    }
  };
}
