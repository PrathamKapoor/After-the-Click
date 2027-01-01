import { useMemo } from 'react';

interface EvidenceReceipt {
  id: string;
  job_id: string;
  collector: string;
  collector_version: string;
  scope: string;
  authority: string;
  completeness: string;
  source_identity: string;
  run_id: string;
  recorded_at: string;
  payload_digest: string;
  withdrawn_at: string | null;
  withdrawal_reason: string | null;
  effect_id: string | null;
  collectorId?: string;
  observedAtBefore?: string;
  observedAtAfter?: string;
  operation?: string;
  correlationKey?: string;
  scenario?: string;
  failureMechanism?: string;
  boundary?: unknown;
  event?: string;
}

interface InvestigationStep {
  id: string;
  seq: number;
  ordinal: number | null;
  kind: string;
  detail: string;
  state: string;
  created_at: string;
}

interface InvestigationDetail {
  id: string;
  obligation_id: string;
  status: string;
  verdict: string | null;
  receipts?: EvidenceReceipt[];
  steps?: InvestigationStep[];
}

type CompletenessStatus = 'complete' | 'partial' | 'missing' | 'withdrawn';

function effectLabel(effect: string) {
  return effect === 'booking' ? 'Booking records' : effect === 'job' ? 'Confirmation jobs' : effect;
}

function completenessBadge(status: CompletenessStatus) {
  const style: Record<CompletenessStatus, { color: string; bg: string; border: string }> = {
    complete: { color: '#55764a', bg: '#13231c', border: '#55764a' },
    partial: { color: '#6a542f', bg: '#241f14', border: '#6a542f' },
    missing: { color: '#6a373b', bg: '#3a191d44', border: '#6a373b' },
    withdrawn: { color: '#8da59e', bg: '#182524', border: '#38504b' },
  };
  const s = style[status];
  return (
    <span className="workspace-state" style={{ color: s.color, borderColor: s.border, backgroundColor: s.bg }}>
      {status === 'complete' ? 'Complete' : status === 'partial' ? 'Partial' : status === 'withdrawn' ? 'Withdrawn' : 'Missing'}
    </span>
  );
}

interface EvidenceCompletenessProps {
  investigation: InvestigationDetail | null;
}

export default function EvidenceCompleteness({ investigation }: EvidenceCompletenessProps) {
  const effects = useMemo(() => {
    const set = new Set<string>();
    investigation?.receipts?.forEach(r => { if (r.effect_id) set.add(r.effect_id); });
    investigation?.steps?.forEach(step => {
      if (step.detail) {
        try {
          const parsed = JSON.parse(step.detail);
          if (parsed?.effect_id) set.add(parsed.effect_id);
          if (Array.isArray(parsed?.witnesses)) parsed.witnesses.forEach((w: any) => { if (w.effect_id) set.add(w.effect_id); });
        } catch { /* ignore */ }
      }
    });
    return Array.from(set);
  }, [investigation]);

  const completenessMap = useMemo(() => {
    if (!investigation) return new Map<string, CompletenessStatus>();
    const map = new Map<string, CompletenessStatus>();
    effects.forEach(effect => {
      const receipts = (investigation.receipts ?? []).filter(r => r.effect_id === effect);
      const completeRead = receipts.some(r => r.completeness === 'full' && r.source_identity);
      const hasPartial = receipts.some(r => r.completeness === 'partial');
      const withdrawn = receipts.some(r => r.withdrawn_at !== null);
      if (withdrawn) { map.set(effect, 'withdrawn'); return; }
      if (completeRead) { map.set(effect, 'complete'); return; }
      if (hasPartial) { map.set(effect, 'partial'); return; }
      map.set(effect, 'missing');
    });
    return map;
  }, [investigation, effects]);

  const statusCounts = useMemo(() => {
    const counts: Record<CompletenessStatus, number> = { complete: 0, partial: 0, missing: 0, withdrawn: 0 };
    completenessMap.forEach(status => { counts[status]++; });
    return counts;
  }, [completenessMap]);

  const allComplete = completenessMap.size > 0 && [...completenessMap.values()].every(s => s === 'complete');
  const hasMissing = completenessMap.size > 0 && [...completenessMap.values()].some(s => s === 'missing');
  const hasPartialOrWithdrawn = completenessMap.size > 0 && [...completenessMap.values()].some(s => s === 'partial' || s === 'withdrawn');

  return (
    <section className="workspace-card workspace-card-wide" id="evidence-completeness">
      <h3>Evidence completeness map</h3>
      <p className="workspace-empty">Each reviewed effect is mapped to its strongest observation: a complete, correctly scoped readback; a partial observation; a missing observation; or withdrawn evidence. A partial observation is a bound, not a proof.</p>
      <div className="completeness-summary">
        <span className="completeness-chip status-complete">{statusCounts.complete} complete</span>
        <span className="completeness-chip status-partial">{statusCounts.partial} partial</span>
        <span className="completeness-chip status-missing">{statusCounts.missing} missing</span>
        <span className="completeness-chip status-withdrawn">{statusCounts.withdrawn} withdrawn</span>
      </div>
      <div className="completeness-grid">
        {effects.length === 0 && <p className="workspace-empty">No effects discovered in this investigation yet.</p>}
        {effects.map(effect => {
          const status = completenessMap.get(effect) ?? 'missing';
          const receipts = (investigation?.receipts ?? []).filter(r => r.effect_id === effect);
          return (
            <div key={effect} className="completeness-card">
              <div className="completeness-card-head">
                <span>{effectLabel(effect)}</span>
                {completenessBadge(status)}
              </div>
              <div className="completeness-card-body">
                {receipts.length === 0 && <p className="workspace-empty">No observations collected for this effect.</p>}
                {receipts.map((receipt: EvidenceReceipt) => (
                  <div key={receipt.id} className="completeness-receipt">
                    <div className="receipt-line"><span>Authority</span><span>{receipt.authority}</span></div>
                    <div className="receipt-line"><span>Scope</span><span>{receipt.scope}</span></div>
                    <div className="receipt-line"><span>Completeness</span><span>{receipt.completeness}</span></div>
                    <div className="receipt-line"><span>Collected</span><span>{receipt.recorded_at ? new Date(receipt.recorded_at).toLocaleString() : '—'}</span></div>
                    {receipt.withdrawn_at && <div className="receipt-line withdrawn-line"><span>Withdrawn</span><span>{new Date(receipt.withdrawn_at).toLocaleString()}</span></div>}
                    {receipt.payload_digest && <div className="receipt-line"><span>Receipt digest</span><code>{receipt.payload_digest.slice(0, 16)}…</code></div>}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <div className="completeness-verdict">
        {allComplete && <p className="workspace-empty" style={{ color: '#55764a' }}>All effects have complete, correctly scoped observations. This supports a current verdict.</p>}
        {hasMissing && <p className="workspace-notice" role="status">Some effects have no observations. Missing evidence means unresolved — never a silent pass.</p>}
        {hasPartialOrWithdrawn && <p className="workspace-notice" role="status">Partial or withdrawn observations are bounds, not proofs. They cannot by themselves establish support.</p>}
      </div>
    </section>
  );
}
