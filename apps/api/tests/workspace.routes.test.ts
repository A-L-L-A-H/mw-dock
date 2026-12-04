import knex from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { Company, CompanyMembership, Partner, User } from '@moonwitness/orm-base';
import { buildApp } from '../src/app.js';
import { createWorkspaceStatusRunner, WorkspaceStatusUnavailableError, type WorkspaceStatusEnvelope, type WorkspaceStatusRunner } from '../src/services/workspace-status.js';

const TEST_JWT_SECRET = 'test-secret-test-secret-test-secret-123';

interface TokenBody {
  success: boolean;
  data: {
    access_token: string;
    refresh_token: string;
    token_type: string;
    expires_in: number;
    user: { id: number; login: string; role: string };
  };
}

describe('workspace routes', () => {
  let app: FastifyInstance;
  let adminToken: string;
  let userToken: string;
  let systemToken: string;

  let activeRunner: WorkspaceStatusRunner;
  let successRunner: WorkspaceStatusRunner;
  let failingRunner: WorkspaceStatusRunner;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';

    const db = knex({
      client: 'better-sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true,
    });

    const mockSuccessEnvelope: WorkspaceStatusEnvelope = {
      schemaVersion: '1.0',
      generatedAt: '2026-12-04T12:00:00Z',
      workspace: 'test-workspace',
      organization: 'A-L-L-A-H',
      repositories: [
        {
          repo: 'test-repo',
          profile: 'test',
          status: 'clean',
          branch: 'main',
          head: '1234567',
          dirtyCount: 0,
          remoteUrl: 'https://github.com/A-L-L-A-H/test-repo.git',
          expectedRemote: 'https://github.com/A-L-L-A-H/test-repo.git',
          remoteMatch: true,
          branchMatch: true,
          manifestBranch: 'main',
        },
      ],
      summary: {
        total: 1,
        clean: 1,
        dirty: 0,
        missing: 0,
        mismatch: 0,
        orphan: 0,
      },
    };

    successRunner = {
      async run() {
        return mockSuccessEnvelope;
      },
    };

    failingRunner = createWorkspaceStatusRunner({
      manifest: '/nonexistent/manifest.json',
      workspaceRoot: '/nonexistent/workspace',
      bin: 'nonexistent-binary',
    });

    activeRunner = successRunner;
    const dynamicRunner: WorkspaceStatusRunner = {
      run: () => activeRunner.run(),
    };

    app = await buildApp({
      db,
      superadminPassword: 'admin-test-password',
      jwtSecret: TEST_JWT_SECRET,
      loginRateMax: 1000,
      workspaceStatus: dynamicRunner,
    });
    await app.ready();

    const company = await Company.query().findOne({ name: 'MoonWitness' }).throwIfNotFound();
    
    // Create admin user
    const adminPartner = await Partner.query().insert({ name: 'Admin User', company_id: company.id });
    const adminUser = await User.query().insertAndFetch({
      login: 'admin',
      password: 'admin-test-password',
      partner_id: adminPartner.id,
      role: 'superadmin',
    });
    await CompanyMembership.query().insert({
      user_id: adminUser.id,
      company_id: company.id,
      is_default: true,
    });

    // Create regular user
    const userPartner = await Partner.query().insert({ name: 'Regular User', company_id: company.id });
    const regularUser = await User.query().insertAndFetch({
      login: 'regular',
      password: 'regular-test-password',
      partner_id: userPartner.id,
      role: 'user',
    });
    await CompanyMembership.query().insert({
      user_id: regularUser.id,
      company_id: company.id,
      is_default: true,
    });

    // Create system user
    const systemUser = await User.query().findOne({ login: 'system' }).throwIfNotFound();
    await User.query().findById(systemUser.id).patch({ password: 'system-test-password' });

    adminToken = (
      await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { login: 'admin', password: 'admin-test-password' },
      })
    ).json<TokenBody>().data.access_token;

    userToken = (
      await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { login: 'regular', password: 'regular-test-password' },
      })
    ).json<TokenBody>().data.access_token;

    systemToken = (
      await app.inject({
        method: 'POST',
        url: '/auth/login',
        payload: { login: 'system', password: 'system-test-password' },
      })
    ).json<TokenBody>().data.access_token;
  }, 30000);

  afterAll(async () => {
    await app.close();
  });

  it('returns 401 for unauthenticated request', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/workspace',
    });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual(
      expect.objectContaining({
        success: false,
        error: 'Authentication required',
      })
    );
  });

  it('returns 403 for ordinary user role', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/workspace',
      headers: { authorization: `Bearer ${userToken}` },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual(
      expect.objectContaining({
        success: false,
        error: 'Administrator access required',
        code: 'FORBIDDEN',
      })
    );
  });

  it('returns 200 with okEnvelope for system role', async () => {
    activeRunner = successRunner;
    const response = await app.inject({
      method: 'GET',
      url: '/api/workspace',
      headers: { authorization: `Bearer ${systemToken}` },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body).toEqual(
      expect.objectContaining({
        success: true,
        data: expect.objectContaining({
          schemaVersion: '1.0',
          workspace: 'test-workspace',
          organization: 'A-L-L-A-H',
          repositories: expect.arrayContaining([
            expect.objectContaining({
              repo: 'test-repo',
              status: 'clean',
              branch: 'main',
            }),
          ]),
          summary: expect.objectContaining({
            total: 1,
            clean: 1,
          }),
        }),
      })
    );
  });

  it('returns 200 with okEnvelope for superadmin role', async () => {
    activeRunner = successRunner;
    const response = await app.inject({
      method: 'GET',
      url: '/api/workspace',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.success).toBe(true);
    expect(body.data.schemaVersion).toBe('1.0');
    expect(body.data.repositories).toHaveLength(1);
  });

  it('returns 503 WORKSPACE_STATUS_UNAVAILABLE when runner fails (no stderr leak)', async () => {
    activeRunner = failingRunner;
    const response = await app.inject({
      method: 'GET',
      url: '/api/workspace',
      headers: { authorization: `Bearer ${systemToken}` },
    });
    expect(response.statusCode).toBe(503);
    const body = response.json();
    expect(body.success).toBe(false);
    expect(body.code).toBe('WORKSPACE_STATUS_UNAVAILABLE');
    expect(body.error).toBe('Workspace status unavailable');
    // Ensure no internal details leaked
    expect(JSON.stringify(body)).not.toContain('ENOENT');
    expect(JSON.stringify(body)).not.toContain('nonexistent');
    expect(JSON.stringify(body)).not.toContain('stderr');
    expect(JSON.stringify(body)).not.toContain('stack');
  });

  it('returns 404/405 for POST mutation method', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/workspace',
      headers: { authorization: `Bearer ${systemToken}` },
      payload: {},
    });
    // Should be 404 (not found) or 405 (method not allowed)
    expect([404, 405]).toContain(response.statusCode);
  });

  it('includes Cache-Control: private, no-store on error response', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/workspace',
      headers: { authorization: `Bearer ${systemToken}` },
    });
    const cacheControl = response.headers['cache-control'];
    expect(cacheControl).toBe('private, no-store');
  });
});