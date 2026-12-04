import type { Knex } from 'knex';
import { CronExpressionParser } from 'cron-parser';
import { registerJobHandler } from '@moonwitness/jobs';
import { SqlTelemetryStore } from '@moonwitness/orm-observability';
import { registerModelAccessPolicy } from '../auth/policy.js';
import { config } from '../config/env.js';

const OBSERVABILITY_MODELS = [
  'observability.telemetry_span',
  'observability.telemetry_trace',
  'observability.telemetry_log',
  'observability.telemetry_metric_series',
  'observability.telemetry_metric_point',
  'observability.telemetry_state',
  'observability.qoder_correlation',
  'observability.ingest_credential',
];

for (const model of OBSERVABILITY_MODELS) {
  registerModelAccessPolicy(model, 'internal');
}

const observabilityPruneState = new WeakMap<Knex, { lastPruneAt: number }>();
let activePruneDb: Knex | undefined;
let pruneHandlerRegistered = false;

function parseObservabilityPrunePayload(payload: unknown): Record<string, never> {
  if (typeof payload !== 'object' || payload === null || Object.keys(payload).length !== 0) {
    throw new Error('Invalid observability prune payload');
  }
  return {};
}

async function executeObservabilityPrune(
  fallbackDb: Knex
): Promise<{ removed?: number; skipped?: boolean }> {
  const targetDb = activePruneDb ?? fallbackDb;
  const state = observabilityPruneState.get(targetDb) ?? { lastPruneAt: 0 };
  if (Date.now() - state.lastPruneAt < config.observability.pruneIntervalMs) {
    return { skipped: true };
  }
  const store = new SqlTelemetryStore(targetDb, { closeDb: false, ...config.observability });
  const removed = await store.pruneExpired();
  state.lastPruneAt = Date.now();
  observabilityPruneState.set(targetDb, state);
  return { removed };
}

/** Registers the idempotent retention prune job and binds per-db prune state. */
export function ensureObservabilityPruneJob(db: Knex): void {
  activePruneDb = db;
  if (!observabilityPruneState.has(db)) {
    observabilityPruneState.set(db, { lastPruneAt: 0 });
  }
  if (pruneHandlerRegistered) return;
  pruneHandlerRegistered = true;
  registerJobHandler<Record<string, never>>({
    name: 'observability.retention.prune',
    version: 1,
    parse: parseObservabilityPrunePayload,
    run: () => executeObservabilityPrune(db),
  });
}

/** Schedules the recurring observability retention prune cron row. */
export async function ensureObservabilityCron(db: Knex): Promise<void> {
  const nextRunAt = CronExpressionParser.parse('* * * * *', { currentDate: new Date(), tz: 'UTC' })
    .next()
    .toDate();
  await db('crons')
    .insert({
      code: 'observability.retention.prune',
      name: 'Prune expired observability telemetry',
      handler: 'observability.retention.prune',
      handler_version: 1,
      payload: '{}',
      cron_expression: '* * * * *',
      timezone: 'UTC',
      enabled: true,
      next_run_at: nextRunAt.toISOString(),
      misfire_policy: 'coalesce',
      concurrency_policy: 'forbid',
      max_catch_up: 1,
    })
    .onConflict('code')
    .merge(['name', 'handler', 'handler_version', 'cron_expression', 'next_run_at']);
}
