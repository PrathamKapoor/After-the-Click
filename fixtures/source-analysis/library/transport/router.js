import fastify from 'fastify';
import { requestLoan } from '../domain/lending.js';

export function mountLoans(store, dispatch) {
  const server = fastify();
  server.post('/catalogue/:copy/borrow', async (request, reply) => {
    try {
      const result = await requestLoan(store, dispatch, request.params.copy);
      return reply.send(result);
    } catch (error) {
      return reply.code(409).send({ prompt: 'Ask the lending desk' });
    }
  });
  return server;
}
