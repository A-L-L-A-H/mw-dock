# Multi-stage build for mw-dock standalone API host
FROM oven/bun:1.4.5 AS builder

WORKDIR /app

# Copy package files
COPY package.json bunfig.toml bun.lock* ./
COPY apps/api/package.json apps/api/
COPY packages/*/package.json packages/

# Install with frozen lockfile
RUN bun install --frozen-lockfile

# Copy source
COPY . .

# Build API
RUN bun --cwd apps/api run build

# Production stage
FROM oven/bun:1.4.5-slim AS production

WORKDIR /app

# Copy built artifacts
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/packages ./packages
COPY --from=builder /app/package.json ./
COPY --from=builder /app/bunfig.toml ./

# Create non-root user
RUN addgroup --system --gid 1001 bun && \
    adduser --system --uid 1001 --gid 1001 bun && \
    chown -R bun:bun /app
USER bun

# Expose port
EXPOSE 3000

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 \
  CMD curl -f http://localhost:3000/livez || exit 1

# Start API
CMD ["bun", "run", "apps/api/dist/index.js"]
