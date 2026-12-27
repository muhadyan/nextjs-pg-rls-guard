import { validateTenantId } from './tenant.mjs';

const SETTING_KEY_RE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const MAX_STATEMENT_TIMEOUT_MS = 300_000;

function validateSettingKey(value) {
  if (typeof value !== 'string' || !SETTING_KEY_RE.test(value)) {
    throw new TypeError('settingKey must be a lowercase dot-separated identifier (for example app.current_tenant_id)');
  }
  return value;
}

function validateTimeoutMs(value) {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_STATEMENT_TIMEOUT_MS) {
    throw new RangeError(`statementTimeoutMs must be an integer between 1 and ${MAX_STATEMENT_TIMEOUT_MS}`);
  }
  return value;
}

function validateBoolean(value, name) {
  if (typeof value !== 'boolean') {
    throw new TypeError(`${name} must be a boolean`);
  }
  return value;
}

function normalizeConfig(options = {}) {
  const settingKey = validateSettingKey(options.settingKey ?? 'app.current_tenant_id');
  const statementTimeoutMs = validateTimeoutMs(options.statementTimeoutMs);
  const defaultReadOnly = validateBoolean(options.defaultReadOnly ?? false, 'defaultReadOnly');
  const onRollbackError = options.onRollbackError ?? null;
  if (onRollbackError !== null && typeof onRollbackError !== 'function') {
    throw new TypeError('onRollbackError must be a function');
  }
  return Object.freeze({
    settingKey,
    statementTimeoutMs,
    defaultReadOnly,
    onRollbackError,
  });
}

function mergeTxOptions(baseConfig, txOptions = {}) {
  const readOnly = txOptions.readOnly === undefined
    ? baseConfig.defaultReadOnly
    : validateBoolean(txOptions.readOnly, 'readOnly');
  const statementTimeoutMs = txOptions.statementTimeoutMs === undefined
    ? baseConfig.statementTimeoutMs
    : validateTimeoutMs(txOptions.statementTimeoutMs);
  return Object.freeze({ readOnly, statementTimeoutMs });
}

export function createRlsGuard(pool, options = {}) {
  if (!pool || typeof pool.connect !== 'function') {
    throw new TypeError('pool must provide a connect() function');
  }

  const config = normalizeConfig(options);

  async function withTenantTx(tenantId, fn, txOptions = {}) {
    const canonicalTenantId = validateTenantId(tenantId);
    if (typeof fn !== 'function') {
      throw new TypeError('fn must be a function');
    }
    const merged = mergeTxOptions(config, txOptions);
    const client = await pool.connect();
    let releaseErr;

    try {
      await client.query(merged.readOnly ? 'BEGIN READ ONLY' : 'BEGIN');
      await client.query('SELECT set_config($1, $2, true)', [
        config.settingKey,
        canonicalTenantId,
      ]);
      if (merged.statementTimeoutMs !== null) {
        await client.query('SELECT set_config($1, $2, true)', [
          'statement_timeout',
          `${merged.statementTimeoutMs}ms`,
        ]);
      }
      const result = await fn(client, canonicalTenantId);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackErr) {
        releaseErr = rollbackErr instanceof Error ? rollbackErr : new Error(String(rollbackErr));
        if (config.onRollbackError) {
          config.onRollbackError(releaseErr);
        }
      }
      throw err;
    } finally {
      if (releaseErr !== undefined) {
        client.release(releaseErr);
      } else {
        client.release();
      }
    }
  }

  return Object.freeze({
    config,
    withTenantTx,
  });
}
