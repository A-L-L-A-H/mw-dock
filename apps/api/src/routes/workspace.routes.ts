import type { FastifyPluginAsync } from 'fastify';
import { errorEnvelope, okEnvelope } from '../http/api-envelope.js';
import { WorkspaceStatusUnavailableError, type WorkspaceStatusRunner } from '../services/workspace-status.js';

export const workspaceRoutes: FastifyPluginAsync<{ runner: WorkspaceStatusRunner }> = async (fastify, options) => {
  fastify.get('/api/workspace', { config: { public: false }, preHandler: async (req, reply) => {
    if (req.auth?.role !== 'system' && req.auth?.role !== 'superadmin') {
      return reply.code(403).send(errorEnvelope('Administrator access required', 'FORBIDDEN', { request: req }));
    }
  } }, async (req, reply) => {
    try {
      const data = await options.runner.run();
      return reply.header('Cache-Control', 'private, no-store').send(okEnvelope(data, { request: req }));
    } catch (error) {
      if (error instanceof WorkspaceStatusUnavailableError) {
        return reply.code(503).header('Cache-Control', 'private, no-store').send(errorEnvelope('Workspace status unavailable', 'WORKSPACE_STATUS_UNAVAILABLE', { request: req }));
      }
      throw error;
    }
  });
};
