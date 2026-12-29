import { createHash } from 'node:crypto';

/** Cooked derives the owner from the device identifier exactly this way. */
export function computeOwner(deviceId: string): string {
  return createHash('sha256').update(deviceId).digest('hex');
}

export interface StateRow {
  key: string;
  payload: string;
}

export interface DurableOrder {
  id: string;
  owner: string;
  status: string;
  total: number;
  name: string;
  [field: string]: unknown;
}

/** Extracts the durable order records from a captured state snapshot. */
export function extractOrders(stateRows: StateRow[], stateKey = 'pickup:v1'): DurableOrder[] {
  for (const row of stateRows) {
    if (row.key === stateKey) {
      try {
        const parsed = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
        return Array.isArray(parsed.orders) ? parsed.orders : [];
      } catch {
        return [];
      }
    }
  }
  return [];
}

const canonical = (value: unknown): string => JSON.stringify(value, Object.keys((value ?? {}) as object).sort());

export interface Attribution {
  selectionPolicy: string;
  investigation: {
    beforeCount: number;
    afterCount: number;
    createdDuringExecution: DurableOrder[];
    createdCount: number;
  };
  excluded: {
    unrelatedCount: number;
    unrelated: { id: string; ownerPrefix: string }[];
  };
  audit: {
    globalPreCount: number;
    globalPostCount: number;
  };
}

/**
 * Selects the records that belong to the investigated identity.
 *
 * @param preState  orders captured BEFORE the experiment (may be empty)
 * @param postState orders captured AFTER the experiment
 * @param owner     sha256 hex of the investigated device identity
 */
export function attributeRecords(preState: DurableOrder[], postState: DurableOrder[], owner: string): Attribution {
  const ownerOf = (order: DurableOrder) => String(order.owner ?? '');
  const idOf = (order: DurableOrder) => String(order.id ?? '');
  const before = preState.filter(order => ownerOf(order) === owner);
  const after = postState.filter(order => ownerOf(order) === owner);
  const beforeIds = new Set(before.map(idOf));
  const created = after.filter(order => !beforeIds.has(idOf(order)));
  const unrelated = postState.filter(order => ownerOf(order) !== owner);
  const policy = 'Records are attributed by owner == sha256(device identity); ' +
    'pre-experiment records establish the baseline; only records created ' +
    'during the investigated execution (delta by durable record id) are ' +
    'evaluated; unrelated owners are excluded and listed.';
  void canonical;
  return {
    selectionPolicy: policy,
    investigation: {
      beforeCount: before.length,
      afterCount: after.length,
      createdDuringExecution: created,
      createdCount: created.length
    },
    excluded: {
      unrelatedCount: unrelated.length,
      unrelated: unrelated.map(order => ({ id: idOf(order), ownerPrefix: ownerOf(order).slice(0, 16) }))
    },
    audit: {
      globalPreCount: preState.length,
      globalPostCount: postState.length
    }
  };
}

export interface EvidenceRecord {
  collector: string;
  scope: string;
  authority: 'primary-record' | 'response';
  completeness: 'full' | 'partial';
  effectId: string | undefined;
  payload: Record<string, unknown>;
}

/** Builds the runner-shaped evidence payloads from an attribution result.
 *  The evaluated payload carries ONLY the investigation-scoped delta; the
 *  raw global observations are preserved under a separate, non-evaluated
 *  field. */
export function buildEvidence(
  attribution: Attribution,
  attempts: Record<string, unknown>[],
  attemptsMeta: Record<string, unknown>[]
): EvidenceRecord[] {
  const created = attribution.investigation.createdDuringExecution;
  return [
    {
      collector: 'sqlite',
      scope: 'durable records attributed to the investigated device identity',
      authority: 'primary-record',
      completeness: 'full',
      effectId: undefined,
      payload: {
        table: 'state:pickup:v1 (owner-scoped delta)',
        rows: created,
        selectionPolicy: attribution.selectionPolicy,
        excludedUnrelatedCount: attribution.excluded.unrelatedCount,
        globalPreCount: attribution.audit.globalPreCount,
        globalPostCount: attribution.audit.globalPostCount
      }
    },
    {
      collector: 'http',
      scope: 'attempt responses',
      authority: 'response',
      completeness: 'partial',
      effectId: undefined,
      payload: { attempts, attemptsMeta }
    }
  ];
}
