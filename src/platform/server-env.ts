import { createAuthSetup, type AuthSetup } from './auth.ts';

let cached: AuthSetup | undefined;

export interface ServerAuthEnvironment {
  DATABASE_URL?: string;
  POSTGRES_URL?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  BETTER_AUTH_SECRET?: string;
  PUBLIC_ORIGIN?: string;
  BETTER_AUTH_URL?: string;
  VERCEL_ENV?: string;
}

/** Build 32 · documented database URL precedence: an explicit DATABASE_URL
 *  wins; Vercel's Neon integration supplies POSTGRES_URL and is accepted as
 *  the fallback. The resolved source is returned so deployments can verify
 *  which variable actually took effect. */
export function resolveDatabaseUrl(serverEnv: { DATABASE_URL?: string; POSTGRES_URL?: string }): { url: string | undefined; source: 'DATABASE_URL' | 'POSTGRES_URL' | 'none' } {
  if (serverEnv.DATABASE_URL && serverEnv.DATABASE_URL.trim() !== '') return { url: serverEnv.DATABASE_URL, source: 'DATABASE_URL' };
  if (serverEnv.POSTGRES_URL && serverEnv.POSTGRES_URL.trim() !== '') return { url: serverEnv.POSTGRES_URL, source: 'POSTGRES_URL' };
  return { url: undefined, source: 'none' };
}

export function authEnvironmentFrom(serverEnv: ServerAuthEnvironment) {
  return {
    databaseUrl: resolveDatabaseUrl(serverEnv).url,
    googleClientId: serverEnv.GOOGLE_CLIENT_ID,
    googleClientSecret: serverEnv.GOOGLE_CLIENT_SECRET,
    authSecret: serverEnv.BETTER_AUTH_SECRET,
    publicOrigin: serverEnv.PUBLIC_ORIGIN ?? serverEnv.BETTER_AUTH_URL,
    secureCookies: ['production','preview'].includes(serverEnv.VERCEL_ENV ?? '') ? true : undefined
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
