import { getServerAuthSetup } from '../../src/platform/server-env.ts';
import { handleWorkspaceRequest, jsonResponse } from '../../src/platform/workspace-http.ts';

export default {
  fetch: (request: Request): Promise<Response> => {
    const setup = getServerAuthSetup();
    if (!setup.available) {
      return Promise.resolve(jsonResponse(503, { error: 'auth-not-configured', message: setup.reason }));
    }
    return handleWorkspaceRequest(setup, request);
  }
};
