// SPDX-FileCopyrightText: 2026 Prasanna Sai S
//
// SPDX-License-Identifier: GPL-3.0-only

/**
 * Security regression & integration tests for the CoMemor Team Cloud waitlist Worker and web assets.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

interface RateLimiterBinding {
  limit(opts: { key: string }): Promise<{ success: boolean }>;
}

interface WaitlistWorkerModule {
  default: {
    fetch(request: Request, env: unknown): Promise<Response>;
  };
  normalizeEmailForDedup(email: string): string;
}

const ROOT = path.resolve('.');
const workerUrl = pathToFileURL(path.join(ROOT, 'cloudflare/waitlist-worker.js')).href;
const workerModule = (await import(workerUrl)) as WaitlistWorkerModule;
const worker = workerModule.default;
const { normalizeEmailForDedup } = workerModule;

const LOOPS_API_URL = 'https://app.loops.so/api/v1/contacts/create';
const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TEST_LIST_ID = 'cmwtlmnt009jx0j4l39fe3jum';

function createInMemoryRateLimiter(maxRequests: number): RateLimiterBinding {
  const counts = new Map<string, number>();
  return {
    limit({ key }: { key: string }): Promise<{ success: boolean }> {
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      return Promise.resolve({ success: next <= maxRequests });
    },
  };
}

function createEnv(overrides: Record<string, unknown> = {}) {
  return {
    LOOPS_API_KEY: 'loops_test_secret_key',
    LOOPS_WAITLIST_LIST_ID: TEST_LIST_ID,
    TURNSTILE_SITE_KEY: 'turnstile_test_site_key',
    TURNSTILE_SECRET_KEY: 'turnstile_test_secret_key',
    WAITLIST_ENABLED: 'true',
    WAITLIST_IP_LIMITER: createInMemoryRateLimiter(5),
    WAITLIST_EMAIL_LIMITER: createInMemoryRateLimiter(2),
    ASSETS: {
      fetch: vi.fn((req: Request) => {
        const u = new URL(req.url);
        return Promise.resolve(new Response(`asset:${u.pathname}`, { status: 200 }));
      }),
    },
    ...overrides,
  };
}

function validPayload(overrides: Record<string, unknown> = {}) {
  return {
    firstName: 'Jane',
    lastName: 'Doe',
    email: 'jane.doe@validcompany.io',
    teamSize: '6-20 engineers',
    primaryHost: 'Cursor',
    website: '',
    'cf-turnstile-response': 'valid-turnstile-token',
    ...overrides,
  };
}

function makePostRequest(
  body: unknown,
  headers: Record<string, string> = {},
  url = 'https://comemor.tech/api/waitlist',
): Request {
  const isRawString = typeof body === 'string';
  return new Request(url, {
    method: 'POST',
    headers: {
      Origin: 'https://comemor.tech',
      'Sec-Fetch-Site': 'same-origin',
      'Content-Type': 'application/json',
      'CF-Connecting-IP': '203.0.113.10',
      ...headers,
    },
    body: isRawString ? body : JSON.stringify(body),
  });
}

function mockTurnstileAndLoops(options?: {
  turnstileSuccess?: boolean;
  turnstileHostname?: string;
  loopsStatus?: number;
  loopsBody?: Record<string, unknown>;
}) {
  const captured = {
    turnstileCalls: 0,
    loopsCalls: 0,
    turnstileBody: '',
    loopsUrl: '',
    loopsAuth: '',
    loopsPayload: null as Record<string, unknown> | null,
  };

  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const targetUrl =
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

    if (targetUrl === TURNSTILE_VERIFY_URL) {
      captured.turnstileCalls += 1;
      captured.turnstileBody = typeof init?.body === 'string' ? init.body : '';
      return new Response(
        JSON.stringify({
          success: options?.turnstileSuccess ?? true,
          hostname: options?.turnstileHostname ?? 'comemor.tech',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (targetUrl === LOOPS_API_URL) {
      captured.loopsCalls += 1;
      captured.loopsUrl = targetUrl;
      const reqHeaders = new Headers(init?.headers);
      captured.loopsAuth = reqHeaders.get('Authorization') ?? '';
      captured.loopsPayload = JSON.parse(typeof init?.body === 'string' ? init.body : '{}');
      return new Response(
        JSON.stringify(options?.loopsBody ?? { success: true, id: 'contact_test_1' }),
        {
          status: options?.loopsStatus ?? 200,
          headers: { 'Content-Type': 'application/json' },
        },
      );
    }

    return Promise.reject(new Error(`Unexpected fetch URL: ${targetUrl}`));
  });

  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, captured };
}

describe('normalizeEmailForDedup', () => {
  it('lowercases, trims, strips +tags, and normalizes gmail/googlemail addresses', () => {
    expect(normalizeEmailForDedup('  Probe+875393@ValidCompany.IO ')).toBe('probe@validcompany.io');
    expect(normalizeEmailForDedup('j.o.h.n+tag1@gmail.com')).toBe('john@gmail.com');
    expect(normalizeEmailForDedup('j.o.h.n+tag2@googlemail.com')).toBe('john@gmail.com');
    expect(normalizeEmailForDedup('first.last+work@company.io')).toBe('first.last@company.io');
  });
});

describe('Team Cloud Waitlist Worker — Security Hardening & Regression Tests', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns 503 immediately when WAITLIST_ENABLED is "false" without calling Turnstile or Loops', async () => {
    const { fetchMock } = mockTurnstileAndLoops();
    const env = createEnv({ WAITLIST_ENABLED: 'false' });

    const res = await worker.fetch(makePostRequest(validPayload()), env);
    expect(res.status).toBe(503);
    const json = (await res.json()) as { ok: boolean; error: string };
    expect(json).toEqual({ ok: false, error: 'Waitlist is temporarily paused.' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects CRLF / header injection in primaryHost with 400', async () => {
    const { fetchMock } = mockTurnstileAndLoops();
    const res = await worker.fetch(
      makePostRequest(validPayload({ primaryHost: 'x.com\r\nX-Injected: 1' })),
      createEnv(),
    );
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['newline in firstName', { firstName: 'Jane\nDoe' }],
    ['null byte in lastName', { lastName: 'Doe\0Admin' }],
    ['trailing CRLF in email', { email: 'jane@validcompany.io\r\n' }],
    ['DEL control char in company', { company: 'Acme\x7FInc' }],
    ['tab control char in company', { company: 'Acme\tInc' }],
  ])('rejects ASCII control characters (%s) with 400', async (_label, override) => {
    const { fetchMock } = mockTurnstileAndLoops();
    const res = await worker.fetch(makePostRequest(validPayload(override)), createEnv());
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    'a@b.c-d',
    'probe1@example.com',
    'user@sub.example.org',
    'user@example.net',
    'user@foo.example',
    'user@foo.test',
    'user@foo.invalid',
    'user@foo.localhost',
    'user@mailinator.com',
    'user@b..com',
    'user..name@validcompany.io',
    'user@validcompany',
    'user@validcompany.123',
    '+tag@validcompany.io',
  ])('rejects invalid, reserved, or disposable email %s with 400', async (badEmail) => {
    const { fetchMock } = mockTurnstileAndLoops();
    const res = await worker.fetch(makePostRequest(validPayload({ email: badEmail })), createEnv());
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['x', 'a.b.c-d', 'foo.test', 'example.com', 'ftp://company.io', 'https://u:p@co.io'])(
    'rejects invalid primaryHost %s with 400',
    async (badHost) => {
      const { fetchMock } = mockTurnstileAndLoops();
      const res = await worker.fetch(
        makePostRequest(validPayload({ primaryHost: badHost })),
        createEnv(),
      );
      expect(res.status).toBe(400);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('rejects unknown/unexpected fields, non-allowlisted teamSize, and oversized fields with 400', async () => {
    const { fetchMock } = mockTurnstileAndLoops();
    const env = createEnv();

    const extraFieldRes = await worker.fetch(
      makePostRequest(validPayload({ userGroup: 'team-cloud-waitlist' })),
      env,
    );
    expect(extraFieldRes.status).toBe(400);

    const protoFieldRes = await worker.fetch(
      makePostRequest('{"firstName":"Jane","lastName":"Doe","__proto__":{"admin":true}}'),
      createEnv(),
    );
    expect(protoFieldRes.status).toBe(400);

    const badTeamRes = await worker.fetch(
      makePostRequest(validPayload({ teamSize: '9999 engineers' })),
      createEnv(),
    );
    expect(badTeamRes.status).toBe(400);

    const longFirstNameRes = await worker.fetch(
      makePostRequest(validPayload({ firstName: 'A'.repeat(81) })),
      createEnv(),
    );
    expect(longFirstNameRes.status).toBe(400);

    const longCompanyRes = await worker.fetch(
      makePostRequest(validPayload({ company: 'C'.repeat(121) })),
      createEnv(),
    );
    expect(longCompanyRes.status).toBe(400);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('enforces Content-Type: application/json (415) and 4 KB body size limit (413)', async () => {
    const { fetchMock } = mockTurnstileAndLoops();

    const formRes = await worker.fetch(
      makePostRequest('email=jane@validcompany.io', {
        'Content-Type': 'application/x-www-form-urlencoded',
      }),
      createEnv(),
    );
    expect(formRes.status).toBe(415);

    const oversized = JSON.stringify(validPayload({ company: 'X'.repeat(4200) }));
    const bigRes = await worker.fetch(makePostRequest(oversized), createEnv());
    expect(bigRes.status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns 403 when Turnstile token is missing, invalid, or hostname mismatches', async () => {
    const env = createEnv();

    const { fetchMock: missingFetch } = mockTurnstileAndLoops();
    const missingRes = await worker.fetch(
      makePostRequest(validPayload({ 'cf-turnstile-response': '' })),
      env,
    );
    expect(missingRes.status).toBe(403);
    expect(missingFetch).not.toHaveBeenCalled();

    const { captured: failedCaptured } = mockTurnstileAndLoops({ turnstileSuccess: false });
    const invalidRes = await worker.fetch(
      makePostRequest(validPayload({ 'cf-turnstile-response': 'bad-token' })),
      createEnv(),
    );
    expect(invalidRes.status).toBe(403);
    expect(failedCaptured.turnstileCalls).toBe(1);
    expect(failedCaptured.loopsCalls).toBe(0);

    const { captured: wrongHostCaptured } = mockTurnstileAndLoops({
      turnstileSuccess: true,
      turnstileHostname: 'evil.attacker.com',
    });
    const wrongHostRes = await worker.fetch(makePostRequest(validPayload()), createEnv());
    expect(wrongHostRes.status).toBe(403);
    expect(wrongHostCaptured.loopsCalls).toBe(0);

    // Production endpoint must reject localhost Turnstile hostname too.
    const { captured: prodLocalhostCaptured } = mockTurnstileAndLoops({
      turnstileSuccess: true,
      turnstileHostname: 'localhost',
    });
    const prodLocalhostRes = await worker.fetch(makePostRequest(validPayload()), createEnv());
    expect(prodLocalhostRes.status).toBe(403);
    expect(prodLocalhostCaptured.loopsCalls).toBe(0);
  });

  it('enforces Origin, Sec-Fetch-Site, and strict CORS preflight', async () => {
    const { fetchMock } = mockTurnstileAndLoops();
    const env = createEnv();

    const noOriginRes = await worker.fetch(
      new Request('https://comemor.tech/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validPayload()),
      }),
      env,
    );
    expect(noOriginRes.status).toBe(403);

    const badOriginRes = await worker.fetch(
      makePostRequest(validPayload(), { Origin: 'https://evil.example' }),
      env,
    );
    expect(badOriginRes.status).toBe(403);

    // Production rejects spoofed localhost Origin.
    const spoofedLocalRes = await worker.fetch(
      makePostRequest(validPayload(), { Origin: 'http://localhost:3000' }),
      env,
    );
    expect(spoofedLocalRes.status).toBe(403);

    const crossSiteRes = await worker.fetch(
      makePostRequest(validPayload(), { 'Sec-Fetch-Site': 'cross-site' }),
      env,
    );
    expect(crossSiteRes.status).toBe(403);

    const preflightOk = await worker.fetch(
      new Request('https://comemor.tech/api/waitlist', {
        method: 'OPTIONS',
        headers: { Origin: 'https://comemor.tech', 'Sec-Fetch-Site': 'same-origin' },
      }),
      env,
    );
    expect(preflightOk.status).toBe(204);
    expect(preflightOk.headers.get('Access-Control-Allow-Origin')).toBe('https://comemor.tech');

    const preflightBad = await worker.fetch(
      new Request('https://comemor.tech/api/waitlist', {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example' },
      }),
      env,
    );
    expect(preflightBad.status).toBe(403);
    expect(preflightBad.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns 429 with Retry-After when bursting past the per-IP rate limit (5/60s)', async () => {
    const { captured } = mockTurnstileAndLoops();
    const env = createEnv();

    for (let i = 1; i <= 5; i += 1) {
      const res = await worker.fetch(
        makePostRequest(validPayload({ email: `dev${i}@validcompany.io` }), {
          'CF-Connecting-IP': '198.51.100.42',
        }),
        env,
      );
      expect(res.status).toBe(200);
    }

    const blocked = await worker.fetch(
      makePostRequest(validPayload({ email: 'dev6@validcompany.io' }), {
        'CF-Connecting-IP': '198.51.100.42',
      }),
      env,
    );
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('Retry-After')).toBe('60');
    expect(captured.loopsCalls).toBe(5);
  });

  it('rate-limits plus-addressing variants via normalized email dedup key (2/60s)', async () => {
    const { captured } = mockTurnstileAndLoops();
    const env = createEnv();

    const r1 = await worker.fetch(
      makePostRequest(validPayload({ email: 'user+1@validcompany.io' }), {
        'CF-Connecting-IP': '198.51.100.1',
      }),
      env,
    );
    const r2 = await worker.fetch(
      makePostRequest(validPayload({ email: 'user+2@validcompany.io' }), {
        'CF-Connecting-IP': '198.51.100.2',
      }),
      env,
    );
    const r3 = await worker.fetch(
      makePostRequest(validPayload({ email: 'user+3@validcompany.io' }), {
        'CF-Connecting-IP': '198.51.100.3',
      }),
      env,
    );

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
    expect(r3.headers.get('Retry-After')).toBe('60');
    expect(captured.loopsCalls).toBe(2);
  });

  it('forwards sanitized JSON payload to Loops API v1 with Bearer auth and mailingLists map', async () => {
    const { captured } = mockTurnstileAndLoops();
    const env = createEnv();

    const res = await worker.fetch(
      makePostRequest(
        validPayload({
          firstName: '  Jane ',
          lastName: ' Doe ',
          email: 'Jane.Doe+Team@ValidCompany.IO ',
          company: '  Acme Engineering ',
          teamSize: '6-20',
          primaryHost: 'https://App.ValidCompany.IO/dashboard',
        }),
      ),
      env,
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; message: string };
    expect(body).toEqual({ ok: true, message: "You're on the waitlist." });
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://comemor.tech');

    expect(captured.turnstileCalls).toBe(1);
    const verifyParams = new URLSearchParams(captured.turnstileBody);
    expect(verifyParams.get('secret')).toBe(env.TURNSTILE_SECRET_KEY);
    expect(verifyParams.get('response')).toBe('valid-turnstile-token');
    expect(verifyParams.get('remoteip')).toBe('203.0.113.10');

    expect(captured.loopsUrl).toBe(LOOPS_API_URL);
    expect(captured.loopsAuth).toBe(`Bearer ${env.LOOPS_API_KEY}`);
    expect(captured.loopsPayload).toEqual({
      email: 'jane.doe+team@validcompany.io',
      firstName: 'Jane',
      lastName: 'Doe',
      company: 'Acme Engineering',
      primaryHost: 'app.validcompany.io',
      teamSize: '6-20',
      source: 'waitlist-worker',
      mailingLists: { [TEST_LIST_ID]: true },
    });
  });

  it('handles Loops 409 Conflict with uniform 200 response', async () => {
    mockTurnstileAndLoops({
      loopsStatus: 409,
      loopsBody: { success: false, message: 'Email already in audience' },
    });

    const res = await worker.fetch(makePostRequest(validPayload()), createEnv());
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; message: string };
    expect(json).toEqual({ ok: true, message: "You're on the waitlist." });
  });

  it('allows localhost origin and Turnstile hostname only on local dev requests', async () => {
    mockTurnstileAndLoops({ turnstileSuccess: true, turnstileHostname: 'localhost' });
    const req = makePostRequest(
      validPayload(),
      { Origin: 'http://localhost:8787' },
      'http://localhost:8787/api/waitlist',
    );
    const res = await worker.fetch(req, createEnv());
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:8787');
  });

  it('short-circuits honeypot submissions silently without calling Turnstile or Loops', async () => {
    const { fetchMock } = mockTurnstileAndLoops();
    const res = await worker.fetch(
      makePostRequest(validPayload({ website: 'https://spam.biz' })),
      createEnv(),
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; message: string };
    expect(json).toEqual({ ok: true, message: "You're on the waitlist." });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('exposes public Turnstile config and pause state on GET /api/waitlist/config', async () => {
    const req = new Request('https://comemor.tech/api/waitlist/config', {
      method: 'GET',
      headers: { Origin: 'https://comemor.tech', 'Sec-Fetch-Site': 'same-origin' },
    });
    const res = await worker.fetch(req, createEnv({ WAITLIST_ENABLED: 'false' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.json()).toEqual({
      ok: true,
      enabled: false,
      turnstileSiteKey: 'turnstile_test_site_key',
    });
  });

  it.each(['/waitlist', '/waitlist/', '/team-cloud', '/team-cloud/'])(
    'serves /waitlist.html with Turnstile-compatible security headers for %s',
    async (routePath) => {
      const env = createEnv();
      const req = new Request(`https://comemor.tech${routePath}`, { method: 'GET' });
      const res = await worker.fetch(req, env);

      expect(res.status).toBe(200);
      expect(await res.text()).toBe('asset:/waitlist.html');
      expect(res.headers.get('X-Frame-Options')).toBe('DENY');
      expect(res.headers.get('Strict-Transport-Security')).toContain('max-age=31536000');
      const csp = res.headers.get('Content-Security-Policy') ?? '';
      expect(csp).toContain("script-src 'self' https://challenges.cloudflare.com");
      expect(csp).toContain("frame-src 'self' https://challenges.cloudflare.com");
      expect(env.ASSETS.fetch).toHaveBeenCalledTimes(1);
    },
  );

  it('web pages and client scripts remove public Loops form URLs and integrate Turnstile cleanly', () => {
    const indexHtml = fs.readFileSync(path.join(ROOT, 'web/index.html'), 'utf8');
    const waitlistHtml = fs.readFileSync(path.join(ROOT, 'web/waitlist.html'), 'utf8');
    const mainJs = fs.readFileSync(path.join(ROOT, 'web/assets/main.js'), 'utf8');
    const homeJs = fs.readFileSync(path.join(ROOT, 'web/assets/home.js'), 'utf8');
    const headersFile = fs.readFileSync(path.join(ROOT, 'web/_headers'), 'utf8');

    for (const content of [indexHtml, waitlistHtml, mainJs, homeJs]) {
      expect(content).not.toContain('cmwrjx8jv0f3d0j1ewvioudnk');
      expect(content).not.toContain('app.loops.so/api/newsletter-form');
    }

    for (const html of [indexHtml, waitlistHtml]) {
      expect(html).toContain('id="wlForm"');
      expect(html).toContain('id="wlFirstName"');
      expect(html).toContain('id="wlLastName"');
      expect(html).toContain('maxlength="80"');
      expect(html).toContain('id="wlEmail"');
      expect(html).toContain('id="wlTeam"');
      expect(html).toContain('id="wlHost"');
      expect(html).toContain('id="wlHp"');
      expect(html).toContain('id="wlTurnstile"');
      expect(html).toContain(
        'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit',
      );
      const scriptTags = [...html.matchAll(/<script\b([^>]*)>/gi)];
      for (const m of scriptTags) {
        const attrs = m[1] ?? '';
        expect(
          /\bsrc=/.test(attrs) || /type=["']application\/ld\+json["']/i.test(attrs),
          `Unexpected inline script tag found: ${m[0]}`,
        ).toBe(true);
      }
    }

    for (const js of [mainJs, homeJs]) {
      expect(js).toContain("'cf-turnstile-response'");
      expect(js).toContain("'application/json'");
      expect(js).toContain('/api/waitlist/config');
      expect(js).not.toContain('userGroup');
    }

    expect(headersFile).toContain("script-src 'self' https://challenges.cloudflare.com");
    expect(headersFile).toContain("frame-src 'self' https://challenges.cloudflare.com");
    expect(indexHtml).toContain('id="pricing"');
    expect(indexHtml).toContain('id="team-cloud-waitlist"');
    expect(indexHtml).toContain('https://github.com/CoMemor/CoMemor/issues');
    expect(mainJs).toContain('#team-cloud-waitlist');
  });
});
