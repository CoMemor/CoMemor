// SPDX-FileCopyrightText: 2026 Prasanna Sai S and CoMemor contributors
//
// SPDX-License-Identifier: GPL-3.0-only

/**
 * JSON bodies on a command line (`curl -d '{"password":"..."}'`, webhook
 * payloads) were never redacted: the key-name-aware rule only understood
 * `KEY=value`, and short values stay under the entropy floor. These tests pin
 * the JSON rule and its exclusions.
 */

import { describe, it, expect } from 'vitest';
import { redactSensitiveData } from '../../src/core/redact.js';

describe('redactSensitiveData — JSON credential values', () => {
  it('redacts secret-named JSON keys inside a quoted command argument', () => {
    const command = `curl -d '{"username":"bob","password":"hunter2"}' https://api.example.com/login`;
    const redacted = redactSensitiveData(command);
    expect(redacted).toContain('[REDACTED_JSON_SECRET]');
    expect(redacted).not.toContain('hunter2');
    expect(redacted).toContain('"username":"bob"');
  });

  it('redacts api keys and access tokens', () => {
    const cases = [
      '{"api_key":"abcd1234efgh5678","model":"x"}',
      '{"access_token":"ya29.a0AfH6SMBx","expires_in":3600}',
      '{"client_secret":"s3cr3t-value"}',
    ];

    for (const payload of cases) {
      const redacted = redactSensitiveData(payload);
      expect(redacted, `expected redaction of ${payload}`).toContain('[REDACTED_JSON_SECRET]');
      expect(redacted).not.toMatch(/abcd1234efgh5678|ya29\.a0AfH6SMBx|s3cr3t-value/);
    }
  });

  it('leaves configuration keys that merely look secret-ish alone', () => {
    const untouched = [
      '{"token_expiry":"2026-12-14T00:00:00Z"}',
      '{"secret_enabled":"true"}',
      '{"password_min_length":12}',
    ];

    for (const payload of untouched) {
      expect(redactSensitiveData(payload), `expected no change to ${payload}`).toBe(payload);
    }
  });

  it('leaves JSON without credential keys untouched', () => {
    const payload = '{"name":"widget","count":3,"items":["a","b"]}';
    expect(redactSensitiveData(payload)).toBe(payload);
  });
});
