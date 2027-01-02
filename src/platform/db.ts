import { Kysely, PostgresDialect, sql, type Dialect } from 'kysely';
import { Pool } from '@neondatabase/serverless';
import { Pool as TcpPool } from 'pg';
import { NodeSqliteDialect } from '@better-auth/kysely-adapter/node-sqlite-dialect';
import { DatabaseSync } from 'node:sqlite';

export interface UserTable {
  id: string;
  name: string;
  email: string;
  emailVerified: number | boolean;
  image: string | null;
  createdAt: string | Date;
  updatedAt: string | Date;
}
export interface SessionTable {
  id: string;
  expiresAt: string | Date;
  token: string;
  createdAt: string | Date;
  updatedAt: string | Date;
  ipAddress: string | null;
  userAgent: string | null;
  userId: string;
}
export interface AccountTable {
  id: string;
  accountId: string;
  providerId: string;
  userId: string;
  accessToken: string | null;
  refreshToken: string | null;
  idToken: string | null;
  accessTokenExpiresAt: string | Date | null;
  refreshTokenExpiresAt: string | Date | null;
  scope: string | null;
  password: string | null;
  createdAt: string | Date;
  updatedAt: string | Date;
}
export interface VerificationTable {
  id: string;
  identifier: string;
  value: string;
  expiresAt: string | Date;
  createdAt: string | Date;
  updatedAt: string | Date;
}
export interface WorkspaceTable {
  id: string;
  name: string;
  kind: string;
  owner_user_id: string;
  created_at: string;
}
export interface WorkspaceMemberTable {
  workspace_id: string;
  user_id: string;
  role: string;
  created_at: string;
}
export interface ProjectTable {
  id: string;
  workspace_id: string;
  name: string;
  created_at: string;
  onboarding_step?: string;
}
export interface ReviewedContractTable {
  id: string;
  project_id: string;
  title: string;
  promise_text: string;
  payload: string;
  digest: string;
  version: number;
  state: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}
export interface InvestigationTable {
  id: string;
  project_id: string;
  objective: string;
  status: string;
  result: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}
export interface EvidenceReferenceTable {
  id: string;
  investigation_id: string | null;
  contract_id: string | null;
  kind: string;
  uri: string;
  digest: string;
  created_by: string;
  created_at: string;
}
export interface AuditEventTable {
  id: string;
  workspace_id: string;
  actor_user_id: string | null;
  action: string;
  target: string;
  detail: string | null;
  created_at: string;
}
export interface SourceSnapshotTable {
  proposal_json: string | null;
  id: string;
  project_id: string;
  digest: string;
  file_count: number;
  byte_count: number;
  origin: string;
  repository_ref: string | null;
  created_by: string;
  created_at: string;
}
export interface DiscoveredCandidateTable {
  id: string;
  snapshot_id: string;
  kind: string;
  method: string | null;
  path: string | null;
  file: string;
  line: number;
  classification: string;
  engine: string | null;
  detail: string;
  created_at: string;
}
export interface ExecutionMappingTable {
  id: string;
  project_id: string;
  snapshot_id: string;
  interaction_id: string;
  user_interaction: string;
  frontend_handler: string | null;
  http_request: string | null;
  server_route: string | null;
  service_call: string | null;
  effect_site: string | null;
  effect_kind: string | null;
  provenance: string;
  source_file: string | null;
  source_line: number | null;
  revision_digest: string;
  state: string;
  confirmed_by: string | null;
  confirmed_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}
export interface RunnerRegistrationTable {
  id: string;
  project_id: string;
  credential_hash: string;
  capabilities: string;
  status: string;
  expires_at: string;
  created_by: string;
  created_at: string;
  last_seen_at: string | null;
}
export interface ExecutionJobTable {
  id: string;
  project_id: string;
  runner_id: string | null;
  kind: string;
  manifest: string;
  manifest_digest: string;
  status: string;
  requested_by: string;
  requested_at: string;
  leased_at: string | null;
  heartbeat_at: string | null;
  completed_at: string | null;
  result_digest: string | null;
  result: string | null;
  failure: string | null;
}
export interface CancellationReconciliationTable {
  id: string; project_id:string; investigation_id:string; job_id:string;
  runner_id:string; collector_id:string; scope_json:string; scope_digest:string;
  status:'approved'|'observed'|'unavailable'; approved_by:string; approved_at:string;
  receipt_json:string|null; receipt_digest:string|null; observed_at:string|null;
}
export interface EvidenceRecordTable {
  id: string;
  job_id: string;
  effect_id: string | null;
  collector: string;
  collector_version: string;
  scope: string;
  authority: string;
  completeness: string;
  source_identity: string | null;
  run_id: string | null;
  recorded_at: string;
  payload_digest: string;
  payload: string;
  withdrawn_at: string | null;
  withdrawn_by: string | null;
  withdrawal_reason: string | null;
}
export interface ObligationTable {
  id: string;
  project_id: string;
  snapshot_id: string;
  kind: string;
  predicate: string;
  title: string;
  description: string;
  entity: string | null;
  operation: string | null;
  effect_id: string | null;
  required_evidence: string;
  limitations: string;
  review_state: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  revision_digest: string;
  candidate_id: string | null;
  /** Project-scoped reviewed logical effect identity, bound to operation +
   *  effect kind + resource scope + normalized predicate semantics + version.
   *  Distinct from effect_id (snapshot identity, provenance only). Null for
   *  pre-012 obligations; computed lazily at comparison time when absent. */
  logical_effect_id: string | null;
  created_at: string;
  updated_at: string;
}
export interface InvestigationExtTable {
  id: string;
  project_id: string;
  obligation_id: string;
  status: string;
  budget_cents: number;
  spent_steps: number;
  plan: string | null;
  checkpoint: string | null;
  conclusion: string | null;
  verdict: string | null;
  requested_by: string;
  created_at: string;
  updated_at: string;
}
export interface RepairVerificationTable {
  project_id: string;
  baseline_run_id: string;
  candidate_snapshot_id: string;
  candidate_run_id: string;
  baseline_revision: string;
  candidate_revision: string;
  policy_digest: string;
  context_digest: string;
  preflight_binding: string;
  scenario: string;
  baseline_anchor: string;
  result: string | null;
}
export interface InvestigationStepTable {
  id: string;
  investigation_id: string;
  seq: number;        // budget counter (spent step); may repeat across step kinds
  ordinal: number | null; // per-investigation append ordinal, unique and monotonic; null for pre-011 rows
  kind: string;
  detail: string;
  job_id: string | null;
  evidence_ids: string | null;
  state: string;
  created_at: string;
}
export interface FindingTable {
  id: string;
  investigation_id: string;
  superseded_at: string | null;
  superseded_reason: string | null;
  project_id: string;
  title: string;
  severity: string;
  verdict: string;
  obligation_id: string;
  expected_behavior: string;
  observed_behavior: string;
  evidence_refs: string;
  revision_digest: string;
  limitations: string;
  remediation: string;
  remediation_verified: number;
  created_at: string;
}
export interface ExecutionBindingTable {
  id: string;
  project_id: string;
  revision_digest: string;
  repository_ref: string | null;
  runner_selection: string;
  startup_manifest: string;
  readiness_check: string;
  authorized_endpoints: string;
  collector_config: string;
  approved_manifest_digest?: string | null;
  cleanup_procedure: string;
  runtime_budget_ms: number;
  consent: number;
  approved_by: string | null;
  approved_at: string | null;
  status: string;
  created_at: string;
  updated_at: string;
}
export interface GuidanceEntryTable {
  id: string;
  project_id: string;
  snapshot_id: string;
  wording: string;
  source_file: string;
  source_line: number;
  interaction: string;
  trigger_phrase: string;
  classification: string;
  revision_digest: string;
  created_at: string;
}
export interface MigrationTable {
  id: string;
  applied_at: string;
}

/** Separately versioned, project-scoped reviewed logical effect identity.
 *  Bound to operation + effect kind + resource scope + normalized predicate
 *  semantics + version. Snapshot identity (effect_id) is retained as provenance
 *  only and is never part of the pairing key. Old versions are preserved
 *  (append-only via supersedes_version_id); rows are never updated in place. */
export interface ReviewedEffectIdentityTable {
  id: string;
  project_id: string;
  snapshot_id: string | null;
  version: number;
  logical_effect_id: string;
  operation: string;
  effect_kind: string;
  resource_scope: string;
  predicate_canonical: string;
  predicate_hash: string;
  review_state: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  supersedes_version_id: string | null;
  source_candidate_id: string | null;
  effect_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface AtcWorkspaceDatabase {
  user: UserTable;
  session: SessionTable;
  account: AccountTable;
  verification: VerificationTable;
  workspaces: WorkspaceTable;
  workspace_members: WorkspaceMemberTable;
  projects: ProjectTable;
  reviewed_contracts: ReviewedContractTable;
  investigations: InvestigationTable;
  evidence_references: EvidenceReferenceTable;
  audit_events: AuditEventTable;
  atc_migrations: MigrationTable;
  source_snapshots: SourceSnapshotTable;
  discovered_candidates: DiscoveredCandidateTable;
  execution_mappings: ExecutionMappingTable;
  runner_registrations: RunnerRegistrationTable;
  execution_jobs: ExecutionJobTable;
  evidence_records: EvidenceRecordTable;
  cancellation_reconciliations: CancellationReconciliationTable;
  obligations: ObligationTable;
  reviewed_effect_identities: ReviewedEffectIdentityTable;
  guidance_entries: GuidanceEntryTable;
  execution_bindings: ExecutionBindingTable;
  investigations_ext: InvestigationExtTable;
  investigation_steps: InvestigationStepTable;
  repair_verifications: RepairVerificationTable;
  findings: FindingTable;
}

export type WorkspaceDb = Kysely<AtcWorkspaceDatabase>;

export interface DatabaseConfig {
  databaseUrl?: string | undefined;
  sqliteFile?: string | undefined;
}

const SOURCE_INTELLIGENCE_DDL = [
  `create table if not exists source_snapshots (id text not null primary key, project_id text not null references projects (id) on delete cascade, digest text not null, file_count integer not null, byte_count integer not null, origin text not null check (origin in ('upload','repository')), repository_ref text, created_by text not null, created_at text not null)`,
  `create table if not exists discovered_candidates (id text not null primary key, snapshot_id text not null references source_snapshots (id) on delete cascade, kind text not null check (kind in ('route','client_call','durable_effect','ui_handler','queue_operation','external_call')), method text, path text, file text, line integer, classification text not null check (classification in ('static','inferred')), engine text, detail text not null, created_at text not null)`,
  `create index if not exists source_snapshots_project_idx on source_snapshots (project_id)`,
  `create index if not exists discovered_candidates_snapshot_idx on discovered_candidates (snapshot_id)`,
  `alter table projects add column onboarding_step text not null default 'source'`
];

const EXECUTION_DDL = [
  `create table if not exists execution_mappings (id text not null primary key, project_id text not null references projects (id) on delete cascade, snapshot_id text not null references source_snapshots (id) on delete cascade, interaction_id text not null, user_interaction text not null, frontend_handler text, http_request text, server_route text, service_call text, effect_site text, effect_kind text, provenance text not null check (provenance in ('static','inferred','observed','verified','unknown')), source_file text, source_line integer, revision_digest text not null, state text not null check (state in ('draft','confirmed','rejected','stale')) default 'draft', confirmed_by text, confirmed_at text, created_by text not null, created_at text not null, updated_at text not null)`,
  `create index if not exists execution_mappings_project_idx on execution_mappings (project_id)`,
  `create table if not exists runner_registrations (id text not null primary key, project_id text not null references projects (id) on delete cascade, credential_hash text not null unique, capabilities text not null, status text not null check (status in ('active','revoked','expired')) default 'active', expires_at text not null, created_by text not null, created_at text not null, last_seen_at text)`,
  `create index if not exists runner_registrations_project_idx on runner_registrations (project_id)`,
  `create table if not exists execution_jobs (id text not null primary key, project_id text not null references projects (id) on delete cascade, runner_id text references runner_registrations (id) on delete set null, kind text not null check (kind in ('comparison','scenario','collect_only')), manifest text not null, manifest_digest text not null, status text not null check (status in ('queued','leased','running','complete','failed','cancelled')) default 'queued', requested_by text not null, requested_at text not null, leased_at text, heartbeat_at text, completed_at text, result_digest text, result text, failure text)`,
  `create index if not exists execution_jobs_project_idx on execution_jobs (project_id)`,
  `create table if not exists evidence_records (id text not null primary key, job_id text not null references execution_jobs (id) on delete cascade, collector text not null, collector_version text not null, scope text not null, authority text not null check (authority in ('primary-record','telemetry','response','derived')), completeness text not null check (completeness in ('full','partial','unknown')) default 'partial', source_identity text, run_id text, recorded_at text not null, payload_digest text not null, payload text not null, withdrawn_at text, withdrawn_by text, withdrawal_reason text)`,
  `create index if not exists evidence_records_job_idx on evidence_records (job_id)`
];

const CAMPAIGN_DDL = [
  `alter table evidence_records add column effect_id text`,
  `alter table obligations add column effect_id text`,
  `alter table findings add column superseded_at text`,
  `alter table findings add column superseded_reason text`,
  `create table if not exists execution_bindings (id text not null primary key, project_id text not null references projects (id) on delete cascade, revision_digest text not null, repository_ref text, runner_selection text not null, startup_manifest text not null, readiness_check text not null, authorized_endpoints text not null, collector_config text not null, cleanup_procedure text not null, runtime_budget_ms integer not null default 300000, consent integer not null default 0, approved_by text, approved_at text, status text not null check (status in ('draft','approved','superseded')) default 'draft', created_at text not null, updated_at text not null)`
];

const GUIDANCE_DDL = [
  `create table if not exists guidance_entries (id text not null primary key, project_id text not null references projects (id) on delete cascade, snapshot_id text not null references source_snapshots (id) on delete cascade, wording text not null, source_file text not null, source_line integer not null, interaction text not null, trigger_phrase text not null, classification text not null, revision_digest text not null, created_at text not null)`,
  `create index if not exists guidance_entries_project_idx on guidance_entries (project_id)`
];

const INVESTIGATION_DDL = [
  `create table if not exists obligations (id text not null primary key, project_id text not null references projects (id) on delete cascade, snapshot_id text not null references source_snapshots (id) on delete cascade, kind text not null check (kind in ('at_most_once','exactly_once','idempotent_retry','duplicate_resource','duplicate_job','durable_state','unsafe_retry_guidance')), predicate text not null, title text not null, description text not null, entity text, operation text, required_evidence text not null, limitations text not null, review_state text not null check (review_state in ('discovered','draft','in_review','approved','superseded')) default 'discovered', reviewed_by text, reviewed_at text, revision_digest text not null, candidate_id text, created_at text not null, updated_at text not null)`,
  `create index if not exists obligations_project_idx on obligations (project_id)`,
  `create table if not exists investigations_ext (id text not null primary key, project_id text not null references projects (id) on delete cascade, obligation_id text not null references obligations (id) on delete cascade, status text not null check (status in ('planning','running','awaiting_runner','complete','cancelled','failed')) default 'planning', budget_cents integer not null default 0, spent_steps integer not null default 0, plan text, checkpoint text, conclusion text, verdict text check (verdict in ('supported','contradicted','unresolved','not_applicable')), requested_by text not null, created_at text not null, updated_at text not null)`,
  `create index if not exists investigations_ext_project_idx on investigations_ext (project_id)`,
  `create table if not exists investigation_steps (id text not null primary key, investigation_id text not null references investigations_ext (id) on delete cascade, seq integer not null, kind text not null check (kind in ('plan','experiment','evaluation','revision','stop')), detail text not null, job_id text, evidence_ids text, state text not null check (state in ('done','pending','failed')) default 'done', created_at text not null)`,
  `create index if not exists investigation_steps_investigation_idx on investigation_steps (investigation_id)`,
  `create table if not exists findings (id text not null primary key, investigation_id text not null references investigations_ext (id) on delete cascade, project_id text not null references projects (id) on delete cascade, title text not null, severity text not null check (severity in ('critical','major','minor','informational')), verdict text not null, obligation_id text not null, expected_behavior text not null, observed_behavior text not null, evidence_refs text not null, revision_digest text not null, limitations text not null, remediation text not null, remediation_verified integer not null default 0, created_at text not null)`,
  `create index if not exists findings_project_idx on findings (project_id)`
];

const WORKSPACE_CORE_DDL = [
  `create table if not exists workspaces (id text not null primary key, name text not null, kind text not null check (kind in ('personal','shared')), owner_user_id text not null references "user" (id) on delete cascade, created_at text not null)`,
  `create table if not exists workspace_members (workspace_id text not null references workspaces (id) on delete cascade, user_id text not null references "user" (id) on delete cascade, role text not null check (role in ('owner','editor','reviewer','viewer')), created_at text not null, primary key (workspace_id, user_id))`,
  `create table if not exists projects (id text not null primary key, workspace_id text not null references workspaces (id) on delete cascade, name text not null, created_at text not null)`,
  `create table if not exists reviewed_contracts (id text not null primary key, project_id text not null references projects (id) on delete cascade, title text not null, promise_text text not null, payload text not null, digest text not null, version integer not null default 1, state text not null check (state in ('discovered','draft','in_review','approved','verified','contradicted','unresolved','superseded')) default 'draft', reviewed_by text, reviewed_at text, created_at text not null, updated_at text not null)`,
  `create table if not exists investigations (id text not null primary key, project_id text not null references projects (id) on delete cascade, objective text not null, status text not null check (status in ('planned','running','complete','cancelled','failed')) default 'planned', result text, created_by text not null, created_at text not null, updated_at text not null)`,
  `create table if not exists evidence_references (id text not null primary key, investigation_id text references investigations (id) on delete cascade, contract_id text references reviewed_contracts (id) on delete cascade, kind text not null, uri text not null, digest text not null, created_by text not null, created_at text not null)`,
  `create table if not exists audit_events (id text not null primary key, workspace_id text not null references workspaces (id) on delete cascade, actor_user_id text, action text not null, target text not null, detail text, created_at text not null)`,
  `create table if not exists atc_migrations (id text not null primary key, applied_at text not null)`,
  `create index if not exists workspace_members_user_idx on workspace_members (user_id)`,
  `create index if not exists projects_workspace_idx on projects (workspace_id)`,
  `create index if not exists reviewed_contracts_project_idx on reviewed_contracts (project_id)`,
  `create index if not exists investigations_project_idx on investigations (project_id)`,
  `create index if not exists evidence_references_investigation_idx on evidence_references (investigation_id)`,
  `create index if not exists audit_events_workspace_idx on audit_events (workspace_id, created_at)`
];

const BETTER_AUTH_DDL_SQLITE = [
  `create table if not exists "user" ("id" text not null primary key, "name" text not null, "email" text not null unique, "emailVerified" integer not null, "image" text, "createdAt" date not null, "updatedAt" date not null, "deletedAt" text)`,
  `create table if not exists "session" ("id" text not null primary key, "expiresAt" date not null, "token" text not null unique, "createdAt" date not null, "updatedAt" date not null, "ipAddress" text, "userAgent" text, "userId" text not null references "user" (id) on delete cascade)`,
  `create table if not exists "account" ("id" text not null primary key, "accountId" text not null, "providerId" text not null, "userId" text not null references "user" (id) on delete cascade, "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" date, "refreshTokenExpiresAt" date, "scope" text, "password" text, "createdAt" date not null, "updatedAt" date not null)`,
  `create table if not exists "verification" ("id" text not null primary key, "identifier" text not null, "value" text not null, "expiresAt" date not null, "createdAt" date not null, "updatedAt" date not null)`,
  `create index if not exists "session_userId_idx" on "session" ("userId")`,
  `create index if not exists "account_userId_idx" on "account" ("userId")`,
  `create index if not exists "verification_identifier_idx" on "verification" ("identifier")`
];

export function workspaceDdlStatements(_engine: 'sqlite' | 'postgres'): string[] {
  return WORKSPACE_CORE_DDL.concat(SOURCE_INTELLIGENCE_DDL);
}

export function betterAuthDdlStatements(engine: 'sqlite' | 'postgres'): string[] {
  if (engine === 'postgres') {
    // In PostgreSQL deployments the better-auth core tables are created and
    // versioned by the library's own migration runner (scripts/db-migrate.mjs)
    // so column types match the adapter's expectations exactly.
    return [];
  }
  return BETTER_AUTH_DDL_SQLITE;
}

export function isPostgresUrl(url: string): boolean {
  return /^postgres(ql)?:\/\//i.test(url.trim());
}

export interface DatabaseTargetIdentity {
  protocol: 'postgres:' | 'postgresql:';
  host: string;
  port: string;
  database: string;
}

/** Parses a PostgreSQL URL into a sanitized target identity without userinfo,
 *  passwords, query parameters, or fragments. Returns null when invalid. */
export function parseDatabaseTarget(databaseUrl: string): DatabaseTargetIdentity | null {
  try {
    const trimmed = databaseUrl.trim();
    if (!isPostgresUrl(trimmed)) return null;
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    if (protocol !== 'postgres:' && protocol !== 'postgresql:') return null;
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    if (!host) return null;
    const rawDb = parsed.pathname.replace(/^\/+/, '');
    if (!rawDb) return null;
    return {
      protocol: protocol as 'postgres:' | 'postgresql:',
      host,
      port: parsed.port || '5432',
      database: decodeURIComponent(rawDb)
    };
  } catch {
    return null;
  }
}

export function formatDatabaseTarget(databaseUrl: string): string {
  const target = parseDatabaseTarget(databaseUrl);
  if (!target) return '(invalid-postgres-target)';
  return `${target.host}:${target.port}/${target.database}`;
}

export function isLoopbackPostgresHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/\.$/, '');
  return (
    normalized === 'localhost' ||
    normalized === '[::1]' ||
    normalized === '::1' ||
    normalized === '0.0.0.0' ||
    /^127(?:\.\d{1,3}){3}$/.test(normalized)
  );
}

export function createWorkspaceDb(config: DatabaseConfig): { db: WorkspaceDb; engine: 'sqlite' | 'postgres' } {
  const trimmedUrl = config.databaseUrl?.trim();
  if (trimmedUrl && isPostgresUrl(trimmedUrl)) {
    if (/DO_NOT_CONNECT/i.test(trimmedUrl)) {
      throw new Error('Refusing to connect: placeholder database URL.');
    }
    if (!parseDatabaseTarget(trimmedUrl)) {
      throw new Error('Refusing to connect: invalid PostgreSQL database URL.');
    }
    return { db: createPostgresDb(trimmedUrl), engine: 'postgres' };
  }
  if (trimmedUrl && !config.sqliteFile && !/^sqlite-memory:\/\//i.test(trimmedUrl)) {
    throw new Error('Unsupported database URL protocol; expected postgres:// or postgresql://.');
  }
  const database = new DatabaseSync(config.sqliteFile ?? ':memory:');
  const dialect = createSqliteDialect(database);
  return { db: new Kysely<AtcWorkspaceDatabase>({ dialect }), engine: 'sqlite' };
}

export function postgresTransport(databaseUrl: string): 'tcp-loopback' | 'neon-websocket' {
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl.trim());
  } catch {
    throw new Error('Invalid PostgreSQL database URL.');
  }
  if (isLoopbackPostgresHost(parsed.hostname)) {
    // Avoid connection-string query parameters overriding the reviewed local endpoint.
    if (parsed.search || parsed.hash || !parsed.port) throw new Error('Local PostgreSQL requires an explicit port and no query or fragment.');
    return 'tcp-loopback';
  }
  return 'neon-websocket';
}

function createPostgresDb(databaseUrl: string): WorkspaceDb {
  // The Neon serverless Pool speaks the pg wire protocol, which Kysely's
  // PostgresDialect consumes directly. The pool typing differs between the
  // Neon driver and Kysely's pg view, so the assignment is explicit.
  type PostgresDialectConfig = ConstructorParameters<typeof PostgresDialect>[0];
  const transport = postgresTransport(databaseUrl);
  const pool = (transport === 'tcp-loopback' ? new TcpPool({ connectionString: databaseUrl, ssl: false, connectionTimeoutMillis: 5000, max: 5 }) : new Pool({ connectionString: databaseUrl })) as unknown as PostgresDialectConfig['pool'];
  return new Kysely<AtcWorkspaceDatabase>({ dialect: new PostgresDialect({ pool }) });
}

function createSqliteDialect(database: DatabaseSync): Dialect {
  return new NodeSqliteDialect({ database }) as unknown as Dialect;
}

export interface MigrationResult {
  engine: 'sqlite' | 'postgres';
  applied: string[];
}

export async function migrateWorkspaceDb(db: WorkspaceDb, engine: 'sqlite' | 'postgres'): Promise<MigrationResult> {
  return db.transaction().execute(async trx => {
  // Serialize migration applications across independent PostgreSQL pools. The
  // lock and DDL share one transaction, so partial migrations cannot be recorded.
  if(engine==='postgres') await sql.raw('select pg_advisory_xact_lock(1635017524,54)').execute(trx);
  await trx.schema.createTable('atc_migrations')
    .addColumn('id', 'text', column => column.primaryKey())
    .addColumn('applied_at', 'text', column => column.notNull())
    .ifNotExists()
    .execute();
  const appliedRows = await trx.selectFrom('atc_migrations').select('id').execute();
  const applied = new Set(appliedRows.map(row => row.id));
  const result: MigrationResult = { engine, applied: [] };
  const run = async (id: string, statements: string[]) => {
    if (applied.has(id)) return;
    for (const statement of statements) {
      await sql.raw(statement).execute(trx);
    }
    await trx.insertInto('atc_migrations').values({ id, applied_at: new Date().toISOString() }).execute();
    result.applied.push(id);
  };
  await run('001-better-auth-core-sqlite', betterAuthDdlStatements(engine));
  await run('002-workspace-entities', WORKSPACE_CORE_DDL);
  await run('003-source-intelligence', SOURCE_INTELLIGENCE_DDL);
  await run('004-execution-layer', EXECUTION_DDL);
  await run('005-investigation-layer', INVESTIGATION_DDL);
  await run('006-campaign-integrity', CAMPAIGN_DDL);
  await run('007-guidance-registry', GUIDANCE_DDL);
  await run('008-exact-manifest-approval', ['alter table execution_bindings add column approved_manifest_digest text']);
  await run('009-onboarding-proposal', ['alter table source_snapshots add column proposal_json text']);
  await run('010-cancellation-reconciliation', [
    `create table if not exists cancellation_reconciliations (id text not null primary key, project_id text not null references projects(id) on delete cascade, investigation_id text not null references investigations_ext(id) on delete cascade, job_id text not null references execution_jobs(id) on delete cascade, runner_id text not null references runner_registrations(id) on delete cascade, collector_id text not null, scope_json text not null, scope_digest text not null, status text not null check(status in ('approved','observed','unavailable')), approved_by text not null, approved_at text not null, receipt_json text, receipt_digest text, observed_at text)`,
    `create index if not exists cancellation_reconciliation_case_idx on cancellation_reconciliations(project_id,investigation_id)`
  ]);
  // F11: per-investigation append ordinal, unique and monotonic, separate from
  // the seq budget counter and the immutable step id. Existing rows get NULL;
  // new steps are ordinalized at append time.
  await run('011-investigation-step-ordinal', [
    `alter table investigation_steps add column ordinal integer`
  ]);
  // F01/F02: separately versioned, project-scoped reviewed logical effect
  // identity. Additive only: effect_id and candidate_id are never altered or
  // removed; they remain provenance. logical_effect_id is nullable so pre-012
  // obligations keep working and are computed lazily at comparison time.
  await run('012-reviewed-effect-identities', [
    `create table if not exists reviewed_effect_identities (
      id text not null primary key,
      project_id text not null references projects (id) on delete cascade,
      snapshot_id text references source_snapshots (id) on delete set null,
      version integer not null default 1,
      logical_effect_id text not null,
      operation text not null,
      effect_kind text not null,
      resource_scope text not null,
      predicate_canonical text not null,
      predicate_hash text not null,
      review_state text not null check (review_state in ('discovered','reviewed','approved','superseded')) default 'reviewed',
      reviewed_by text,
      reviewed_at text,
      supersedes_version_id text references reviewed_effect_identities (id),
      source_candidate_id text,
      effect_id text,
      created_at text not null,
      updated_at text not null
    )`,
    `create index if not exists reviewed_effect_identities_project_idx on reviewed_effect_identities (project_id)`,
    `create unique index if not exists reviewed_effect_identities_project_version_idx on reviewed_effect_identities (project_id, logical_effect_id, version)`,
    `create index if not exists reviewed_effect_identities_snapshot_idx on reviewed_effect_identities (snapshot_id)`,
    `alter table obligations add column logical_effect_id text`
  ]);
  await run('013-repair-verification', [
    `CREATE TABLE IF NOT EXISTS repair_verifications (
      project_id text not null references projects(id) on delete cascade,
      baseline_run_id text not null references investigations_ext(id) on delete cascade,
      candidate_snapshot_id text not null references source_snapshots(id) on delete cascade,
      candidate_run_id text not null unique references investigations_ext(id) on delete cascade,
      baseline_revision text not null,
      candidate_revision text not null,
      policy_digest text not null,
      context_digest text not null,
      preflight_binding text not null,
      scenario text not null,
      baseline_anchor text not null,
      result text,
      primary key(project_id,baseline_run_id,candidate_snapshot_id)
    )`
  ]);
  return result;
  });
}
