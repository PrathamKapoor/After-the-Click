import { randomUUID } from 'node:crypto';
import { InputError, manifests, stringField } from './contracts.ts';
import { RegistrationRun } from './fixture.ts';
import { retentionMs } from './retention.ts';
import { checks, histories, plan, waitAdvice } from './case.ts';
import type { Check, Question, Readings } from './case.ts';
import type { DatabaseSync } from 'node:sqlite';

type Session = { account: string; role: string };
type Observation = { id: keyof Readings; value?: boolean; at: number; cost: number; source: string };
type DemoCase = { id: string; owner: string; assigned: string; cutoff: number; snapshot: Required<Readings>;
  observations: Observation[]; requests: Map<string,string> };
export function caseService(dir: string, clock: () => number,
  observe: (snapshot: Required<Readings>, check: Check['id']) => boolean | undefined = (snapshot,check) => snapshot[check],
  reserve?: (owner: string, ref: string, expires: number) => string, db?: DatabaseSync) {
  const cases = new Map<string, DemoCase>();
  type InvestigationEvent = { sequence: number; kind: string; message: string; cost: number; elapsedMs: number; source?: string };
  type Investigation = { id: string; owner: string; role: string; caseId: string; question: Question; key: string; signature: string;
    status: string; reason: string; cost: number; forecast: number; alternatives: (string | number)[];
    events: InvestigationEvent[]; cancelled: boolean; done: Promise<InvestigationView> };
  type InvestigationView = Omit<Investigation,'done' | 'cancelled' | 'key' | 'signature' | 'owner' | 'role'>;
  const investigations = new Map<string,Investigation>();
  db?.exec(`CREATE TABLE IF NOT EXISTS demo_cases (id TEXT PRIMARY KEY, owner TEXT NOT NULL, expires INTEGER NOT NULL, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS case_investigations (id TEXT PRIMARY KEY, owner TEXT NOT NULL, case_id TEXT NOT NULL, expires INTEGER NOT NULL, value TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS case_investigations_expiry ON case_investigations(expires);`);
  function saveCase(record: DemoCase) {
    db?.prepare('INSERT OR REPLACE INTO demo_cases VALUES (?,?,?,?)').run(record.id,record.owner,
      record.cutoff+retentionMs,JSON.stringify({...record,requests:[...record.requests]}));
  }
  function saveInvestigation(run: Investigation) {
    const record = cases.get(run.caseId);
    if (!db || !record || investigations.get(run.id)!==run) return;
    const {done: _,...data} = run;
    db.prepare('INSERT OR REPLACE INTO case_investigations VALUES (?,?,?,?,?)').run(run.id,run.owner,run.caseId,
      record.cutoff+retentionMs,JSON.stringify(data));
  }
  if (db) {
    db.prepare('DELETE FROM case_investigations WHERE expires<=?').run(clock());
    db.prepare('DELETE FROM demo_cases WHERE expires<=?').run(clock());
    for (const row of db.prepare('SELECT value FROM demo_cases').all()) {
      const saved = JSON.parse(String(row.value));
      cases.set(saved.id,{...saved,requests:new Map(saved.requests)});
    }
    for (const row of db.prepare('SELECT value FROM case_investigations').all()) {
      const saved = JSON.parse(String(row.value));
      if (!cases.has(saved.caseId)) continue;
      if (saved.status === 'running') {
        saved.status = 'interrupted';
        saved.reason = 'Interrupted';
        saved.events.push({sequence:saved.events.length+1,kind:'stop',message:'Interrupted',cost:0,elapsedMs:0});
      }
      const run: Investigation = {...saved,cancelled:false,done:Promise.resolve(null as never)};
      investigations.set(run.id,run);
      run.done = Promise.resolve(project(run));
      saveInvestigation(run);
    }
  }
  function project(run: Investigation): InvestigationView { return {
    id:run.id,caseId:run.caseId,question:run.question,status:run.status,reason:run.reason,cost:run.cost,
    forecast:run.forecast,alternatives:[...run.alternatives],events:run.events.map(event=>({...event}))
  }; }
  let created = 0;
  const model = histories(false);
  const permitted = (session: Session) => session.role !== 'student' ? checks : [];
  const allowed = (record: DemoCase, session: Session) => record.cutoff + retentionMs > clock() &&
    (record.owner === session.account || record.assigned === session.account || session.role === 'support' ||
      (session.role === 'engineer' && record.owner === 'student'));
  function get(id: string, session: Session) {
    const record = cases.get(id);
    if (!record || !allowed(record,session)) throw new InputError('case', 'unavailable', 404);
    return record;
  }
  function projection(record: DemoCase, session: Session, question: Question) {
    const observations = session.role === 'student' ? [] : record.observations.filter(o => o.at <= clock());
    const readings = Object.fromEntries(observations.filter(o => o.value !== undefined).map(o => [o.id,o.value]));
    const available = permitted(session).filter(check => !observations.some(o => o.id === check.id && o.value === undefined));
    const decision = plan(model, readings, available, question);
    if (session.role === 'student') {
      const confirmed = record.observations.some(o => o.id === 'seat' && o.value && o.at <= clock());
      return { message: confirmed ? 'Your workshop registration is confirmed. You have a place.' : waitAdvice };
    }
    return { question, advice: waitAdvice, alternatives: decision.answers, plan: { checks: decision.checks, cost: decision.cost, reason: decision.reason },
      observations: observations.map(o => ({ check: o.id, value: o.value, state: o.value === undefined ? 'Unavailable' : 'Verified',
        cost: o.cost, source: o.source, observedAt: o.at })), cutoff: record.cutoff };
  }
  function question(value: unknown): Question {
    if (value === 'status' || value === 'eventualJobs') return value;
    throw new InputError('question','expected status or eventualJobs');
  }
  return {
    create(session: Session, training = false) {
      if (training ? session.role !== 'engineer' : session.role !== 'student') {
        throw new InputError('case', training ? 'training is unavailable' : 'use a student demo account',403);
      }
      const manifest = manifests.find(m => m.build === 'B')!;
      const id = randomUUID();
      const ledger = reserve?.(session.account, id, clock() + retentionMs);
      const run = new RegistrationRun(dir,manifest,created++ % 2 === 0 ? 'late_save' : 'late_stop',session.account,clock,ledger);
      run.submit(session.account,randomUUID(),'workshop');
      const record: DemoCase = { id, owner: session.account, assigned: 'reviewer', cutoff: clock(),
        snapshot: run.timeoutSnapshot(), observations: [], requests: new Map() };
      cases.set(record.id,record);
      saveCase(record);
      return { ref: record.id };
    },
    list(session: Session) { return [...cases.values()].filter(record => allowed(record,session)).map(record => ({ ref: record.id })); },
    read(id: string, session: Session, selected: unknown) { return projection(get(id,session),session,question(selected)); },
    check(input: Record<string,unknown>, session: Session) {
      const record = get(stringField(input.case,'case'),session);
      const selected = question(input.question);
      const check = permitted(session).find(c => c.id === input.check);
      if (!check) throw new InputError('check','not permitted',403);
      if (input.cutoff !== record.cutoff) throw new InputError('cutoff','refresh the case before checking',409);
      const key = session.account + ':' + stringField(input.key,'key');
      const signature = selected + ':' + check.id;
      if (record.requests.has(key) && record.requests.get(key) !== signature) throw new InputError('key','already used for another check',409);
      if (!record.observations.some(o => o.id === check.id)) {
        let value: boolean | undefined;
        try { value = observe(record.snapshot,check.id); } catch { /* Provider failure leaves the fact unknown. */ }
        record.observations.push({ id: check.id, value, at: clock(), cost: check.cost,
          source: value === undefined ? 'Timeout snapshot lookup unavailable' : 'Authoritative timeout snapshot' });
      }
      record.requests.set(key,signature);
      saveCase(record);
      return projection(record,session,selected);
    },
    investigate(input: Record<string,unknown>, session: Session, authorised: () => boolean) {
      const record = get(stringField(input.case,'case'),session);
      if (session.role === 'student') throw new InputError('investigation','not permitted',403);
      const selected = question(input.question);
      const key = stringField(input.key,'key');
      if (input.cutoff !== record.cutoff) throw new InputError('cutoff','refresh the case before investigating',409);
      const budget = input.budget === undefined ? 10 : input.budget;
      if (typeof budget !== 'number' || !Number.isFinite(budget) || budget < 0 || budget > 10) {
        throw new InputError('budget','expected a number from 0 to 10');
      }
      const signature = JSON.stringify([record.id,selected,record.cutoff,budget]);
      const previous = [...investigations.values()].find(item=>item.owner===session.account && item.key===key);
      if (previous) {
        if (previous.signature!==signature || previous.role!==session.role) throw new InputError('key','already used for another investigation',409);
        return {id:previous.id,done:previous.done};
      }
      if ([...investigations.values()].some(item=>item.owner===session.account && item.caseId===record.id && item.status==='running')) {
        throw new InputError('investigation','an investigation is already running',409);
      }
      const started=clock();
      const run: Investigation = {id:randomUUID(),owner:session.account,role:session.role,caseId:record.id,question:selected,key,signature,
        status:'running',reason:'',cost:0,forecast:0,alternatives:[],events:[],cancelled:false,done:Promise.resolve(null as never)};
      const emit=(kind:string,message:string,cost=0,source?:string)=>{
        run.events.push({sequence:run.events.length+1,kind,message,cost,elapsedMs:Math.max(0,clock()-started),...(source?{source}:{})});
        saveInvestigation(run);
      };
      investigations.set(run.id,run);
      saveInvestigation(run);
      run.done=(async()=>{
        emit('question',selected==='status'?'Current registration status':'Eventual confirmation jobs');
        for (let iteration=0;iteration<6;iteration++) {
          await new Promise<void>(resolve=>setImmediate(resolve));
          if (run.cancelled) {run.reason='Cancelled';break;}
          if (!authorised()) {run.reason='Permission revoked';break;}
          if (clock()-started>=10000) {run.reason='Timed out';break;}
          let current: ReturnType<typeof projection>;
          try { current=projection(get(record.id,session),session,selected); }
          catch {run.reason='Case unavailable';break;}
          if (!('plan' in current) || !current.plan || !current.alternatives) {run.reason='Permission revoked';break;}
          const decision=current.plan;
          run.alternatives=current.alternatives;
          if (iteration===0) {
            run.forecast=decision.cost;
            emit('plan',decision.checks.length ? 'Cheapest fixed distinguishing set: '+decision.checks.map(c=>c.id).join(', ') : decision.reason,0);
          }
          if (decision.reason!=='Checks available') {
            run.reason=decision.reason==='Already known'?'Resolved':decision.reason;
            break;
          }
          const next=decision.checks[0];
          if (run.cost+next.cost>budget) {run.reason='Insufficient budget';break;}
          emit('check','Check '+next.id+' to distinguish compatible outcomes.',0,'Synthetic timeout snapshot');
          const outcome = this.check({case:record.id,question:selected,check:next.id,cutoff:record.cutoff,key:run.id+'-'+iteration},session);
          run.cost+=next.cost;
          if (!('observations' in outcome) || !outcome.observations || !outcome.alternatives) {run.reason='Permission revoked';break;}
          const observed=outcome.observations.find(item=>item.check===next.id);
          emit('observation',observed?.state==='Unavailable' ? next.id+' unavailable' :
            next.id+' '+(observed?.value?'present':'absent'),next.cost,observed?.source);
          run.alternatives=outcome.alternatives;
          emit('alternatives',outcome.alternatives.length+' compatible answers remain');
        }
        run.reason ||= 'Call limit reached';
        run.status='complete';
        emit('stop',run.reason);
        return project(run);
      })();
      return {id:run.id,done:run.done};
    },
    readInvestigation(id: string, session: Session) {
      const run=investigations.get(id);
      if (!run || run.owner!==session.account || run.role!==session.role) throw new InputError('investigation','unavailable',404);
      get(run.caseId,session);
      return project(run);
    },
    listInvestigations(caseId: string, session: Session) {
      get(caseId,session);
      if (session.role === 'student') throw new InputError('investigation','not permitted',403);
      return [...investigations.values()].filter(run=>run.caseId===caseId && run.owner===session.account && run.role===session.role).map(project);
    },
    cancelInvestigation(id: string, session: Session) {
      const run=investigations.get(id);
      if (!run || run.owner!==session.account || run.role!==session.role) throw new InputError('investigation','unavailable',404);
      get(run.caseId,session);
      run.cancelled=true;
      return project(run);
    },
    reset(session: Session) {
      for (const [id, record] of cases) if (record.owner === session.account) cases.delete(id);
      for (const [id,run] of investigations) if (run.owner===session.account || !cases.has(run.caseId)) {
        run.cancelled=true;
        investigations.delete(id);
      }
      db?.prepare('DELETE FROM demo_cases WHERE owner=?').run(session.account);
      db?.prepare('DELETE FROM case_investigations WHERE owner=? OR case_id NOT IN (SELECT id FROM demo_cases)').run(session.account);
    },
    sweep(now: number) {
      for (const [id, record] of cases) if (record.cutoff + retentionMs <= now) cases.delete(id);
      for (const [id,run] of investigations) if (!cases.has(run.caseId)) {run.cancelled=true;investigations.delete(id);}
      db?.prepare('DELETE FROM case_investigations WHERE expires<=?').run(now);
      db?.prepare('DELETE FROM demo_cases WHERE expires<=?').run(now);
    },
    async close() {
      const running=[...investigations.values()].filter(run=>run.status==='running');
      for (const run of running) run.cancelled=true;
      await Promise.all(running.map(run=>run.done));
    }
  };
}
