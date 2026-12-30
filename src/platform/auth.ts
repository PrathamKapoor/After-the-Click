import { betterAuth, type Auth, type BetterAuthOptions } from 'better-auth';
import { createWorkspaceDb, migrateWorkspaceDb, isLoopbackPostgresHost, parseDatabaseTarget, type WorkspaceDb, type DatabaseConfig } from './db.ts';
import { provisionPersonalWorkspace } from './provision.ts';

export interface AuthEnvironment {
  databaseUrl?: string | undefined;
  googleClientId?: string | undefined;
  googleClientSecret?: string | undefined;
  authSecret?: string | undefined;
  publicOrigin?: string | undefined;
  allowTestPasswordAuth?: boolean | undefined;
  secureCookies?: boolean | undefined;
  rateLimitEnabled?: boolean | undefined;
  configurationError?: string | undefined;
}

export interface AuthUnavailable {
  available: false;
  reason: string;
}

export interface AuthAvailable {
  available: true;
  auth: Auth<any>;
  db: WorkspaceDb;
  engine: 'sqlite' | 'postgres';
}

export type AuthSetup = AuthAvailable | AuthUnavailable;

const REQUIRED_VARIABLES: [keyof AuthEnvironment, string][] = [
  ['googleClientId', 'GOOGLE_CLIENT_ID'],
  ['googleClientSecret', 'GOOGLE_CLIENT_SECRET'],
  ['authSecret', 'BETTER_AUTH_SECRET'],
  ['databaseUrl', 'DATABASE_URL']
];

export function describeMissingAuthEnvironment(environment: AuthEnvironment): string[] {
  return REQUIRED_VARIABLES
    .filter(([key, name]) => !environment[key] || String(environment[key]).trim() === '')
    .map(([, name]) => name);
}

export function isPlaceholderValue(value: string | undefined): boolean {
  return typeof value === 'string' && /(^|[_:\-\/@\s])(placeholder|changeme|change[-_]me|replace[-_]me|your[_-])|(^|[_\s])example|DO_NOT_CONNECT/i.test(value);
}

export interface CreateAuthOptions {
  environment: AuthEnvironment;
  databaseConfig?: DatabaseConfig | undefined;
}

export interface BuildAuthOptionsInput {
  db: WorkspaceDb;
  engine: 'sqlite' | 'postgres';
  googleClientId: string;
  googleClientSecret: string;
  publicOrigin?: string | undefined;
  allowTestPasswordAuth?: boolean | undefined;
  secureCookies?: boolean | undefined;
  rateLimitEnabled?: boolean | undefined;
  configurationError?: string | undefined;
}

export function buildAuthOptions(input: BuildAuthOptionsInput): BetterAuthOptions {
  const trustedOrigins = [input.publicOrigin, ...(input.secureCookies === true ? [] : ['http://localhost:4174', 'http://localhost:4275', 'http://127.0.0.1:4174', 'http://127.0.0.1:4275'])]
    .filter((origin): origin is string => typeof origin === 'string' && origin.length > 0);
  return {
    database: input.engine === 'postgres'
      ? { db: input.db, type: 'postgres' as const }
      : { db: input.db as never, type: 'sqlite' as const },
    basePath: '/api/auth',
    ...(input.publicOrigin ? { baseURL: input.publicOrigin } : {}),
    trustedOrigins,
    emailAndPassword: { enabled: input.allowTestPasswordAuth === true },
    socialProviders: {
      google: {
        clientId: input.googleClientId,
        clientSecret: input.googleClientSecret
        // The provider's default scopes are openid, email and profile.
        // No Gmail, Drive or other Google data scopes are requested.
      }
    },
    user: {
      additionalFields: {
        deletedAt: { type: 'string', required: false, input: false, returned: false }
      }
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      storeSessionInDatabase: true
    },
    advanced: {
      cookiePrefix: 'atc',
      ...(input.secureCookies === undefined ? {} : { useSecureCookies: input.secureCookies })
    },
    rateLimit: {
      enabled: input.rateLimitEnabled ?? true,
      window: 60,
      max: 60
    },
    databaseHooks: {
      user: {
        create: {
          after: async (user, context) => {
            await provisionPersonalWorkspace(input.db, String(user.id), String(user.name ?? user.email ?? 'Personal workspace'));
            void context;
          }
        }
      }
    }
  };
}

export function createAuthSetup(options: CreateAuthOptions): AuthSetup {
  if (options.environment.configurationError) {
    return { available: false, reason: 'auth-not-configured: ' + options.environment.configurationError };
  }
  const missing = describeMissingAuthEnvironment(options.environment);
  if (missing.length > 0) {
    return { available: false, reason: 'auth-not-configured: missing ' + missing.join(', ') };
  }
  const { databaseUrl, googleClientId, googleClientSecret, authSecret, publicOrigin } = options.environment;
  if (isPlaceholderValue(googleClientId) || isPlaceholderValue(googleClientSecret)) {
    return { available: false, reason: 'auth-not-configured: placeholder Google OAuth credentials' };
  }
  if (isPlaceholderValue(databaseUrl)) {
    return { available: false, reason: 'auth-not-configured: placeholder database URL' };
  }
  if (isPlaceholderValue(authSecret)) {
    return { available: false, reason: 'auth-not-configured: placeholder BETTER_AUTH_SECRET' };
  }
  if (options.environment.secureCookies===true) {
    // Production configuration must not fall back to a test password flow,
    // placeholder secret or ambiguous callback origin.
    if (!parseDatabaseTarget(databaseUrl ?? '')) {
      return {available:false,reason:'auth-not-configured: hosted authentication requires a valid PostgreSQL URL with database name'};
    }
    if (options.environment.allowTestPasswordAuth===true) return {available:false,reason:'auth-not-configured: test password authentication forbidden in production'};
    if (typeof authSecret!=='string'||authSecret.trim().length<32||isPlaceholderValue(authSecret)||new Set(authSecret.trim()).size<8)return {available:false,reason:'auth-not-configured: BETTER_AUTH_SECRET must be a non-placeholder secret of at least 32 characters'};
    try {
      const origin=new URL(publicOrigin??'');
      if(origin.protocol!=='https:'||origin.origin!==publicOrigin||origin.username||origin.password||isLoopbackPostgresHost(origin.hostname))throw Error();
    }
    catch {return {available:false,reason:'auth-not-configured: PUBLIC_ORIGIN must be the exact non-loopback HTTPS origin'};}
  }
  const { db, engine } = createWorkspaceDb(options.databaseConfig ?? { databaseUrl });
  const auth = betterAuth({...buildAuthOptions({
    db,
    engine,
    googleClientId: googleClientId as string,
    googleClientSecret: googleClientSecret as string,
    publicOrigin,
    allowTestPasswordAuth: options.environment.allowTestPasswordAuth,
    rateLimitEnabled: options.environment.rateLimitEnabled,
    secureCookies: options.environment.secureCookies
  }),secret:authSecret});
  return { available: true, auth: auth as Auth<any>, db, engine };
}

export async function initializeAuthStorage(setup: AuthAvailable): Promise<void> {
  await migrateWorkspaceDb(setup.db, setup.engine);
}

