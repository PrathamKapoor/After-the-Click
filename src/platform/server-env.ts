import { createAuthSetup, type AuthSetup } from './auth.ts';

let cached: AuthSetup | undefined;

export interface ServerAuthEnvironment {
  DATABASE_URL?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  BETTER_AUTH_SECRET?: string;
  PUBLIC_ORIGIN?: string;
  BETTER_AUTH_URL?: string;
  VERCEL_ENV?: string;
}

export function authEnvironmentFrom(serverEnv: ServerAuthEnvironment) {
  return {
    databaseUrl: serverEnv.DATABASE_URL,
    googleClientId: serverEnv.GOOGLE_CLIENT_ID,
    googleClientSecret: serverEnv.GOOGLE_CLIENT_SECRET,
    authSecret: serverEnv.BETTER_AUTH_SECRET,
    publicOrigin: serverEnv.PUBLIC_ORIGIN ?? serverEnv.BETTER_AUTH_URL,
    secureCookies: serverEnv.VERCEL_ENV === 'production' ? true : undefined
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
