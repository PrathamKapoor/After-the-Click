import { getServerAuthSetup } from '../../src/platform/server-env.ts';
import { handleRunnerRequest, jsonResponse } from '../../src/platform/workspace-http.ts';

/** Serverless data plane only; all process execution remains on separately
 * approved runner. A scoped bearer token, not a browser session, gates every call. */
export default {
  async fetch(request: Request): Promise<Response> {
    const setup=getServerAuthSetup();
    if(!setup.available) return jsonResponse(503,{error:'auth-not-configured',message:setup.reason});
    return handleRunnerRequest(setup,request);
  }
};
