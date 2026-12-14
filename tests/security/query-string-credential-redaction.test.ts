// SPDX-FileCopyrightText: 2026 Prasanna Sai S and CoMemor contributors
//
// SPDX-License-Identifier: GPL-3.0-only

/**
 * Credentials in a URL query string (`?api_key=...`, `&token=...`) were not
 * redacted: the key-name-aware rule only matched after whitespace, a comma or
 * a semicolon, so a query parameter was never seen as an assignment.
 */

import { describe, it, expect } from 'vitest';
import { redactSensitiveData } from '../../src/core/redact.js';

describe('redactSensitiveData — query-string credentials', () => {
  it('redacts secret-named query parameters', () => {
    const cases = [
      'curl https://api.example.com/v1?api_key=abcd1234efgh5678',
      'https://x.example.com/cb?token=s3cr3tvalue&state=1',
      'https://x.example.com/cb?code=abc&access_token=ya29.a0AfH6SMBx',
    ];

    for (const url of cases) {
      const redacted = redactSensitiveData(url);
      expect(redacted, `expected redaction of ${url}`).toContain('[REDACTED_ENV_SECRET]');
      expect(redacted).not.toMatch(/abcd1234efgh5678|s3cr3tvalue|ya29\.a0AfH6SMBx/);
    }
  });

  it('keeps the rest of the query string readable', () => {
    const redacted = redactSensitiveData('https://x.example.com/cb?token=s3cr3tvalue&state=1');
    expect(redacted).toContain('&state=1');
  });

  it('leaves ordinary query strings untouched', () => {
    const untouched = [
      'https://example.com/search?q=hello&page=2',
      'https://example.com/docs?a=1&b=2',
    ];

    for (const url of untouched) {
      expect(redactSensitiveData(url), `expected no change to ${url}`).toBe(url);
    }
  });
});
