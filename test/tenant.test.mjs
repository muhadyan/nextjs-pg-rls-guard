import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  NIL_UUID,
  TenantValidationError,
  validateTenantId,
  isValidTenantId,
} from '../src/tenant.mjs';

const VALID_LOWER = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const VALID_UPPER = '3F2504E0-4F89-41D3-9A0C-0305E82C3301';

describe('validateTenantId', () => {
  it('accepts canonical lowercase UUID', () => {
    assert.equal(validateTenantId(VALID_LOWER), VALID_LOWER);
  });

  it('normalizes canonical uppercase UUID to lowercase', () => {
    assert.equal(validateTenantId(VALID_UPPER), VALID_LOWER);
  });

  it('rejects nil UUID', () => {
    assert.throws(
      () => validateTenantId(NIL_UUID),
      (err) => err instanceof TenantValidationError && err.code === 'TENANT_INVALID'
    );
  });

  it('rejects non-strings, empty strings, and whitespace', () => {
    for (const bad of [null, undefined, 123, {}, [], '', '   ', '\t\n']) {
      assert.throws(() => validateTenantId(bad), TenantValidationError);
      assert.equal(isValidTenantId(bad), false);
    }
  });

  it('rejects leading or trailing whitespace around a valid UUID', () => {
    assert.throws(() => validateTenantId(` ${VALID_LOWER}`), TenantValidationError);
    assert.throws(() => validateTenantId(`${VALID_LOWER} `), TenantValidationError);
    assert.throws(() => validateTenantId(`${VALID_LOWER}\n`), TenantValidationError);
  });

  it('rejects SQL injection fragments and malformed UUIDs', () => {
    const payloads = [
      `${VALID_LOWER}'; DROP TABLE projects; --`,
      "' OR '1'='1",
      '3f2504e04f8941d39a0c0305e82c3301',
      '3f2504e0-4f89-41d3-9a0c-0305e82c330g',
      '3f2504e0-4f89-41d3-9a0c-0305e82c330',
      'not-a-uuid',
    ];
    for (const bad of payloads) {
      assert.throws(() => validateTenantId(bad), TenantValidationError);
      assert.equal(isValidTenantId(bad), false);
    }
  });

  it('returns true from isValidTenantId for valid non-nil UUIDs', () => {
    assert.equal(isValidTenantId(VALID_LOWER), true);
    assert.equal(isValidTenantId(VALID_UPPER), true);
  });
});
