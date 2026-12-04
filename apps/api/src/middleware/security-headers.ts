import type { FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';

const securityHeadersPlugin: FastifyPluginAsync = async (fastify) => {
  fastify.addHook('onSend', async (request, reply, payload) => {
    if (!request.url.startsWith('/workspace')) {
      reply.header('content-security-policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'self'");
    }
    reply.header('x-frame-options', 'DENY');
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=()');
    if (process.env.NODE_ENV === 'production' && request.protocol === 'https') {
      reply.header('strict-transport-security', 'max-age=31536000; includeSubDomains');
    }
    return payload;
  });
};

export default fp(securityHeadersPlugin, { name: 'security-headers' });
