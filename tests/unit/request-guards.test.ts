import { describe, it, expect } from 'vitest';
import { clampInt, isAllowedHost } from '../../dashboard/bridge/src/requestGuards.js';

describe('clampInt', () => {
  it('uses the fallback when the value is missing or not a number', () => {
    expect(clampInt(undefined, 100, 1, 500)).toBe(100);
    expect(clampInt('abc', 100, 1, 500)).toBe(100);
  });

  it('clamps values to the allowed range', () => {
    expect(clampInt('99999', 100, 1, 500)).toBe(500);
    expect(clampInt('-5', 100, 1, 500)).toBe(1);
    expect(clampInt('25', 100, 1, 500)).toBe(25);
  });
    it('rejects partially numeric strings', () => {
    expect(clampInt('25abc', 100, 1, 500)).toBe(100);
    expect(clampInt('1e3', 100, 1, 500)).toBe(100);
    expect(clampInt('2.5', 100, 1, 500)).toBe(100);
    expect(clampInt(' 25 ', 100, 1, 500)).toBe(25);
  });
});

describe('isAllowedHost', () => {
  it('accepts loopback hosts with or without a port', () => {
    for (const h of ['127.0.0.1:4321', 'localhost', 'LOCALHOST:5173', '[::1]:4321']) {
      expect(isAllowedHost(h)).toBe(true);
    }
  });

  it('rejects any other hostname (DNS rebinding)', () => {
    for (const h of ['evil.test:4321', '127.0.0.1.evil.test', 'localhost.evil.test', '']) {
      expect(isAllowedHost(h)).toBe(false);
    }
    expect(isAllowedHost(undefined)).toBe(false);
  });
});