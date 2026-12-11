// SPDX-FileCopyrightText: 2026 Prasanna Sai S and CoMemor contributors
//
// SPDX-License-Identifier: GPL-3.0-only

/**
 * Integration tests for Dashboard Bridge static asset serving, SPA fallback,
 * API routing precedence, and missing-asset 404 behavior.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildServer, listenWithFallback } from '../../dashboard/bridge/src/index.js';

describe('Dashboard Bridge Static Asset Serving & SPA Routing', () => {
  let tmpDir: string;
  let memoryDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-static-'));
    memoryDir = path.join(tmpDir, '.agent-memory');
    fs.mkdirSync(memoryDir, { recursive: true });
  });

  afterEach(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it('serves index.html with no-store, real JS/CSS assets with proper MIME types, 404 for missing assets, and SPA/API routes', async () => {
    const { fastify, storage } = buildServer(memoryDir);
    try {
      const rootRes = await fastify.inject({ method: 'GET', url: '/' });
      expect(rootRes.statusCode).toBe(200);
      expect(rootRes.headers['content-type']).toContain('text/html');
      expect(rootRes.headers['cache-control']).toBe('no-store');
      expect(rootRes.body).toContain('<div id="root"></div>');

      const jsMatch = /src="([^"]+\.js)"/.exec(rootRes.body);
      const cssMatch = /href="([^"]+\.css)"/.exec(rootRes.body);
      expect(jsMatch?.[1]).toBeTruthy();
      expect(cssMatch?.[1]).toBeTruthy();

      const jsRes = await fastify.inject({ method: 'GET', url: jsMatch![1]! });
      expect(jsRes.statusCode).toBe(200);
      expect(jsRes.headers['content-type']).toContain('javascript');

      const cssRes = await fastify.inject({ method: 'GET', url: cssMatch![1]! });
      expect(cssRes.statusCode).toBe(200);
      expect(cssRes.headers['content-type']).toContain('text/css');

      // Missing hashed asset must return 404 (never 200 text/html SPA fallback)
      const missingJs = await fastify.inject({
        method: 'GET',
        url: '/assets/nonexistent-chunk-12345.js',
      });
      expect(missingJs.statusCode).toBe(404);
      expect(missingJs.headers['content-type']).toContain('application/json');

      const missingPng = await fastify.inject({
        method: 'GET',
        url: '/nonexistent-icon.png',
      });
      expect(missingPng.statusCode).toBe(404);

      // Extensionless UI route hits SPA fallback with no-store
      const overviewRes = await fastify.inject({ method: 'GET', url: '/overview' });
      expect(overviewRes.statusCode).toBe(200);
      expect(overviewRes.headers['content-type']).toContain('text/html');
      expect(overviewRes.headers['cache-control']).toBe('no-store');

      // Explicit /approvals route stays prioritized over static wildcard for JSON clients
      const approvalsJson = await fastify.inject({
        method: 'GET',
        url: '/approvals',
        headers: { accept: 'application/json' },
      });
      expect(approvalsJson.statusCode).toBe(200);
      expect(JSON.parse(approvalsJson.body)).toEqual([]);

      const approvalsHtml = await fastify.inject({
        method: 'GET',
        url: '/approvals',
        headers: { accept: 'text/html' },
      });
      expect(approvalsHtml.statusCode).toBe(200);
      expect(approvalsHtml.headers['content-type']).toContain('text/html');

      const healthRes = await fastify.inject({ method: 'GET', url: '/api/health' });
      expect(healthRes.statusCode).toBe(200);
      const healthJson = JSON.parse(healthRes.body) as {
        service: string;
        status: string;
        frontendBuilt: boolean;
        version: string;
      };
      expect(healthJson.service).toBe('comemor-dashboard');
      expect(healthJson.status).toBe('ok');
      expect(healthJson.frontendBuilt).toBe(true);
      expect(healthJson.version).toBeTruthy();

      const missingApi = await fastify.inject({ method: 'GET', url: '/api/does-not-exist' });
      expect(missingApi.statusCode).toBe(404);
    } finally {
      await fastify.close();
      storage.close();
    }
  }, 15000);

  it('listenWithFallback skips EACCES and EADDRINUSE ports when autoPort is enabled', async () => {
    const attempts: number[] = [];
    const fakeFastify = {
      listen: ({ port }: { port: number; host: string }) => {
        attempts.push(port);
        if (port === 4321) {
          return Promise.reject(Object.assign(new Error('in use'), { code: 'EADDRINUSE' }));
        }
        if (port === 4322) {
          return Promise.reject(Object.assign(new Error('permission denied'), { code: 'EACCES' }));
        }
        return Promise.resolve(`http://127.0.0.1:${String(port)}`);
      },
      server: {
        address: () => ({ port: 4323, address: '127.0.0.1', family: 'IPv4' }),
      },
    } as unknown as ReturnType<typeof buildServer>['fastify'];

    const result = await listenWithFallback(fakeFastify, '127.0.0.1', 4321, true);
    expect(attempts).toEqual([4321, 4322, 4323]);
    expect(result).toEqual({ address: 'http://127.0.0.1:4323', port: 4323 });
  });

  it('listenWithFallback rethrows EACCES when autoPort is disabled', async () => {
    const fakeFastify = {
      listen: () =>
        Promise.reject(Object.assign(new Error('permission denied'), { code: 'EACCES' })),
      server: { address: () => null },
    } as unknown as ReturnType<typeof buildServer>['fastify'];

    await expect(listenWithFallback(fakeFastify, '127.0.0.1', 4321, false)).rejects.toThrow(
      'permission denied',
    );
  });

  it('validates /api/records pagination params and rejects unknown or already-resolved approval IDs', async () => {
    fs.writeFileSync(
      path.join(memoryDir, 'approvals-pending.jsonl'),
      JSON.stringify({
        approvalId: 'appr_http_1',
        createdAt: new Date().toISOString(),
        requestedCommand: 'npm test',
        recordId: null,
        risk: { level: 'low', reasons: ['ok'] },
        reason: 'HTTP approval test',
        status: 'pending',
      }) + '\n',
      'utf8',
    );

    const { fastify, storage } = buildServer(memoryDir);
    try {
      const badQueryRes = await fastify.inject({
        method: 'GET',
        url: '/api/records?limit=notanumber&offset=-5',
      });
      expect(badQueryRes.statusCode).toBe(200);

      const missingApprovalRes = await fastify.inject({
        method: 'POST',
        url: '/api/approvals/appr_does_not_exist/decision',
        payload: { decision: 'approve' },
      });
      expect(missingApprovalRes.statusCode).toBe(404);

      const validApprovalRes = await fastify.inject({
        method: 'POST',
        url: '/api/approvals/appr_http_1/decision',
        payload: { decision: 'approve', operatorNotes: 'looks good' },
      });
      expect(validApprovalRes.statusCode).toBe(200);

      const duplicateApprovalRes = await fastify.inject({
        method: 'POST',
        url: '/api/approvals/appr_http_1/decision',
        payload: { decision: 'deny' },
      });
      expect(duplicateApprovalRes.statusCode).toBe(404);
    } finally {
      await fastify.close();
      storage.close();
    }
  });
});
