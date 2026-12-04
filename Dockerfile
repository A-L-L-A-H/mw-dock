# Multi-stage build for mw-dock standalone API host
FROM oven/bun:1.4.5 AS builder

WORKDIR /app

# Copy package files
COPY package.json bunfig.toml bun.lock* tsconfig.base.json ./
COPY research/ research/
COPY apps/api/package.json apps/api/
COPY apps/api/tsconfig.json apps/api/tsconfig.json
COPY packages/*/package.json packages/
COPY packages/*/tsconfig*.json packages/
COPY packages/orm-base/ packages/orm-base/
COPY packages/orm/ packages/orm/
COPY packages/types/ packages/types/
COPY packages/logger/ packages/logger/
COPY packages/auth/ packages/auth/
COPY packages/corpus/ packages/corpus/
COPY packages/jobs/ packages/jobs/
COPY packages/knowledge/ packages/knowledge/
COPY packages/local-ai/ packages/local-ai/
COPY packages/ai-runtime/ packages/ai-runtime/
COPY packages/orm-a2a/ packages/orm-a2a/
COPY packages/orm-ai/ packages/orm-ai/
COPY packages/ai-evaluation/ packages/ai-evaluation/
COPY packages/client/ packages/client/
COPY packages/orm-cloud/ packages/orm-cloud/
COPY packages/orm-crm/ packages/orm-crm/
COPY packages/orm-integration/ packages/orm-integration/
COPY packages/orm-isp/ packages/orm-isp/
COPY packages/orm-knowledge/ packages/orm-knowledge/
COPY packages/orm-notification/ packages/orm-notification/
COPY packages/orm-observability/ packages/orm-observability/
COPY packages/orm-organization/ packages/orm-organization/
COPY packages/orm-project/ packages/orm-project/
COPY packages/orm-request/ packages/orm-request/
COPY packages/orm-sales/ packages/orm-sales/
COPY packages/orm-storage/ packages/orm-storage/
COPY packages/orm-subscription/ packages/orm-subscription/
COPY packages/orm-whatsapp/ packages/orm-whatsapp/
COPY packages/orm-workflow/ packages/orm-workflow/
COPY packages/research/ packages/research/

# Install with npm registry override + capped concurrency (local verdaccio registry in bunfig unreachable in-container)
RUN BUN_CONFIG_MAX_HTTP_REQUESTS=8 bun install --frozen-lockfile --registry https://registry.npmjs.org

# Copy source
COPY . .

# Build API
RUN cd apps/api && bun run build

# Production stage
FROM oven/bun:1.4.5-slim AS production

WORKDIR /app

# Copy built artifacts
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/packages ./packages
COPY --from=builder /app/package.json ./
COPY --from=builder /app/bunfig.toml ./
COPY --from=builder /app/research ./research
COPY corpus ./corpus

# Create non-root user
RUN chown -R bun:bun /app
USER bun

# Expose port
EXPOSE 3000

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 \
  CMD bun -e "fetch('http://localhost:3000/livez').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Start API
CMD ["bun", "apps/api/dist/server.js"]
