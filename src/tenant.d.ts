export const NIL_UUID: '00000000-0000-0000-0000-000000000000';

export class TenantValidationError extends Error {
  readonly code: 'TENANT_INVALID';
  constructor(message: string);
}

/**
 * Validates and lowercases a canonical non-nil UUID string.
 * Rejects non-strings, empty strings, whitespace, SQL fragments, and the nil UUID.
 */
export function validateTenantId(value: unknown): string;

/**
 * Returns true if value is a valid canonical non-nil UUID string.
 */
export function isValidTenantId(value: unknown): value is string;
