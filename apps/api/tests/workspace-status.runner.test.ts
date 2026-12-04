import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const mockExecFile = vi.hoisted(() => vi.fn());
vi.mock('node:child_process', () => ({ execFile: mockExecFile }));

const { createWorkspaceStatusRunner, WorkspaceStatusUnavailableError } = await import('../src/services/workspace-status.js');

const valid = {
  schemaVersion: '1.0', generatedAt: '2026-12-04T10:00:00Z', workspace: 'test-workspace', organization: 'test-org',
  repositories: [{ repo: 'repo1', profile: 'core', status: 'clean', branch: 'main', head: 'abc123', dirtyCount: 0, remoteUrl: 'https://github.com/org/repo1.git', expectedRemote: 'https://github.com/org/repo1.git', remoteMatch: true, branchMatch: true, manifestBranch: 'main' }],
  summary: { total: 1, clean: 1, dirty: 0, missing: 0, mismatch: 0, orphan: 0 },
};

function mockSuccess(stdout: string) {
  mockExecFile.mockImplementation((_file: unknown, _args: unknown, _opts: unknown, callback: (error: Error | null, stdout: string, stderr: string) => void) => callback(null, stdout, ''));
}
function mockFailure(stderr = '') {
  mockExecFile.mockImplementation((_file: unknown, _args: unknown, _opts: unknown, callback: (error: Error, stdout: string, stderr: string) => void) => callback(Object.assign(new Error('failed'), { code: 1 }), '', stderr));
}

describe('workspace-status runner', () => {
  beforeAll(() => vi.clearAllMocks());
  afterAll(() => vi.clearAllMocks());

  it('success and credential redaction', async () => {
    mockSuccess(JSON.stringify(valid));
    const runner = createWorkspaceStatusRunner({ manifest: '/tmp/m.json', workspaceRoot: '/tmp/root', bin: 'mw-ws-status' });
    expect((await runner.run()).repositories[0].remoteUrl).toBe('https://github.com/org/repo1.git');

    const creds = { ...valid, repositories: [{ ...valid.repositories[0], remoteUrl: 'https://alice:secret123@github.com/org/repo.git', expectedRemote: 'https://bob:secret456@github.com/org/repo.git' }] };
    mockSuccess(JSON.stringify(creds));
    expect((await runner.run()).repositories[0].remoteUrl).toBe('https://github.com/org/repo.git');
  });

  it('timeout', async () => {
    mockFailure('ETIMEDOUT');
    const runner = createWorkspaceStatusRunner({ manifest: '/tmp/m.json', workspaceRoot: '/tmp/root', bin: 'mw-ws-status', timeoutMs: 1 });
    await expect(runner.run()).rejects.toMatchObject({ statusCode: 503, code: 'WORKSPACE_STATUS_UNAVAILABLE' });
  });

  it('malformed JSON', async () => { mockSuccess('{bad json'); const runner = createWorkspaceStatusRunner({ manifest: '/tmp/m.json', workspaceRoot: '/tmp/root', bin: 'mw-ws-status' }); await expect(runner.run()).rejects.toBeInstanceOf(WorkspaceStatusUnavailableError); });
  it('unknown schema', async () => { mockSuccess(JSON.stringify({ ...valid, schemaVersion: '2.0' })); const runner = createWorkspaceStatusRunner({ manifest: '/tmp/m.json', workspaceRoot: '/tmp/root', bin: 'mw-ws-status' }); await expect(runner.run()).rejects.toBeInstanceOf(WorkspaceStatusUnavailableError); });
  it('nonzero exit leaks no stderr', async () => {
    mockFailure('SECRET stderr /tmp/internal');
    const runner = createWorkspaceStatusRunner({ manifest: '/tmp/m.json', workspaceRoot: '/tmp/root', bin: 'mw-ws-status' });
    try { await runner.run(); } catch (error) { const message=(error as Error).message; expect(message).not.toContain('SECRET'); expect(message).not.toContain('stderr'); expect(message).not.toContain('/tmp'); }
  });
  it('missing configuration', () => { expect(() => createWorkspaceStatusRunner({ manifest: '', workspaceRoot: '/tmp/root', bin: 'mw-ws-status' })).toThrow(WorkspaceStatusUnavailableError); });
});
