type Context = { identity: string; revision: string; policy: string; config: string };
type Verification = Context & { state: 'verified' | 'unverified'; effectiveAt: number; observedAt: number };
type Confirmation = Context & { committedAt: number; final: boolean };

export function verificationBeforeConfirmation(confirmation: Confirmation, records: Verification[], cutoff: number) {
  if (!confirmation.final || confirmation.committedAt > cutoff) return 'Uncertain';
  const matching = records.filter(record => record.identity === confirmation.identity &&
    record.revision === confirmation.revision && record.policy === confirmation.policy &&
    record.config === confirmation.config && record.effectiveAt <= confirmation.committedAt && record.observedAt <= cutoff);
  const latest = Math.max(...matching.map(record => record.effectiveAt));
  const states = new Set(matching.filter(record => record.effectiveAt === latest).map(record => record.state));
  if (states.size !== 1) return 'Uncertain';
  return states.has('verified') ? 'Verified' : 'Contradicted';
}