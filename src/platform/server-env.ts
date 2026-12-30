import { createAuthSetup, type AuthSetup } from './auth.ts';
import { isPostgresUrl, parseDatabaseTarget } from './db.ts';

let cached: AuthSetup | undefined;

export interface ServerAuthEnvironment {
  DATABASE_URL?: string;
  DATABASE_URL_UNPOOLED?: string;
  POSTGRES_URL?: string;
  POSTGRES_URL_NON_POOLING?: string;
  PGHOST?: string;
  PGPORT?: string;
  PGUSER?: string;
  PGPASSWORD?: string;
  PGDATABASE?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  BETTER_AUTH_SECRET?: string;
  PUBLIC_ORIGIN?: string;
  BETTER_AUTH_URL?: string;
  VERCEL?: string;
  VERCEL_ENV?: string;
  [key: string]: string | undefined;
}

export type DatabaseUrlSource = 'DATABASE_URL' | 'POSTGRES_URL' | 'none';
export type MigrationDatabaseUrlSource =
  | 'DATABASE_URL_UNPOOLED'
  | 'POSTGRES_URL_NON_POOLING'
  | 'DATABASE_URL'
  | 'POSTGRES_URL'
  | 'none';

export interface DatabaseEnvInspection {
  selected: { url: string | undefined; source: DatabaseUrlSource };
  migration: { url: string | undefined; source: MigrationDatabaseUrlSource };
  targetIdentity: { protocol: 'postgres:' | 'postgresql:'; host: string; port: string; database: string } | null;
  presentVariables: string[];
  ambientPgVariables: string[];
  neonVariables: string[];
  conflicts: string[];
}

function normalizeHostForComparison(host: string): string {
  // Neon pooled endpoints add `-pooler.` for the same database branch.
  return host.toLowerCase().replace(/\.$/, '').replace(/-pooler\./, '.');
}

function sameDatabaseEndpoint(aUrl: string, bUrl: string): boolean | null {
  const a = parseDatabaseTarget(aUrl);
  const b = parseDatabaseTarget(bUrl);
  if (!a || !b) return null;
  return (
    normalizeHostForComparison(a.host) === normalizeHostForComparison(b.host) &&
    a.port === b.port &&
    a.database === b.database
  );
}

/** Build 32 · documented database URL precedence: an explicit DATABASE_URL
 *  wins; Vercel's Neon integration supplies POSTGRES_URL and is accepted as
 *  the fallback. The resolved source is returned so deployments can verify
 *  which variable actually took effect. */
export function resolveDatabaseUrl(serverEnv: { DATABASE_URL?: string; POSTGRES_URL?: string }): { url: string | undefined; source: DatabaseUrlSource } {
  const explicit = serverEnv.DATABASE_URL?.trim();
  if (explicit) return { url: explicit, source: 'DATABASE_URL' };
  const fallback = serverEnv.POSTGRES_URL?.trim();
  if (fallback) return { url: fallback, source: 'POSTGRES_URL' };
  return { url: undefined, source: 'none' };
}

/** Build 65 · inspects database-related environment variables WITHOUT ever
 *  exposing any credential or URL value. Detects conflicting URL targets,
 *  malformed URLs, and ambient PG* / NEON_* variables. */
export function inspectDatabaseEnv(serverEnv: ServerAuthEnvironment): DatabaseEnvInspection {
  const urlKeys = ['DATABASE_URL', 'DATABASE_URL_UNPOOLED', 'POSTGRES_URL', 'POSTGRES_URL_NON_POOLING'] as const;
  const pgKeys = ['PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE'] as const;
  const presentVariables = urlKeys.filter(k => Boolean(serverEnv[k]?.trim()));
  const ambientPgVariables = pgKeys.filter(k => Boolean(serverEnv[k]?.trim()));
  const neonVariables = Object.keys(serverEnv).filter(k => k.startsWith('NEON_') && Boolean(serverEnv[k]?.trim())).sort();

  const selected = resolveDatabaseUrl(serverEnv);
  const unpooled = serverEnv.DATABASE_URL_UNPOOLED?.trim();
  const nonPooling = serverEnv.POSTGRES_URL_NON_POOLING?.trim();
  const migration: { url: string | undefined; source: MigrationDatabaseUrlSource } = unpooled
    ? { url: unpooled, source: 'DATABASE_URL_UNPOOLED' }
    : nonPooling
      ? { url: nonPooling, source: 'POSTGRES_URL_NON_POOLING' }
      : { url: selected.url, source: selected.source };

  const conflicts: string[] = [];
  for (const key of presentVariables) {
    const val = serverEnv[key]!.trim();
    if (isPostgresUrl(val) && !parseDatabaseTarget(val)) {
      conflicts.push(`${key} is not a valid PostgreSQL URL`);
    } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(val) && !isPostgresUrl(val) && !/^sqlite-memory:\/\//i.test(val)) {
      conflicts.push(`${key} uses an unsupported database URL protocol`);
    }
  }
  const pgUrlEntries = presentVariables
    .map(key => ({ key, value: serverEnv[key]!.trim() }))
    .filter(entry => parseDatabaseTarget(entry.value) !== null);
  for (let i = 1; i < pgUrlEntries.length; i += 1) {
    const base = pgUrlEntries[0];
    const other = pgUrlEntries[i];
    if (sameDatabaseEndpoint(base.value, other.value) === false) {
      conflicts.push(`${base.key} and ${other.key} target different PostgreSQL endpoints or databases`);
    }
  }

  return {
    selected,
    migration,
    targetIdentity: selected.url ? parseDatabaseTarget(selected.url) : null,
    presentVariables: [...presentVariables],
    ambientPgVariables: [...ambientPgVariables],
    neonVariables,
    conflicts
  };
}

function normalizedOriginKey(value: string): string {
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin.toLowerCase();
    }
  } catch { /* fall back to raw trimmed comparison below */ }
  return value;
}

export function resolvePublicOrigin(serverEnv: { PUBLIC_ORIGIN?: string; BETTER_AUTH_URL?: string }): {
  origin: string | undefined;
  source: 'PUBLIC_ORIGIN' | 'BETTER_AUTH_URL' | 'none';
  conflict: boolean;
} {
  const pub = serverEnv.PUBLIC_ORIGIN?.trim();
  const ba = serverEnv.BETTER_AUTH_URL?.trim();
  const conflict = Boolean(pub && ba && normalizedOriginKey(pub) !== normalizedOriginKey(ba));
  if (pub) return { origin: pub, source: 'PUBLIC_ORIGIN', conflict };
  if (ba) return { origin: ba, source: 'BETTER_AUTH_URL', conflict: false };
  return { origin: undefined, source: 'none', conflict: false };
}

export function authEnvironmentFrom(serverEnv: ServerAuthEnvironment) {
  const isHosted = ['production', 'preview'].includes(serverEnv.VERCEL_ENV ?? '')
    || (serverEnv.VERCEL === '1' && serverEnv.VERCEL_ENV !== 'development');
  const dbInspection = inspectDatabaseEnv(serverEnv);
  const originInfo = resolvePublicOrigin(serverEnv);
  const configErrors: string[] = [];
  if (isHosted) {
    if (dbInspection.conflicts.length > 0) configErrors.push(dbInspection.conflicts.join('; '));
    if (originInfo.conflict) configErrors.push('PUBLIC_ORIGIN and BETTER_AUTH_URL conflict');
  }
  return {
    databaseUrl: dbInspection.selected.url,
    googleClientId: serverEnv.GOOGLE_CLIENT_ID,
    googleClientSecret: serverEnv.GOOGLE_CLIENT_SECRET,
    authSecret: serverEnv.BETTER_AUTH_SECRET,
    publicOrigin: originInfo.origin,
    secureCookies: isHosted ? true : undefined,
    ...(configErrors.length > 0 ? { configurationError: configErrors.join('; ') } : {})
  };
}

// Warm serverless invocations reuse the module-scoped instance so connection
// pools and derived state are not rebuilt per request.
export function getServerAuthSetup(env: ServerAuthEnvironment = process.env as NodeJS.ProcessEnv & ServerAuthEnvironment): AuthSetup {
  cached ??= createAuthSetup({ environment: authEnvironmentFrom(env) });
  return cached;
}

export function resetServerAuthSetupForTests(): void {
  cached = undefined;
}
