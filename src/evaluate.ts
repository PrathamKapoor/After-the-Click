import type { Claim, Manifest } from './contracts.ts';
import { digest } from './contracts.ts';
import { evaluateManaged } from './evaluate-managed.ts';
import type { RunEvidence } from './fixture.ts';

export { classify, compareObligations, refuted, supported, unresolved } from './evaluate-managed.ts';
export type { ObligationResult } from './evaluate-managed.ts';

export function evaluate(claim: Claim, manifest: Manifest, runs: RunEvidence[], repeats: number) {
  const expectedInput = digest({ workflow: claim.workflow, action: manifest.action });
  return evaluateManaged(claim, manifest, runs, repeats, expectedInput);
}
