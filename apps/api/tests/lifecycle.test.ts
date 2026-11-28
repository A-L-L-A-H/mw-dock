import { spawn } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { ServiceContainer, createServiceToken } from '@moonwitness/orm';
import { gracefulShutdown } from '../src/lifecycle/graceful-shutdown.js';
import { createProcessShutdownController } from '../src/lifecycle/process-shutdown.js';

function target(close: () => Promise<void>) {
  return {
    close,
    closeConnections: vi.fn(),
    log: vi.fn(),
  };
}

describe('graceful process shutdown', () => {
  it('disposes registered services in reverse registration order on shutdown', async () => {
    const services = new ServiceContainer();
    const disposed: string[] = [];
    services.register(
      createServiceToken<{ close(): void }>('api.service.first'),
      { close: () => undefined },
      () => {
        disposed.push('first');
      }
    );
    services.register(
      createServiceToken<{ close(): Promise<void> }>('api.service.second'),
      { close: async () => undefined },
      async () => {
        disposed.push('second');
      }
    );
    const shutdown = createProcessShutdownController(() => undefined, { services });
    await services.disposeAll();
    expect(disposed).toEqual(['second', 'first']);
    shutdown.dispose();
  });

  it('converts a real SIGTERM into an abort and waits for active work to drain', async () => {
    const helperUrl = new URL('../src/lifecycle/process-shutdown.ts', import.meta.url).href;
    const program = `
      const { createProcessShutdownController } = await import(${JSON.stringify(helperUrl)});
      let stopCount = 0;
      const shutdown = createProcessShutdownController(() => { stopCount += 1; });
      process.on('message', () => process.emit('SIGTERM'));
      console.log('worker-started');
      await new Promise((resolve) => shutdown.signal.addEventListener('abort', resolve, { once: true }));
      console.log('drain-started');
      process.emit('SIGINT');
      await new Promise((resolve) => setTimeout(resolve, 80));
      if (stopCount !== 1) throw new Error('termination callback ran more than once');
      console.log('drain-complete');
      shutdown.dispose();
      if (process.connected) process.disconnect();
    `;
    const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined';
    const evalArgs = isBun
      ? ['--eval', program]
      : ['--import', 'tsx', '--input-type=module', '--eval', program];
    const child = spawn(
      process.execPath,
      evalArgs,
      { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe', 'ipc'] }
    );
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk;
    });
    const waitForText = async (needle: string) => {
      const deadline = Date.now() + 5000;
      while (!stdout.includes(needle) && Date.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 10));
      expect(stdout, stderr).toContain(needle);
    };

    try {
      await waitForText('worker-started');
      if (process.platform === 'win32') child.send('simulate-sigterm');
      else child.kill('SIGTERM');
      await waitForText('drain-started');
      expect(stdout).not.toContain('drain-complete');
      const exit = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
        (resolve, reject) => {
          child.once('error', reject);
          child.once('close', (code, signal) => resolve({ code, signal }));
        }
      );
      expect(exit).toEqual({ code: 0, signal: null });
      expect(stdout).toContain('drain-complete');
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }
  }, 10000);

  it('awaits Fastify close and clears the force-close deadline', async () => {
    const app = target(async () => undefined);
    await gracefulShutdown(app, 'SIGTERM', 10);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(app.closeConnections).not.toHaveBeenCalled();
    expect(app.log).toHaveBeenNthCalledWith(1, 'info', 'Graceful shutdown started after SIGTERM');
    expect(app.log).toHaveBeenNthCalledWith(2, 'info', 'Graceful shutdown complete');
  });

  it('closes active connections after the configured drain deadline while waiting for close', async () => {
    let finishClose: () => void = () => undefined;
    const closeResult = new Promise<void>((resolve) => {
      finishClose = resolve;
    });
    const app = target(() => closeResult);
    const shutdown = gracefulShutdown(app, 'SIGINT', 10);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(app.closeConnections).toHaveBeenCalledOnce();
    expect(app.log).toHaveBeenCalledWith(
      'error',
      'Graceful shutdown exceeded 10 ms; closing active connections'
    );
    finishClose();
    await shutdown;
  });

  it('invokes forceExit when close remains hung past the post-close grace window', async () => {
    const forceExit = vi.fn();
    let finishClose: () => void = () => undefined;
    const closeResult = new Promise<void>((resolve) => {
      finishClose = resolve;
    });
    const app = { ...target(() => closeResult), forceExit };
    const shutdown = gracefulShutdown(app, 'SIGTERM', 10, 15);
    await new Promise((resolve) => setTimeout(resolve, 45));

    expect(app.closeConnections).toHaveBeenCalledOnce();
    expect(forceExit).toHaveBeenCalledWith(1);
    finishClose();
    await shutdown;
  });

  it('does not claim shutdown succeeded when Fastify close fails', async () => {
    const app = target(async () => {
      throw new Error('close failed');
    });
    await expect(gracefulShutdown(app, 'SIGTERM', 100)).rejects.toThrow('close failed');
    expect(app.log).not.toHaveBeenCalledWith('info', 'Graceful shutdown complete');
  });
});
