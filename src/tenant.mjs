export const NIL_UUID = '00000000-0000-0000-0000-000000000000';

const CANONICAL_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class TenantValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'TenantValidationError';
    this.code = 'TENANT_INVALID';
  }
}

export function validateTenantId(value) {
  if (typeof value !== 'string') {
    throw new TenantValidationError('tenantId must be a string');
  }
  if (value.length === 0) {
    throw new TenantValidationError('tenantId must not be empty');
  }
  if (!CANONICAL_UUID_RE.test(value)) {
    throw new TenantValidationError('tenantId must be a canonical UUID');
  }
  const normalized = value.toLowerCase();
  if (normalized === NIL_UUID) {
    throw new TenantValidationError('tenantId must not be the nil UUID');
  }
  return normalized;
}

export function isValidTenantId(value) {
  try {
    validateTenantId(value);
    return true;
  } catch {
    return false;
  }
}
