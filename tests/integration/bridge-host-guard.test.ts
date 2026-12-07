import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { buildServer } from '../../dashboard/bridge/src/index.js';

/** Sends a raw HTTP request so the Host header can be controlled or omitted. */
function rawRequest(port: number, payload: string): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = '';
    const socket = net.connect(port, '127.0.0.1', () => {
      socket.write(payload);
    });
    socket.on('data', (chunk: Buffer) => {
      data += chunk.toString('utf8');
    });
    socket.on('end', () => {
      resolve(data);
    });
    socket.on('error', reject);
  });
}

describe('Dashboard bridge Host-header protection', () => {
  let tmpDir: string;
  let memoryDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-host-'));
    memoryDir = path.join(tmpDir, '.agent-memory');
    fs.mkdirSync(memoryDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('accepts loopback Host headers (127.0.0.1, localhost and IPv6 [::1])', async () => {
    const { fastify, storage } = buildServer(memoryDir);
    try {
      for (const host of ['127.0.0.1:4321', 'localhost:4321', '[::1]:4321']) {
        const res = await fastify.inject({ method: 'GET', url: '/api/stats', headers: { host } });
        expect(res.statusCode, host).toBe(200);
      }
    } finally {
      await fastify.close();
      storage.close();
    }
  });

  it('rejects forged Host headers with 403', async () => {
    const { fastify, storage } = buildServer(memoryDir);
    try {
      const forged = [
        'evil.test',
        'evil.test:4321',
        '127.0.0.1.evil.test:4321',
        'localhost.evil.test',
        '0.0.0.0:4321',
      ];
      for (const host of forged) {
        const res = await fastify.inject({ method: 'GET', url: '/api/stats', headers: { host } });
        expect(res.statusCode, host).toBe(403);
        expect(res.body).toContain('Forbidden host');
      }
    } finally {
      await fastify.close();
      storage.close();
    }
  });

  it('rejects a request with no Host header and serves a normal one on a real socket', async () => {
    const { fastify, storage } = buildServer(memoryDir);
    try {
      await fastify.listen({ port: 0, host: '127.0.0.1' });
      const address = fastify.server.address() as net.AddressInfo;

      const noHost = await rawRequest(address.port, 'GET /api/stats HTTP/1.0\r\n\r\n');
      expect(noHost).toMatch(/^HTTP\/1\.[01] 403/);

      const withHost = await rawRequest(
        address.port,
        'GET /api/stats HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n',
      );
      expect(withHost).toMatch(/^HTTP\/1\.[01] 200/);
    } finally {
      await fastify.close();
      storage.close();
    }
  });
});
