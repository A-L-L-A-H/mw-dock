import type { FastifyPluginAsync } from 'fastify';
import { workspaceHtml } from '../ui/workspace.html.js';
import { workspaceCss } from '../ui/workspace.css.js';
import { workspaceJs } from '../ui/workspace.js.js';

export const workspaceUiRoutes: FastifyPluginAsync = async (fastify) => {
  const csp = "default-src 'self'";
  fastify.get('/workspace', { config: { public: true } }, async (_req, reply) => reply.header('Content-Type', 'text/html; charset=utf-8').header('Cache-Control', 'no-store').header('Pragma', 'no-cache').header('Content-Security-Policy', csp).send(workspaceHtml));
  fastify.get('/workspace/assets/workspace.css', { config: { public: true } }, async (_req, reply) => reply.header('Content-Type', 'text/css; charset=utf-8').header('Cache-Control', 'no-store').header('Pragma', 'no-cache').header('Content-Security-Policy', csp).send(workspaceCss));
  fastify.get('/workspace/assets/workspace.js', { config: { public: true } }, async (_req, reply) => reply.header('Content-Type', 'application/javascript; charset=utf-8').header('Cache-Control', 'no-store').header('Pragma', 'no-cache').header('Content-Security-Policy', csp).send(workspaceJs));
};
