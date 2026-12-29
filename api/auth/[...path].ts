import { getServerAuthSetup } from '../../src/platform/server-env.ts';
import { handleAuthRequest } from '../../src/platform/workspace-http.ts';

export default {
  fetch: (request: Request): Promise<Response> => handleAuthRequest(getServerAuthSetup(), request)
};
