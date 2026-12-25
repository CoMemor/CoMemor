// SPDX-FileCopyrightText: 2026 Prasanna Sai S
//
// SPDX-License-Identifier: GPL-3.0-only

const ALLOWED_ORIGINS = new Set(['https://comemor.tech', 'https://www.comemor.tech']);
const ALLOWED_TURNSTILE_HOSTNAMES = new Set(['comemor.tech', 'www.comemor.tech']);

const LOOPS_CREATE_CONTACT_URL = 'https://app.loops.so/api/v1/contacts/create';
const TURNSTILE_SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const DEFAULT_LOOPS_WAITLIST_LIST_ID = 'cmwtlmnt009jx0j4l39fe3jum';

const MAX_BODY_BYTES = 4096;
const MAX_EMAIL_LENGTH = 254;
const MAX_LOCAL_PART_LENGTH = 64;
const MAX_HOST_LENGTH = 253;
const MAX_NAME_LENGTH = 80;
const MAX_COMPANY_LENGTH = 120;
const MAX_TURNSTILE_TOKEN_LENGTH = 2048;
const RATE_LIMIT_WINDOW_SECONDS = 60;
const UPSTREAM_TIMEOUT_MS = 10000;

const UNIFORM_SUCCESS_MESSAGE = "You're on the waitlist.";

const CONTROL_CHAR_RE = /[\x00-\x1F\x7F]/;
const NON_PRINTABLE_RE = /[\x00-\x1F\x7F\p{C}\u2028\u2029]/u;
const EMAIL_LOCAL_RE = /^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+$/;
const FQDN_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const TLD_RE = /^[a-z]{2,63}$/;
const IP_RE = /^[0-9a-fA-F:.]{3,45}$/;
const SAFE_LIST_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

const RESERVED_DOMAINS = new Set(['example.com', 'example.org', 'example.net']);
const RESERVED_TLDS = new Set([
  'example',
  'test',
  'invalid',
  'localhost',
  'local',
  'onion',
  'internal',
  'arpa',
]);

const DISPOSABLE_DOMAINS = new Set([
  '10minutemail.com',
  '10minutemail.net',
  'burnermail.io',
  'crazymailing.com',
  'dispostable.com',
  'emailondeck.com',
  'fakeinbox.com',
  'getairmail.com',
  'getnada.com',
  'grr.la',
  'guerrillamail.biz',
  'guerrillamail.com',
  'guerrillamail.de',
  'guerrillamail.info',
  'guerrillamail.net',
  'guerrillamail.org',
  'inboxbear.com',
  'mailcatch.com',
  'maildrop.cc',
  'mailinator.com',
  'mailnesia.com',
  'mailtemp.info',
  'mintemail.com',
  'mohmal.com',
  'mytemp.email',
  'nada.email',
  'sharklasers.com',
  'spamgourmet.com',
  'temp-mail.io',
  'temp-mail.org',
  'tempail.com',
  'tempinbox.com',
  'tempmail.com',
  'tempmail.net',
  'throwaway.email',
  'throwawaymail.com',
  'tmpmail.net',
  'tmpmail.org',
  'trashmail.com',
  'trashmail.me',
  'trashmail.net',
  'yopmail.com',
  'yopmail.fr',
  'yopmail.net',
]);

// Exact union of <select> option values from web/index.html and web/waitlist.html.
const ALLOWED_TEAM_SIZES = new Set([
  '1',
  '2-5',
  '6-20',
  '21-100',
  '100+',
  '1-5 engineers',
  '6-20 engineers',
  '21-50 engineers',
  '50+ engineers',
]);

// Exact union of <select> option values from web/index.html and web/waitlist.html.
const ALLOWED_PRIMARY_HOSTS = new Set([
  'antigravity',
  'claude',
  'cursor',
  'windsurf',
  'vscode',
  'other',
  'Cursor',
  'Claude Code',
  'Claude Desktop',
  'VS Code / Copilot',
  'Windsurf',
  'Google Antigravity',
  'Other MCP Client',
]);

const ALLOWED_BODY_KEYS = new Set([
  'firstName',
  'lastName',
  'email',
  'company',
  'primaryHost',
  'teamSize',
  'website',
  'cf-turnstile-response',
]);

const SECURITY_HEADERS = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' https://challenges.cloudflare.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data:",
    "connect-src 'self' https://api.github.com https://challenges.cloudflare.com",
    "frame-src 'self' https://challenges.cloudflare.com",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    'upgrade-insecure-requests',
  ].join('; '),
  'Cross-Origin-Opener-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'document-domain=(), geolocation=(), camera=(), microphone=()',
};

function withSecurityHeaders(response, extraHeaders = null) {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(k)) headers.set(k, v);
  }
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      headers.set(k, v);
    }
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonResponse(body, status, extraHeaders = null) {
  return withSecurityHeaders(Response.json(body, { status }), {
    'Cache-Control': 'no-store',
    ...(extraHeaders || {}),
  });
}

function isWaitlistEnabled(env) {
  return String(env?.WAITLIST_ENABLED ?? 'true').trim().toLowerCase() !== 'false';
}

function isLocalDevRequest(url, env) {
  if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
    return true;
  }
  return String(env?.ALLOW_LOCALHOST ?? '').trim().toLowerCase() === 'true';
}

function resolveAllowedOrigin(originHeader, url, env) {
  if (!originHeader || CONTROL_CHAR_RE.test(originHeader)) return null;
  let parsed;
  try {
    parsed = new URL(originHeader);
  } catch {
    return null;
  }
  if (ALLOWED_ORIGINS.has(parsed.origin)) {
    return parsed.origin;
  }
  if (
    isLocalDevRequest(url, env) &&
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
  ) {
    return parsed.origin;
  }
  return null;
}

function buildCorsHeaders(allowedOrigin) {
  if (!allowedOrigin) return {};
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    Vary: 'Origin',
  };
}

function isAllowedFetchSite(secFetchSite) {
  if (!secFetchSite) return true;
  if (CONTROL_CHAR_RE.test(secFetchSite)) return false;
  const normalized = secFetchSite.trim().toLowerCase();
  return normalized === 'same-origin' || normalized === 'same-site';
}

function isAllowedTurnstileHostname(hostname, url, env) {
  if (typeof hostname !== 'string' || !hostname || CONTROL_CHAR_RE.test(hostname)) {
    return false;
  }
  const normalized = hostname.trim().toLowerCase();
  if (ALLOWED_TURNSTILE_HOSTNAMES.has(normalized)) {
    return true;
  }
  if (isLocalDevRequest(url, env) && (normalized === 'localhost' || normalized === '127.0.0.1')) {
    return true;
  }
  return false;
}

function isJsonContentType(contentTypeHeader) {
  if (!contentTypeHeader || CONTROL_CHAR_RE.test(contentTypeHeader)) return false;
  const mediaType = contentTypeHeader.split(';', 1)[0].trim().toLowerCase();
  return mediaType === 'application/json';
}

async function readJsonBodyWithLimit(request) {
  const clHeader = request.headers.get('content-length');
  if (clHeader !== null) {
    const trimmed = clHeader.trim();
    if (!/^\d+$/.test(trimmed)) {
      return { ok: false, status: 400, error: 'Invalid Content-Length header.' };
    }
    if (Number(trimmed) > MAX_BODY_BYTES) {
      return { ok: false, status: 413, error: 'Payload too large.' };
    }
  }

  if (!request.body) {
    return { ok: false, status: 400, error: 'Invalid request body.' };
  }

  const reader = request.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel();
        return { ok: false, status: 413, error: 'Payload too large.' };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: 'Invalid request body.' };
  }

  if (totalBytes === 0) {
    return { ok: false, status: 400, error: 'Invalid request body.' };
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(merged);
  } catch {
    return { ok: false, status: 400, error: 'Invalid UTF-8 request body.' };
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, status: 400, error: 'Invalid JSON body.' };
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, status: 400, error: 'Request body must be a JSON object.' };
  }

  return { ok: true, data: parsed };
}

function getTld(domain) {
  const lastDot = domain.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === domain.length - 1) return '';
  return domain.slice(lastDot + 1);
}

function matchesDomainSet(domain, domainSet) {
  let candidate = domain;
  while (candidate) {
    if (domainSet.has(candidate)) return true;
    const dot = candidate.indexOf('.');
    if (dot === -1) break;
    candidate = candidate.slice(dot + 1);
  }
  return false;
}

function isReservedDomain(domain) {
  const tld = getTld(domain);
  if (RESERVED_TLDS.has(tld)) return true;
  return matchesDomainSet(domain, RESERVED_DOMAINS);
}

function isValidEmail(email) {
  if (!email || email.length > MAX_EMAIL_LENGTH) return false;
  const atIdx = email.indexOf('@');
  if (atIdx <= 0 || atIdx !== email.lastIndexOf('@') || atIdx === email.length - 1) {
    return false;
  }

  const local = email.slice(0, atIdx);
  const domain = email.slice(atIdx + 1);

  if (
    local.length === 0 ||
    local.length > MAX_LOCAL_PART_LENGTH ||
    local.startsWith('.') ||
    local.endsWith('.') ||
    local.startsWith('+') ||
    local.includes('..') ||
    !EMAIL_LOCAL_RE.test(local)
  ) {
    return false;
  }

  if (domain.length > MAX_HOST_LENGTH || !FQDN_RE.test(domain)) {
    return false;
  }

  const tld = getTld(domain);
  if (!TLD_RE.test(tld)) {
    return false;
  }

  if (isReservedDomain(domain) || matchesDomainSet(domain, DISPOSABLE_DOMAINS)) {
    return false;
  }

  return true;
}

function normalizeAndValidatePrimaryHost(rawHost) {
  const trimmed = rawHost.trim();
  if (!trimmed || trimmed.length > MAX_HOST_LENGTH) {
    return { ok: false, error: 'Please provide a valid primary host.' };
  }

  if (ALLOWED_PRIMARY_HOSTS.has(trimmed)) {
    return { ok: true, value: trimmed };
  }

  let candidate = trimmed;
  if (candidate.includes('://')) {
    if (/\s/.test(candidate)) {
      return { ok: false, error: 'Please provide a valid primary host.' };
    }
    let parsedUrl;
    try {
      parsedUrl = new URL(candidate);
    } catch {
      return { ok: false, error: 'Please provide a valid primary host.' };
    }
    if (
      (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') ||
      parsedUrl.username ||
      parsedUrl.password
    ) {
      return { ok: false, error: 'Please provide a valid primary host.' };
    }
    candidate = parsedUrl.hostname;
  }

  candidate = candidate.toLowerCase();
  if (!candidate || candidate.length > MAX_HOST_LENGTH || !FQDN_RE.test(candidate)) {
    return { ok: false, error: 'Please provide a valid primary host.' };
  }

  const tld = getTld(candidate);
  if (!TLD_RE.test(tld) || isReservedDomain(candidate)) {
    return { ok: false, error: 'Please provide a valid primary host.' };
  }

  return { ok: true, value: candidate };
}

export function normalizeEmailForDedup(email) {
  const normalized = String(email || '')
    .trim()
    .toLowerCase();
  const atIdx = normalized.indexOf('@');
  if (atIdx <= 0 || atIdx === normalized.length - 1) {
    return normalized;
  }

  let local = normalized.slice(0, atIdx);
  let domain = normalized.slice(atIdx + 1);

  const plusIdx = local.indexOf('+');
  if (plusIdx !== -1) {
    local = local.slice(0, plusIdx);
  }

  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    domain = 'gmail.com';
    local = local.replace(/\./g, '');
  }

  return `${local}@${domain}`;
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (const b of bytes) {
    hex += b.toString(16).padStart(2, '0');
  }
  return hex;
}

function validatePrintableField(rawValue, label, maxLength, required) {
  if (rawValue === undefined) {
    if (required) return { ok: false, error: `Please enter a valid ${label}.` };
    return { ok: true, value: '' };
  }
  if (typeof rawValue !== 'string') {
    return { ok: false, error: `Invalid ${label}.` };
  }
  if (NON_PRINTABLE_RE.test(rawValue)) {
    return { ok: false, error: `${label} contains invalid characters.` };
  }
  const trimmed = rawValue.trim();
  if (required && !trimmed) {
    return { ok: false, error: `Please enter a valid ${label}.` };
  }
  if (trimmed.length > maxLength) {
    return { ok: false, error: `${label} must be ${maxLength} characters or fewer.` };
  }
  return { ok: true, value: trimmed };
}

function validateWaitlistBody(data) {
  const keys = Object.keys(data);
  for (const key of keys) {
    if (!ALLOWED_BODY_KEYS.has(key)) {
      return { ok: false, status: 400, error: 'Unexpected field in request body.' };
    }
    const val = data[key];
    if (val !== undefined && typeof val !== 'string') {
      return { ok: false, status: 400, error: 'All fields must be strings.' };
    }
    if (typeof val === 'string' && CONTROL_CHAR_RE.test(val)) {
      return { ok: false, status: 400, error: 'Input contains invalid control characters.' };
    }
  }

  // Honeypot short-circuit (after control-char & unknown-field rejection)
  if (typeof data.website === 'string' && data.website.trim().length > 0) {
    return { ok: true, honeypot: true };
  }

  const firstNameRes = validatePrintableField(data.firstName, 'first name', MAX_NAME_LENGTH, true);
  if (!firstNameRes.ok) return { ok: false, status: 400, error: firstNameRes.error };

  const lastNameRes = validatePrintableField(data.lastName, 'last name', MAX_NAME_LENGTH, true);
  if (!lastNameRes.ok) return { ok: false, status: 400, error: lastNameRes.error };

  const companyRes = validatePrintableField(data.company, 'company', MAX_COMPANY_LENGTH, false);
  if (!companyRes.ok) return { ok: false, status: 400, error: companyRes.error };

  if (typeof data.email !== 'string') {
    return { ok: false, status: 400, error: 'Please enter a valid email address.' };
  }
  const email = data.email.trim().toLowerCase();
  if (!isValidEmail(email)) {
    return { ok: false, status: 400, error: 'Please enter a valid email address.' };
  }

  if (typeof data.teamSize !== 'string') {
    return { ok: false, status: 400, error: 'Please select a valid team size.' };
  }
  const teamSize = data.teamSize.trim();
  if (!ALLOWED_TEAM_SIZES.has(teamSize)) {
    return { ok: false, status: 400, error: 'Please select a valid team size.' };
  }

  if (typeof data.primaryHost !== 'string') {
    return { ok: false, status: 400, error: 'Please provide a valid primary host.' };
  }
  const hostRes = normalizeAndValidatePrimaryHost(data.primaryHost);
  if (!hostRes.ok) return { ok: false, status: 400, error: hostRes.error };

  const turnstileToken =
    typeof data['cf-turnstile-response'] === 'string' ? data['cf-turnstile-response'].trim() : '';

  return {
    ok: true,
    honeypot: false,
    fields: {
      firstName: firstNameRes.value,
      lastName: lastNameRes.value,
      email,
      company: companyRes.value,
      teamSize,
      primaryHost: hostRes.value,
      turnstileToken,
    },
  };
}

async function verifyTurnstileToken(token, clientIp, url, env) {
  const form = new URLSearchParams({
    secret: env.TURNSTILE_SECRET_KEY,
    response: token,
  });
  if (clientIp && IP_RE.test(clientIp)) {
    form.set('remoteip', clientIp);
  }

  let verifyRes;
  try {
    verifyRes = await fetch(TURNSTILE_SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, status: 503, error: 'Verification service temporarily unavailable.' };
  }

  if (!verifyRes.ok) {
    return { ok: false, status: 503, error: 'Verification service temporarily unavailable.' };
  }

  let verifyData;
  try {
    verifyData = await verifyRes.json();
  } catch {
    return { ok: false, status: 503, error: 'Verification service temporarily unavailable.' };
  }

  if (
    !verifyData ||
    verifyData.success !== true ||
    !isAllowedTurnstileHostname(verifyData.hostname, url, env)
  ) {
    return {
      ok: false,
      status: 403,
      error: 'Verification failed. Please complete the security check and try again.',
    };
  }

  return { ok: true };
}

function getSafeClientIp(request) {
  const raw = (request.headers.get('CF-Connecting-IP') || '').trim();
  if (!raw || CONTROL_CHAR_RE.test(raw) || !IP_RE.test(raw)) {
    return '';
  }
  return raw;
}

async function handleWaitlistConfig(request, env, url) {
  const originHeader = request.headers.get('Origin');
  const allowedOrigin = resolveAllowedOrigin(originHeader, url, env);
  if (originHeader && !allowedOrigin) {
    return jsonResponse({ ok: false, error: 'Forbidden origin.' }, 403);
  }
  if (!isAllowedFetchSite(request.headers.get('Sec-Fetch-Site'))) {
    return jsonResponse({ ok: false, error: 'Forbidden request.' }, 403);
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonResponse({ ok: false, error: 'Method not allowed.' }, 405, {
      Allow: 'GET, HEAD',
      ...buildCorsHeaders(allowedOrigin),
    });
  }

  const turnstileSiteKey =
    typeof env?.TURNSTILE_SITE_KEY === 'string' ? env.TURNSTILE_SITE_KEY.trim() : '';

  return jsonResponse(
    {
      ok: true,
      enabled: isWaitlistEnabled(env),
      turnstileSiteKey,
    },
    200,
    buildCorsHeaders(allowedOrigin),
  );
}

async function handleWaitlistPost(request, env, url) {
  const originHeader = request.headers.get('Origin');
  const allowedOrigin = resolveAllowedOrigin(originHeader, url, env);
  const corsHeaders = buildCorsHeaders(allowedOrigin);

  if (request.method === 'OPTIONS') {
    if (!allowedOrigin || !isAllowedFetchSite(request.headers.get('Sec-Fetch-Site'))) {
      return jsonResponse({ ok: false, error: 'Forbidden origin.' }, 403);
    }
    return withSecurityHeaders(new Response(null, { status: 204 }), {
      ...corsHeaders,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
    });
  }

  if (request.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method not allowed.' }, 405, {
      Allow: 'POST, OPTIONS',
      ...corsHeaders,
    });
  }

  // Emergency kill-switch checked before Turnstile, rate limiting, or Loops.
  if (!isWaitlistEnabled(env)) {
    return jsonResponse({ ok: false, error: 'Waitlist is temporarily paused.' }, 503, corsHeaders);
  }

  if (!allowedOrigin || !isAllowedFetchSite(request.headers.get('Sec-Fetch-Site'))) {
    return jsonResponse({ ok: false, error: 'Forbidden origin.' }, 403);
  }

  const listId =
    typeof env?.LOOPS_WAITLIST_LIST_ID === 'string' && env.LOOPS_WAITLIST_LIST_ID.trim()
      ? env.LOOPS_WAITLIST_LIST_ID.trim()
      : DEFAULT_LOOPS_WAITLIST_LIST_ID;

  if (
    typeof env?.LOOPS_API_KEY !== 'string' ||
    !env.LOOPS_API_KEY.trim() ||
    typeof env?.TURNSTILE_SECRET_KEY !== 'string' ||
    !env.TURNSTILE_SECRET_KEY.trim() ||
    !SAFE_LIST_ID_RE.test(listId) ||
    !env?.WAITLIST_IP_LIMITER ||
    typeof env.WAITLIST_IP_LIMITER.limit !== 'function' ||
    !env?.WAITLIST_EMAIL_LIMITER ||
    typeof env.WAITLIST_EMAIL_LIMITER.limit !== 'function'
  ) {
    return jsonResponse(
      { ok: false, error: 'Waitlist is not configured on the server.' },
      500,
      corsHeaders,
    );
  }

  if (!isJsonContentType(request.headers.get('Content-Type'))) {
    return jsonResponse({ ok: false, error: 'Content-Type must be application/json.' }, 415, corsHeaders);
  }

  const bodyRes = await readJsonBodyWithLimit(request);
  if (!bodyRes.ok) {
    return jsonResponse({ ok: false, error: bodyRes.error }, bodyRes.status, corsHeaders);
  }

  const clientIp = getSafeClientIp(request);
  const ipLimit = await env.WAITLIST_IP_LIMITER.limit({ key: `ip:${clientIp || 'unknown'}` });
  if (!ipLimit?.success) {
    return jsonResponse({ ok: false, error: 'Too many requests. Please try again later.' }, 429, {
      ...corsHeaders,
      'Retry-After': String(RATE_LIMIT_WINDOW_SECONDS),
    });
  }

  const validation = validateWaitlistBody(bodyRes.data);
  if (!validation.ok) {
    return jsonResponse({ ok: false, error: validation.error }, validation.status, corsHeaders);
  }

  if (validation.honeypot) {
    return jsonResponse({ ok: true, message: UNIFORM_SUCCESS_MESSAGE }, 200, corsHeaders);
  }

  const { firstName, lastName, email, company, teamSize, primaryHost, turnstileToken } =
    validation.fields;

  if (!turnstileToken || turnstileToken.length > MAX_TURNSTILE_TOKEN_LENGTH) {
    return jsonResponse(
      { ok: false, error: 'Verification failed. Please complete the security check and try again.' },
      403,
      corsHeaders,
    );
  }

  const turnstileCheck = await verifyTurnstileToken(turnstileToken, clientIp, url, env);
  if (!turnstileCheck.ok) {
    return jsonResponse(
      { ok: false, error: turnstileCheck.error },
      turnstileCheck.status,
      corsHeaders,
    );
  }

  const normalizedEmail = normalizeEmailForDedup(email);
  const emailHash = await sha256Hex(normalizedEmail);
  const emailLimit = await env.WAITLIST_EMAIL_LIMITER.limit({ key: `email:${emailHash}` });
  if (!emailLimit?.success) {
    return jsonResponse({ ok: false, error: 'Too many requests. Please try again later.' }, 429, {
      ...corsHeaders,
      'Retry-After': String(RATE_LIMIT_WINDOW_SECONDS),
    });
  }

  const loopsPayload = {
    email,
    firstName,
    lastName,
    primaryHost,
    teamSize,
    source: 'waitlist-worker',
    mailingLists: { [listId]: true },
  };
  if (company) {
    loopsPayload.company = company;
  }

  let upstream;
  try {
    upstream = await fetch(LOOPS_CREATE_CONTACT_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.LOOPS_API_KEY.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(loopsPayload),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    return jsonResponse(
      { ok: false, error: 'Unable to process your request right now. Please try again shortly.' },
      502,
      corsHeaders,
    );
  }

  if (upstream.ok || upstream.status === 409) {
    return jsonResponse({ ok: true, message: UNIFORM_SUCCESS_MESSAGE }, 200, corsHeaders);
  }

  console.error('waitlist upstream error', { status: upstream.status });
  return jsonResponse(
    { ok: false, error: 'Unable to process your request right now. Please try again shortly.' },
    502,
    corsHeaders,
  );
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/waitlist/config') {
      return handleWaitlistConfig(request, env, url);
    }

    if (url.pathname === '/api/waitlist') {
      return handleWaitlistPost(request, env, url);
    }

    if (
      (request.method === 'GET' || request.method === 'HEAD') &&
      (url.pathname === '/waitlist' ||
        url.pathname === '/waitlist/' ||
        url.pathname === '/team-cloud' ||
        url.pathname === '/team-cloud/')
    ) {
      const assetUrl = new URL('/waitlist.html', url.origin);
      const assetResponse = await env.ASSETS.fetch(
        new Request(assetUrl.toString(), { method: request.method, headers: request.headers }),
      );
      return withSecurityHeaders(assetResponse);
    }

    const assetResponse = await env.ASSETS.fetch(request);
    return withSecurityHeaders(assetResponse);
  },
};
