#!/usr/bin/env node
import { performance } from 'node:perf_hooks';
import {
  readWhatsAppDatabaseMetrics,
  resetWhatsAppDatabaseMetricsCache,
} from '../dist/observability/metrics.js';

const ROW_COUNT = 100_000;
const SCRAPE_SAMPLES = 200;
const P95_BUDGET_MS = 50;

function buildDataset(totalRows) {
  const outboxRows = new Array(totalRows);
  for (let i = 0; i < totalRows; i += 1) {
    const isWhatsApp = i % 5 === 0;
    const isPending = i % 20 === 0;
    outboxRows[i] = {
      id: i + 1,
      event_name: isWhatsApp ? 'whatsapp.message.send' : 'system.audit.record',
      status: isPending ? 'pending' : 'processed',
      created_at: new Date(Date.now() - (totalRows - i) * 100).toISOString(),
    };
  }
  return { outboxRows };
}

function create100kKnexStub(dataset) {
  let queryCount = 0;

  const makeBuilder = (tableName) => {
    const builder = {
      select: () => builder,
      whereIn: () => builder,
      where: () => builder,
      count: () => builder,
      min: () => builder,
      groupBy: async () => {
        queryCount += 1;
        if (tableName === 'outbox_events') {
          let pending = 0;
          let processed = 0;
          for (let i = 0; i < dataset.outboxRows.length; i += 1) {
            const row = dataset.outboxRows[i];
            if (row.event_name === 'whatsapp.message.send') {
              if (row.status === 'pending') pending += 1;
              else processed += 1;
            }
          }
          return [
            { status: 'pending', count: String(pending), oldest_created_at: dataset.outboxRows[0]?.created_at ?? null },
            { status: 'processed', count: String(processed), oldest_created_at: null },
          ];
        }
        return [];
      },
    };
    return builder;
  };

  const db = (tableName) => makeBuilder(tableName);
  return {
    db,
    getQueryCount: () => queryCount,
  };
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.max(0, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx] ?? 0;
}

async function main() {
  resetWhatsAppDatabaseMetricsCache();
  const dataset = buildDataset(ROW_COUNT);
  const { db, getQueryCount } = create100kKnexStub(dataset);

  const durationsMs = [];
  for (let i = 0; i < SCRAPE_SAMPLES; i += 1) {
    const start = performance.now();
    const lines = await readWhatsAppDatabaseMetrics(db);
    const elapsed = performance.now() - start;
    durationsMs.push(elapsed);
    if (!lines.includes('moonwitness_whatsapp_database_metrics_available 1')) {
      throw new Error('Expected moonwitness_whatsapp_database_metrics_available 1 in metrics output');
    }
  }

  const p50Ms = Number(percentile(durationsMs, 50).toFixed(4));
  const p95Ms = Number(percentile(durationsMs, 95).toFixed(4));
  const p99Ms = Number(percentile(durationsMs, 99).toFixed(4));
  const maxMs = Number(Math.max(...durationsMs).toFixed(4));
  const totalQueries = getQueryCount();

  const summary = {
    rowCount: ROW_COUNT,
    scrapeSamples: SCRAPE_SAMPLES,
    ttlMs: 10_000,
    totalDbQueries: totalQueries,
    p50Ms,
    p95Ms,
    p99Ms,
    maxMs,
    budgetP95Ms: P95_BUDGET_MS,
    passed: p95Ms < P95_BUDGET_MS && totalQueries === 4,
  };

  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  if (!summary.passed) {
    process.exitCode = 1;
  }
}

await main();
