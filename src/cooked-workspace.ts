import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { setImmediate as yieldToHttp } from 'node:timers/promises';
import { digest, InputError, stringField } from './contracts.ts';
import type { ReviewedObligation } from './guidance-review.ts';
import { planCookedInvestigation } from './cooked-investigation-planner.ts';
import type { CookedCheckId, CookedInvestigationScenario, InvestigationCheckResult, InvestigationOutcome } from './cooked-investigation-planner.ts';

const tools: { id: CookedCheckId; cost: number }[] = [
  { id: 'retry-scope', cost: 1 }, { id: 'native-fault-boundary', cost: 1 }, { id: 'ticket-existence', cost: 1 },
  { id: 'ticket-records', cost: 2 }, { id: 'held-credits', cost: 2 }, { id: 'terminal-records', cost: 4 }
];
type Evidence = {
  outcomes: { baseline: readonly InvestigationOutcome[]; candidate: readonly InvestigationOutcome[] };
  checks: readonly InvestigationCheckResult[];
  finding: string;
};
type Access = { account: string; role: string };
type Source = {
  binding: { obligations: readonly ReviewedObligation[]; scenario?:CookedInvestigationScenario };
  reviewDigest: string; evidenceDigest: string; evidenceRevision: number; finding: string;
  recommendations: readonly { audience: string; text: string }[];
  availableChecks: readonly CookedCheckId[];
};
type Adapter = {
  source: (who: Access, run: string) => Source;
  inspect: (who: Access, run: string, checks: readonly CookedCheckId[]) => Evidence;
};
type Event = { kind: 'plan' | 'observation' | 'stop'; tool?: CookedCheckId; reason?: string; summary?: string; cost?: number };
type Possibilities = ReturnType<typeof planCookedInvestigation>['possibilities'];
type Investigation = {
  id: string; run: string; scope: string; who: Access; budget: number;
  status: 'running' | 'complete' | 'cancelled' | 'interrupted'; reason: string; cost: number;
  possibilities: Possibilities; finding: string; events: Event[]; permitted: CookedCheckId[];
  evidence?: Evidence;
  pending?: { id: CookedCheckId; cost: number };
};
type SavedDraft = { audience: string; text: string; revision: string; material: string; editVersion: number; approvedAt?: number };

function material(source: Source, who: Access, run: string) {
  return digest([run, who.account, who.role, source.reviewDigest, source.evidenceDigest, source.evidenceRevision]);
}

export function createCookedWorkspace(db: DatabaseSync, adapter: Adapter, clock = Date.now) {
  db.exec(`CREATE TABLE IF NOT EXISTS cooked_investigations (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, run TEXT NOT NULL, request TEXT NOT NULL,
    signature TEXT NOT NULL, value TEXT NOT NULL, UNIQUE(owner,run,request));
  CREATE TABLE IF NOT EXISTS cooked_wording (
    owner TEXT NOT NULL, run TEXT NOT NULL, audience TEXT NOT NULL, value TEXT NOT NULL,
    PRIMARY KEY(owner,run,audience));`);
  const active = new Map<string, Promise<void>>();
  let closing = false;
  const save = db.prepare('UPDATE cooked_investigations SET value=? WHERE id=? AND owner=?');
  const read = db.prepare('SELECT value FROM cooked_investigations WHERE id=? AND owner=?');
  const previous = db.prepare('SELECT signature,value FROM cooked_investigations WHERE owner=? AND run=? AND request=?');
  const insert = db.prepare('INSERT INTO cooked_investigations VALUES (?,?,?,?,?,?)');
  const storedDrafts = db.prepare('SELECT value FROM cooked_wording WHERE owner=? AND run=?');
  const saveDraft = db.prepare(`INSERT INTO cooked_wording VALUES (?,?,?,?)
    ON CONFLICT(owner,run,audience) DO UPDATE SET value=excluded.value`);

  function publish(state: Investigation) {
    const { id, status, reason, cost, budget, possibilities, finding, events } = state;
    return { id, status, reason, cost, budget, possibilities, finding, events };
  }
  function update(state: Investigation) {
    save.run(JSON.stringify(state), state.id, state.who.account);
  }
  function load(id: string, who: Access): Investigation {
    const row = read.get(id, who.account);
    if (!row) throw new InputError('investigation', 'unavailable', 404);
    const state: Investigation = JSON.parse(String(row.value));
    if (state.who.role !== who.role) throw new InputError('investigation', 'unavailable', 404);
    return state;
  }
  function stop(state: Investigation, status: Investigation['status'], reason: string) {
    state.status = status;
    state.reason = reason;
    state.events.push({ kind: 'stop', reason });
    update(state);
  }
  function current(state: Investigation) {
    const source = adapter.source(state.who, state.run);
    if (state.scope !== material(source, state.who, state.run)) {
      throw new InputError('investigation', 'comparison evidence or review changed', 409);
    }
    return source;
  }
  function reconcile(state: Investigation) {
    if (state.status === 'running' && !active.has(state.id)) {
      stop(state, 'interrupted', 'Server restarted. Resume to continue the authorised checks.');
    }
    return publish(state);
  }
  function drive(id: string, who: Access, authorised: () => boolean) {
    const job = (async () => {
      for (;;) {
        await yieldToHttp();
        if (!read.get(id, who.account)) return;
        const state = load(id, who);
        if (state.status !== 'running') return;
        if (closing || !authorised()) {
          stop(state, 'interrupted', closing ? 'Server stopped. Resume to continue.' : 'Session ended. Resume after signing in.');
          return;
        }
        try {
          const source = current(state);
          const evidence = state.evidence ?? { checks: [], outcomes: { baseline: [], candidate: [] }, finding: state.finding };
          if (!state.pending) {
            const decision = planCookedInvestigation({ scenario:source.binding.scenario,obligations:source.binding.obligations,outcomes:evidence.outcomes,
              checks: evidence.checks, tools: tools.filter(tool => state.permitted.includes(tool.id) && source.availableChecks.includes(tool.id)),
              remainingBudget: state.budget - state.cost });
            state.possibilities = decision.possibilities;
            state.finding = evidence.finding;
            if (decision.stop) {
              stop(state, 'complete', decision.stop.reason);
              return;
            }
            const { id: tool, cost, reason } = decision.next;
            state.pending = { id: tool, cost };
            state.events.push({ kind: 'plan', tool, reason, cost });
            update(state);
            continue;
          }
          const { id: check, cost } = state.pending;
          if (!source.availableChecks.includes(check)) {
            stop(state, 'complete', 'The selected read is no longer authorised.');
            return;
          }
          const performed = [...evidence.checks.map(item => item.id), check];
          const observed = adapter.inspect(who, state.run, performed);
          const reading = observed.checks.find(item => item.id === check);
          state.evidence = { outcomes: observed.outcomes, finding: observed.finding, checks: reading ? observed.checks :
            [...evidence.checks, { id: check, available: false, summary: 'No validated observation.' }] };
          state.finding = observed.finding;
          state.cost += cost;
          delete state.pending;
          state.events.push({ kind: 'observation', tool: check,
            summary: reading?.summary ?? 'The collector returned no validated observation.', cost });
          update(state);
        } catch (error) {
          stop(state, 'complete', error instanceof InputError ? error.message : 'The scoped collector became unavailable.');
          return;
        }
      }
    })();
    active.set(id, job);
    void job.then(() => active.delete(id), () => active.delete(id));
  }

  function wording(who: Access, run: string, input?: Record<string, unknown>) {
    const source = adapter.source(who, run);
    const scope = material(source, who, run);
    const rows = new Map(storedDrafts.all(who.account, run).map(row => {
      const draft: SavedDraft = JSON.parse(String(row.value));
      return [draft.audience, draft];
    }));
    if (input) {
      const audience = stringField(input.audience, 'audience');
      if (!source.recommendations.some(item => item.audience === audience)) throw new InputError('audience', 'choose a listed audience');
      const prior = rows.get(audience);
      let draft: SavedDraft;
      const storedEditVersion = prior?.editVersion ?? 0;
      if (input.action === 'save') {
        const text = typeof input.text === 'string' ? input.text.trim() : '';
        if (!text || text.length > 1000) throw new InputError('text', 'expected between 1 and 1000 characters');
        // Optimistic concurrency: a save must carry the edit version it was
        // taken from; a stale save is rejected so an older save can never win.
        const expectedEditVersion = Number.isInteger(input.expectedEditVersion) ? input.expectedEditVersion : null;
        if (expectedEditVersion !== null && expectedEditVersion !== storedEditVersion) {
          throw new InputError('draft', 'the wording was changed elsewhere; reload and retry', 409);
        }
        if (prior?.text === text && prior.material === scope) {
          draft = prior;
          if (draft.editVersion === undefined) draft.editVersion = storedEditVersion;
        } else {
          draft = { audience, text, revision: randomUUID(), material: scope, editVersion: storedEditVersion + 1 };
        }
      } else if (input.action === 'approve') {
        // Approval binds the exact persisted text, its server-bound revision
        // and edit version, plus the current evidence scope. Editing or a
        // concurrent save invalidates approval.
        const expectedEditVersion = Number.isInteger(input.editVersion) ? input.editVersion : null;
        if (!prior || prior.revision !== input.revision || prior.material !== scope ||
            (expectedEditVersion !== null && prior.editVersion !== expectedEditVersion)) {
          throw new InputError('draft', 'save the wording against the current evidence before approving', 409);
        }
        draft = { ...prior, approvedAt: prior.approvedAt ?? clock() };
      } else throw new InputError('action', 'choose save or approve');
      saveDraft.run(who.account, run, audience, JSON.stringify(draft));
      rows.set(audience, draft);
    }
    return { drafts: source.recommendations.map(template => {
      const draft = rows.get(template.audience);
      const current = draft?.material === scope;
      return { ...template, text: draft?.text ?? template.text, revision: draft?.revision ?? null, current,
        editVersion: draft?.editVersion ?? null,
        approved: current && draft.approvedAt !== undefined, approvedAt: draft?.approvedAt,
        invalidationReason: draft && !current ? 'Comparison evidence changed. Save and review the wording again.' : undefined };
    }) };
  }

  return {
    start(who: Access, run: string, input: Record<string, unknown>, authorised: () => boolean) {
      const source = adapter.source(who, run);
      const key = stringField(input.key, 'key');
      const budget = input.budget ?? 10;
      const start = input.start ?? 'http-only';
      const allowed = input.permittedTools ?? tools.map(tool => tool.id);
      if (key.length > 128 || typeof budget !== 'number' || !Number.isSafeInteger(budget) || budget < 0 || budget > 30 ||
          (start !== 'current' && start !== 'http-only') || !Array.isArray(allowed) ||
          allowed.some(id => !tools.some(tool => tool.id === id))) throw new InputError('investigation', 'invalid check budget, starting evidence or tool scope');
      const permitted = tools.map(tool => tool.id).filter(id => allowed.includes(id));
      const scope = material(source, who, run);
      const signature = digest([scope, start, budget, permitted]);
      const prior = previous.get(who.account, run, key);
      if (prior) {
        if (prior.signature !== signature) throw new InputError('key', 'already used for another investigation', 409);
        return { id: (JSON.parse(String(prior.value)) as Investigation).id };
      }
      const id = randomUUID();
      const known = start === 'current' && source.finding !== 'Unresolved comparison';
      const state: Investigation = { id, run, scope, who: { account: who.account, role: who.role }, budget, status: known ? 'complete' : 'running',
        reason: known ? 'Available evidence already establishes this comparison.' : '', cost: 0, possibilities: [],
        finding: known ? source.finding : 'Unresolved comparison', permitted, events: known ? [{ kind: 'stop', reason: 'Available evidence already establishes this comparison.' }] : [] };
      insert.run(id, who.account, run, key, signature, JSON.stringify(state));
      if (!known) drive(id, who, authorised);
      return { id };
    },
    list(who: Access, run: string) {
      const scope = material(adapter.source(who, run), who, run);
      const entries = db.prepare('SELECT value FROM cooked_investigations WHERE owner=? AND run=? ORDER BY rowid DESC').all(who.account, run);
      return { investigations: entries.map(row => JSON.parse(String(row.value)) as Investigation)
        .filter(state => state.scope === scope).map(reconcile) };
    },
    get(who: Access, id: string) {
      const state = load(id, who);
      current(state);
      return reconcile(state);
    },
    cancel(who: Access, id: string) {
      const state = load(id, who);
      adapter.source(who, state.run);
      if (state.status === 'running' || state.status === 'interrupted') stop(state, 'cancelled', 'Investigation cancelled.');
      return publish(state);
    },
    resume(who: Access, id: string, authorised: () => boolean) {
      const state = load(id, who);
      current(state);
      reconcile(state);
      if (state.status !== 'interrupted') throw new InputError('investigation', 'only interrupted investigations can resume', 409);
      state.status = 'running';
      state.reason = '';
      update(state);
      drive(id, who, authorised);
      return publish(state);
    },
    wording,
    reset(owner: string) {
      db.prepare('DELETE FROM cooked_investigations WHERE owner=?').run(owner);
      db.prepare('DELETE FROM cooked_wording WHERE owner=?').run(owner);
    },
    sweep() {
      db.exec(`DELETE FROM cooked_investigations WHERE run NOT IN (SELECT id FROM cooked_runs);
        DELETE FROM cooked_wording WHERE run NOT IN (SELECT id FROM cooked_runs);`);
    },
    async close() {
      closing = true;
      await Promise.allSettled(active.values());
    }
  };
}
