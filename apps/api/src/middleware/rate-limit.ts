import type { FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';
import rateLimit from '@fastify/rate-limit';
import { resolveRateLimitStore } from '../config/runtime-security.js';
import { createPostgresRateLimitStoreCtor } from '../plugins/rate-limit-store.js';

const rateLimitMiddleware: FastifyPluginAsync = async (fastify) => {
  await fastify.register(rateLimit, {
    global: true,
    max: Number(process.env.RATE_LIMIT_GLOBAL_MAX ?? 300),
    timeWindow: process.env.RATE_LIMIT_GLOBAL_WINDOW ?? '1 minute',
    ...(resolveRateLimitStore() === 'postgres' && fastify.db
      ? { store: createPostgresRateLimitStoreCtor(fastify.db) as never }
      : {}),
  });
};

export default fp(rateLimitMiddleware, { name: 'global-rate-limit' });
