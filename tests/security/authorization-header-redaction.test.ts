// SPDX-FileCopyrightText: 2026 Prasanna Sai S and CoMemor contributors
//
// SPDX-License-Identifier: GPL-3.0-only

/**
 * Redaction of Authorization headers.
 *
 * Only `Authorization: Bearer ...` was covered, so Basic, Digest, Token and
 * Proxy-Authorization headers reached disk verbatim. Basic credentials are the
 * most common way a password ends up in a command line, so this suite pins the
 * behaviour for every scheme.
 */

import { describe, it, expect } from 'vitest';
import { redactSensitiveData } from '../../src/core/redact.js';

describe('redactSensitiveData — Authorization headers', () => {
  const headers = [
    'curl -H "Authorization: Basic dXNlcjpwYXNzd29yZDEyMw==" https://example.com',
    'curl -H "authorization: basic YWRtaW46aHVudGVyMg==" https://example.com',
    'curl -H "Proxy-Authorization: Basic dXNlcjpwYXNz" https://example.com',
    'curl -H "Authorization: Token 8f4a2b6c9d1e3f5a7b9c" https://example.com',
    'Authorization: Digest username="u", response="abc123"',
    'authorization: Basic dXNlcjpwYXNz',
  ];

  it('redacts Basic, Digest, Token and Proxy-Authorization credentials', () => {
    for (const header of headers) {
      const redacted = redactSensitiveData(header);
      expect(redacted, `expected redaction of: ${header}`).toContain('[REDACTED_AUTH_CREDENTIAL]');
      expect(redacted).not.toMatch(
        /dXNlcjpwYXNz|YWRtaW46aHVudGVyMg|8f4a2b6c9d1e3f5a7b9c|response="abc123"/,
      );
    }
  });

  it('keeps the scheme readable and leaves a closing quote in place', () => {
    expect(redactSensitiveData('Authorization: Basic dXNlcjpwYXNz')).toBe(
      'Authorization: Basic [REDACTED_AUTH_CREDENTIAL]',
    );
    expect(redactSensitiveData('-H "Authorization: Basic dXNlcjpwYXNz"')).toBe(
      '-H "Authorization: Basic [REDACTED_AUTH_CREDENTIAL]"',
    );
  });

  it('still uses the specific Bearer marker', () => {
    expect(redactSensitiveData('Authorization: Bearer abc.def.ghi')).toBe(
      'Authorization: Bearer [REDACTED_BEARER_TOKEN]',
    );
  });

  it('leaves unrelated text untouched', () => {
    const untouched = [
      'curl https://example.com/status',
      'Author: Basic example',
      'npm run build -- --reporter=dot',
    ];
    for (const text of untouched) {
      expect(redactSensitiveData(text)).toBe(text);
    }
  });
});
