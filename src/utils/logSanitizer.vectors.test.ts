/** Sanitization vectors for strings, objects, and error messages. */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { sanitizeError, sanitizeForLog } from './logSanitizer';

function resolveVector(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(resolveVector);
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (Object.keys(record).length === 1 && Array.isArray(record.parts)) {
      return record.parts.join('');
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(record)) out[k] = resolveVector(v);
    return out;
  }
  return value;
}

const VECTORS = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'tests', 'fixtures', 'sanitization-vectors.json'), 'utf8'),
) as {
  strings: { name: string; input: unknown; expected: string }[];
  objects: { name: string; input: unknown; expected: unknown }[];
  errorMessages: { name: string; input: unknown; expected: string }[];
};

describe('logSanitizer sanitization vectors', () => {
  for (const vector of VECTORS.strings) {
    it(`string: ${vector.name}`, () => {
      expect(sanitizeForLog(resolveVector(vector.input))).toBe(vector.expected);
    });
  }

  for (const vector of VECTORS.objects) {
    it(`object: ${vector.name}`, () => {
      expect(sanitizeForLog(resolveVector(vector.input))).toEqual(vector.expected);
    });
  }

  for (const vector of VECTORS.errorMessages) {
    it(`error text: ${vector.name}`, () => {
      const text = String(resolveVector(vector.input));
      expect(sanitizeError(new Error(text)).message).toBe(vector.expected);
      expect(sanitizeError(text).message).toBe(vector.expected);
    });
  }
});
