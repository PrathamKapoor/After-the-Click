import { randomUUID } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { InputError } from './contracts.ts';

type JudgeEnvironment = { JUDGE_MODE?: string; PORT?: string; DEMO_DIR?: string; PUBLIC_ORIGIN?:string };
export type JudgeRole = 'engineer' | 'student';

/** Read once at startup. Judge mode requires operator-owned writable storage. */
export function judgeConfiguration(env: JudgeEnvironment) {
  if (env.JUDGE_MODE === undefined || env.JUDGE_MODE === '0') {
    return {mode:'operator' as const};
  }
  if (env.JUDGE_MODE !== '1') throw new InputError('JUDGE_MODE','expected 0 or 1');
  if (!env.DEMO_DIR || !isAbsolute(env.DEMO_DIR) || env.DEMO_DIR.includes('\0')) {
    throw new InputError('DEMO_DIR','judge mode requires an absolute data directory');
  }
  const port = Number(env.PORT);
  if (!env.PORT || !/^\d+$/.test(env.PORT) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new InputError('PORT','judge mode requires a port from 1 to 65535');
  }
  let publicOrigin:string|undefined;
  if (env.PUBLIC_ORIGIN!==undefined) {
    const url=URL.parse(env.PUBLIC_ORIGIN);
    if (!url || url.protocol!=='https:' || env.PUBLIC_ORIGIN!==url.origin)
      throw new InputError('PUBLIC_ORIGIN','expected an exact HTTPS origin with no path');
    publicOrigin=url.origin;
  }
  return {mode:'judge' as const,port,dataDir:env.DEMO_DIR,publicOrigin};
}

/** Every synthetic visitor receives a fresh account namespace, independent of the cookie token. */
export function judgeAccount(requested: string) {
  if (requested !== 'engineer' && requested !== 'student') {
    throw new InputError('account','choose an available synthetic demo account',403);
  }
  return {account:'visitor-'+randomUUID(),role:requested as JudgeRole};
}

const id = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const comparison = new RegExp('^/comparisons/'+id+'(?:/(?:rerun|export))?$');
const registration = new RegExp('^/register/'+id+'$');
const caseRoute = new RegExp('^/cases/'+id+'$');

/** Only bundled replay routes are exposed. Filesystem and imported data routes remain disabled. */
export function permitsJudgeRoute(method: string, path: string) {
  if (method === 'GET') return path === '/health' || path === '/session' || path === '/workspace' ||
    path === '/claims' || path === '/cases' || path==='/demo/cooked-recorded' || caseRoute.test(path) || comparison.test(path);
  if (method !== 'POST') return false;
  return ['/sessions','/logout','/reset','/portal','/claims/confirm','/comparisons','/training-case','/cases']
    .includes(path) || registration.test(path) || new RegExp('^/comparisons/'+id+'/rerun$').test(path);
}
