import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export interface WorkspaceRepoStatus {
  repo: string;
  profile: string;
  status: 'clean' | 'dirty' | 'missing' | 'mismatch' | 'orphan';
  branch: string;
  head: string;
  dirtyCount: number;
  remoteUrl: string;
  expectedRemote: string;
  remoteMatch: boolean;
  branchMatch: boolean;
  manifestBranch: string;
  port?: number;
  path?: string;
}

export interface WorkspaceStatusSummary {
  total: number;
  clean: number;
  dirty: number;
  missing: number;
  mismatch: number;
  orphan: number;
}

export interface WorkspaceStatusEnvelope {
  schemaVersion: '1.0';
  generatedAt: string;
  workspace: string;
  organization: string;
  repositories: WorkspaceRepoStatus[];
  summary: WorkspaceStatusSummary;
}

export interface WorkspaceStatusRunner {
  run(): Promise<WorkspaceStatusEnvelope>;
}

export class WorkspaceStatusUnavailableError extends Error {
  public readonly statusCode = 503;
  public readonly code = 'WORKSPACE_STATUS_UNAVAILABLE';

  constructor(message = 'Workspace status unavailable') {
    super(message);
    this.name = 'WorkspaceStatusUnavailableError';
  }
}

const CHILD_ENV_NAMES = [
  'PATH',
  'PATHEXT',
  'SYSTEMROOT',
  'COMSPEC',
  'WINDIR',
  'USERPROFILE',
  'HOME',
  'TMPDIR',
  'TMP',
  'TEMP',
  'LANG',
  'LC_ALL',
  'TZ',
] as const;

const WORKSPACE_CHILD_ENV: NodeJS.ProcessEnv = Object.freeze(
  Object.fromEntries(
    CHILD_ENV_NAMES
      .filter((name) => process.env[name] !== undefined)
      .map((name) => [name, process.env[name]])
  )
);

function hasExactKeys(value: Record<string, unknown>, allowed: ReadonlySet<string>): boolean {
  return Object.keys(value).every((key) => allowed.has(key));
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !/[\u0000-\u001f\u007f]/u.test(value);
}

function isSafeNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function sanitizeRemoteUrl(value: unknown): string {
  if (!isNonEmptyString(value) || value !== value.trim() || /\s/u.test(value) || value.includes('\\')) {
    throw new WorkspaceStatusUnavailableError();
  }

  if (/%(?![0-9A-Fa-f]{2})/u.test(value)) {
    throw new WorkspaceStatusUnavailableError();
  }

  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//u.test(value)) {
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      throw new WorkspaceStatusUnavailableError();
    }

    if (!['http:', 'https:', 'ssh:', 'git:'].includes(parsed.protocol) || !parsed.hostname) {
      throw new WorkspaceStatusUnavailableError();
    }

    const afterScheme = value.indexOf('//') + 2;
    const authorityEndOffset = value.slice(afterScheme).search(/[/?#]/u);
    if (authorityEndOffset === 0) {
      throw new WorkspaceStatusUnavailableError();
    }
    const authority = value.slice(afterScheme, authorityEndOffset >= 0 ? afterScheme + authorityEndOffset : undefined);
    const atCount = (authority.match(/@/gu) ?? []).length;

    if (atCount > 1 || authority.startsWith('@') || (atCount === 1 && authority.endsWith('@'))) {
      throw new WorkspaceStatusUnavailableError();
    }

    if (atCount === 1) {
      const rawUserInfo = authority.slice(0, authority.indexOf('@'));
      if (!rawUserInfo || rawUserInfo.startsWith(':') || rawUserInfo.endsWith(':')) {
        throw new WorkspaceStatusUnavailableError();
      }
    }

    parsed.username = '';
    parsed.password = '';
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString();
  }

  const scpStyle = /^([^@:/\s]+)@(\[[0-9A-Fa-f:.]+\]|[^:/\s]+):([^\s]+)$/u.exec(value);
  if (!scpStyle) {
    throw new WorkspaceStatusUnavailableError();
  }

  const [, username, host, rawPath] = scpStyle;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(username)) {
    throw new WorkspaceStatusUnavailableError();
  }

  if (host.startsWith('[')) {
    if (!host.endsWith(']') || !host.includes(':')) {
      throw new WorkspaceStatusUnavailableError();
    }
  } else {
    if (
      host.length > 253 ||
      host.startsWith('.') || host.endsWith('.') ||
      host.split('.').some((label) =>
        !label || label.length > 63 || label.startsWith('-') || label.endsWith('-') ||
        !/^[A-Za-z0-9-]+$/u.test(label)
      )
    ) {
      throw new WorkspaceStatusUnavailableError();
    }
  }

  const separatorIndex = rawPath.search(/[?#]/u);
  const path = separatorIndex >= 0 ? rawPath.slice(0, separatorIndex) : rawPath;
  if (!path) {
    throw new WorkspaceStatusUnavailableError();
  }

  if (username === 'git') {
    return `git@${host}:${path}`;
  }
  return `[redacted]@${host}:${path}`;
}
export function sanitizeWorkspaceStatusEnvelope(data: unknown): WorkspaceStatusEnvelope {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new WorkspaceStatusUnavailableError();
  }

  const env = data as Record<string, unknown>;
  const envelopeKeys = new Set(['schemaVersion', 'generatedAt', 'workspace', 'organization', 'repositories', 'summary']);
  if (!hasExactKeys(env, envelopeKeys)) {
    throw new WorkspaceStatusUnavailableError();
  }
  if (env.schemaVersion !== '1.0') {
    throw new WorkspaceStatusUnavailableError();
  }
  if (!isNonEmptyString(env.generatedAt) || Number.isNaN(Date.parse(env.generatedAt))) {
    throw new WorkspaceStatusUnavailableError();
  }
  if (!isNonEmptyString(env.workspace) || !isNonEmptyString(env.organization)) {
    throw new WorkspaceStatusUnavailableError();
  }
  if (!Array.isArray(env.repositories) || env.repositories.length > 100_000) {
    throw new WorkspaceStatusUnavailableError();
  }
  if (!env.summary || typeof env.summary !== 'object' || Array.isArray(env.summary)) {
    throw new WorkspaceStatusUnavailableError();
  }

  const summary = env.summary as Record<string, unknown>;
  const summaryKeys = new Set(['total', 'clean', 'dirty', 'missing', 'mismatch', 'orphan']);
  if (!hasExactKeys(summary, summaryKeys)) {
    throw new WorkspaceStatusUnavailableError();
  }
  for (const key of summaryKeys) {
    if (!isSafeNonNegativeInteger(summary[key])) {
      throw new WorkspaceStatusUnavailableError();
    }
  }

  const validStatuses = new Set(['clean', 'dirty', 'missing', 'mismatch', 'orphan']);
  const repositoryKeys = new Set(['repo', 'profile', 'status', 'branch', 'head', 'dirtyCount', 'remoteUrl', 'expectedRemote', 'remoteMatch', 'branchMatch', 'manifestBranch', 'port', 'path']);
  const statusCounts: Record<'clean' | 'dirty' | 'missing' | 'mismatch' | 'orphan', number> = {
    clean: 0,
    dirty: 0,
    missing: 0,
    mismatch: 0,
    orphan: 0,
  };
  const repositories: WorkspaceRepoStatus[] = [];

  for (const candidate of env.repositories as unknown[]) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
      throw new WorkspaceStatusUnavailableError();
    }
    const r = candidate as Record<string, unknown>;
    if (!hasExactKeys(r, repositoryKeys)) {
      throw new WorkspaceStatusUnavailableError();
    }

    if (
      !isNonEmptyString(r.repo) ||
      !isNonEmptyString(r.profile) ||
      typeof r.status !== 'string' ||
      !validStatuses.has(r.status) ||
      !isNonEmptyString(r.branch) ||
      !isNonEmptyString(r.head) ||
      !isSafeNonNegativeInteger(r.dirtyCount) ||
      typeof r.remoteMatch !== 'boolean' ||
      typeof r.branchMatch !== 'boolean' ||
      !isNonEmptyString(r.manifestBranch)
    ) {
      throw new WorkspaceStatusUnavailableError();
    }

    if (r.port !== undefined && (!Number.isSafeInteger(r.port) || (r.port as number) < 1 || (r.port as number) > 65535)) {
      throw new WorkspaceStatusUnavailableError();
    }
    if (r.path !== undefined && !isNonEmptyString(r.path)) {
      throw new WorkspaceStatusUnavailableError();
    }

    const status = r.status as WorkspaceRepoStatus['status'];
    statusCounts[status] += 1;
    repositories.push({
      repo: r.repo,
      profile: r.profile,
      status,
      branch: r.branch,
      head: r.head,
      dirtyCount: r.dirtyCount,
      remoteUrl: sanitizeRemoteUrl(r.remoteUrl),
      expectedRemote: sanitizeRemoteUrl(r.expectedRemote),
      remoteMatch: r.remoteMatch,
      branchMatch: r.branchMatch,
      manifestBranch: r.manifestBranch,
      ...(r.port !== undefined ? { port: r.port as number } : {}),
      ...(r.path !== undefined ? { path: r.path } : {}),
    });
  }

  if (
    (summary.total as number) !== repositories.length ||
    (summary.clean as number) !== statusCounts.clean ||
    (summary.dirty as number) !== statusCounts.dirty ||
    (summary.missing as number) !== statusCounts.missing ||
    (summary.mismatch as number) !== statusCounts.mismatch ||
    (summary.orphan as number) !== statusCounts.orphan
  ) {
    throw new WorkspaceStatusUnavailableError();
  }

  return {
    schemaVersion: '1.0',
    generatedAt: env.generatedAt,
    workspace: env.workspace,
    organization: env.organization,
    repositories,
    summary: {
      total: summary.total as number,
      clean: summary.clean as number,
      dirty: summary.dirty as number,
      missing: summary.missing as number,
      mismatch: summary.mismatch as number,
      orphan: summary.orphan as number,
    },
  };
}

export function createWorkspaceStatusRunner({
  manifest,
  workspaceRoot,
  bin,
  timeoutMs = 5000,
}: {
  manifest: string;
  workspaceRoot: string;
  bin: string;
  timeoutMs?: number;
}): WorkspaceStatusRunner {
  if (!manifest || !workspaceRoot || !bin) {
    throw new WorkspaceStatusUnavailableError();
  }

  const effectiveTimeoutMs = Number.isInteger(timeoutMs)
    ? Math.min(5000, Math.max(1, timeoutMs))
    : 5000;
  const execFileAsync = promisify(execFile);

  return {
    async run(): Promise<WorkspaceStatusEnvelope> {
      try {
        const result = await execFileAsync(
          bin,
          ['--json', '--manifest', manifest, '--workspace-root', workspaceRoot],
          {
            shell: false,
            timeout: effectiveTimeoutMs,
            maxBuffer: 4 * 1024 * 1024,
            env: WORKSPACE_CHILD_ENV,
          }
        );

        const stdout = typeof result === 'string'
          ? result
          : (result as unknown as { stdout?: unknown }).stdout;
        const stdoutText = typeof stdout === 'string' ? stdout.trim() : '';
        if (!stdoutText) {
          throw new WorkspaceStatusUnavailableError();
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(stdoutText);
        } catch {
          throw new WorkspaceStatusUnavailableError();
        }

        return sanitizeWorkspaceStatusEnvelope(parsed);
      } catch {
        throw new WorkspaceStatusUnavailableError();
      }
    },
  };
}
