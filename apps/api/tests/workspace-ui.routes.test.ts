import knex from 'knex';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { Company, CompanyMembership, Partner, User } from '@moonwitness/orm-base';
import { buildApp } from '../src/app.js';
import { createWorkspaceStatusRunner } from '../src/services/workspace-status.js';

const TEST_JWT_SECRET = 'test-secret-test-secret-test-secret-123';

describe('workspace UI routes', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';

    const db = knex({
      client: 'better-sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true,
    });

    // Create a failing runner for testing
    const failingRunner = createWorkspaceStatusRunner({
      manifest: '/nonexistent/manifest.json',
      workspaceRoot: '/nonexistent/workspace',
      bin: 'nonexistent-binary',
    });

    app = await buildApp({
      db,
      superadminPassword: 'admin-test-password',
      jwtSecret: TEST_JWT_SECRET,
      loginRateMax: 1000,
      workspaceStatus: failingRunner,
    });
    await app.ready();
  }, 30000);

  afterAll(async () => {
    await app.close();
  });

  it('GET /workspace returns 200 text/html with CSP header', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/workspace',
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/html');
    expect(response.headers['cache-control']).toBe('no-store');
    
    const csp = response.headers['content-security-policy'];
    expect(csp).toBeDefined();
    expect(csp).toContain("default-src 'self'");
  });

  it('HTML contains no inline script tags in body', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/workspace',
    });
    const body = response.body;
    
    // Should not contain inline <script> in body
    const bodyStart = body.indexOf('<body');
    const bodyEnd = body.indexOf('</body>');
    if (bodyStart >= 0 && bodyEnd >= 0) {
      const bodyContent = body.slice(bodyStart, bodyEnd);
      expect(bodyContent).not.toContain('<script>');
    }
  });

  it('HTML contains no inline style tags', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/workspace',
    });
    const body = response.body;
    expect(body).not.toContain('<style>');
  });

  it('HTML contains no on* event attributes', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/workspace',
    });
    const body = response.body;
    // Check for common on* attributes
    expect(body).not.toMatch(/\s+on[a-z][a-z0-9]*\s*=/i);
  });

  it('HTML contains no inline style="..." attributes', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/workspace',
    });
    const body = response.body;
    // Check for style="..." attributes
    expect(body).not.toMatch(/style\s*=/);
  });

  it('HTML references /workspace/assets/workspace.css', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/workspace',
    });
    expect(response.body).toContain('/workspace/assets/workspace.css');
  });

  it('HTML references /workspace/assets/workspace.js', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/workspace',
    });
    expect(response.body).toContain('/workspace/assets/workspace.js');
  });

  it('HTML contains zero embedded repo/workspace data', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/workspace',
    });
    const body = response.body;
    // Should not contain any JSON data or repo names
    expect(body).not.toContain('schemaVersion');
    expect(body).not.toContain('generatedAt');
    expect(body).not.toContain('repositories');
    expect(body).not.toContain('organization');
  });

  it('GET /workspace/assets/workspace.css returns 200 text/css', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/workspace/assets/workspace.css',
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/css');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['content-security-policy']).toBe("default-src 'self'");
    expect(response.body.length).toBeGreaterThan(100); // Has substantial CSS
  });

  it('GET /workspace/assets/workspace.js returns 200 application/javascript', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/workspace/assets/workspace.js',
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('application/javascript');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['content-security-policy']).toBe("default-src 'self'");
    expect(response.body.length).toBeGreaterThan(100); // Has substantial JS
  });

  it('CSP header is present on all workspace UI routes', async () => {
    const routes = [
      '/workspace',
      '/workspace/assets/workspace.css',
      '/workspace/assets/workspace.js',
    ];

    for (const route of routes) {
      const response = await app.inject({ method: 'GET', url: route });
      const csp = response.headers['content-security-policy'];
      expect(csp).toBe("default-src 'self'");
    }
  });
});