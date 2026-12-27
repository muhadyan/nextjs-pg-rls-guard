import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRlsGuard } from '../src/guard.mjs';
import { TenantValidationError } from '../src/tenant.mjs';

const TENANT_A = '11111111-1111-4111-8111-111111111111';

function createFakePool({ failOnQuery, failRollback = false } = {}) {
  const calls = [];
  const releases = [];
  let connectCount = 0;

  const client = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (failRollback && sql === 'ROLLBACK') {
        throw new Error('connection reset during rollback');
      }
      if (failOnQuery && failOnQuery(sql, params)) {
        throw new Error(`query failed on: ${sql}`);
      }
      return { rows: [{ id: 'row-1' }], rowCount: 1 };
    },
    release(err) {
      releases.push(err ?? null);
    },
  };

  const pool = {
    async connect() {
      connectCount += 1;
      return client;
    },
  };

  return { pool, calls, releases, getConnectCount: () => connectCount };
}

describe('createRlsGuard', () => {
  it('rejects invalid pool and invalid options', () => {
    assert.throws(() => createRlsGuard(null), TypeError);
    assert.throws(() => createRlsGuard({}), TypeError);
    const { pool } = createFakePool();
    assert.throws(() => createRlsGuard(pool, { settingKey: 'bad key; DROP' }), TypeError);
    assert.throws(() => createRlsGuard(pool, { statementTimeoutMs: 0 }), RangeError);
    assert.throws(() => createRlsGuard(pool, { statementTimeoutMs: 999999 }), RangeError);
    assert.throws(() => createRlsGuard(pool, { statementTimeoutMs: 12.5 }), RangeError);
    assert.throws(() => createRlsGuard(pool, { defaultReadOnly: 'yes' }), TypeError);
  });

  it('copies options immutably on construction', () => {
    const { pool } = createFakePool();
    const opts = { settingKey: 'app.current_tenant_id', statementTimeoutMs: 5000 };
    const guard = createRlsGuard(pool, opts);
    opts.settingKey = 'app.hacked';
    opts.statementTimeoutMs = 100;

    assert.equal(guard.config.settingKey, 'app.current_tenant_id');
    assert.equal(guard.config.statementTimeoutMs, 5000);
    assert.equal(Object.isFrozen(guard), true);
    assert.equal(Object.isFrozen(guard.config), true);
  });

  it('rejects invalid tenantId before acquiring a pool client', async () => {
    const fake = createFakePool();
    const guard = createRlsGuard(fake.pool);

    await assert.rejects(
      () => guard.withTenantTx('00000000-0000-0000-0000-000000000000', async () => 'x'),
      TenantValidationError
    );
    assert.equal(fake.getConnectCount(), 0);
  });

  it('rejects non-function callback before acquiring a pool client', async () => {
    const fake = createFakePool();
    const guard = createRlsGuard(fake.pool);

    await assert.rejects(
      () => guard.withTenantTx(TENANT_A, null),
      TypeError
    );
    assert.equal(fake.getConnectCount(), 0);
  });

  it('runs BEGIN, parameterized set_config(..., true), callback, COMMIT, and release', async () => {
    const fake = createFakePool();
    const guard = createRlsGuard(fake.pool, { statementTimeoutMs: 3000 });

    const value = await guard.withTenantTx(TENANT_A.toUpperCase(), async (tx, tenantId) => {
      assert.equal(tenantId, TENANT_A);
      const res = await tx.query('SELECT id FROM projects');
      return res.rows;
    });

    assert.deepEqual(value, [{ id: 'row-1' }]);
    assert.deepEqual(fake.calls, [
      { sql: 'BEGIN', params: undefined },
      { sql: 'SELECT set_config($1, $2, true)', params: ['app.current_tenant_id', TENANT_A] },
      { sql: 'SELECT set_config($1, $2, true)', params: ['statement_timeout', '3000ms'] },
      { sql: 'SELECT id FROM projects', params: undefined },
      { sql: 'COMMIT', params: undefined },
    ]);
    assert.deepEqual(fake.releases, [null]);
  });

  it('supports read-only transaction override per call', async () => {
    const fake = createFakePool();
    const guard = createRlsGuard(fake.pool);

    await guard.withTenantTx(TENANT_A, async () => 'ok', {
      readOnly: true,
      statementTimeoutMs: 1500,
    });

    assert.equal(fake.calls[0].sql, 'BEGIN READ ONLY');
    assert.deepEqual(fake.calls[2], {
      sql: 'SELECT set_config($1, $2, true)',
      params: ['statement_timeout', '1500ms'],
    });
  });

  it('validates per-call txOptions strictly', async () => {
    const fake = createFakePool();
    const guard = createRlsGuard(fake.pool);

    await assert.rejects(
      () => guard.withTenantTx(TENANT_A, async () => 'ok', { statementTimeoutMs: -1 }),
      RangeError
    );
    await assert.rejects(
      () => guard.withTenantTx(TENANT_A, async () => 'ok', { readOnly: 'true' }),
      TypeError
    );
    assert.equal(fake.getConnectCount(), 0);
  });

  it('rolls back and releases cleanly when set_config fails', async () => {
    const fake = createFakePool({
      failOnQuery: (sql) => sql === 'SELECT set_config($1, $2, true)',
    });
    const guard = createRlsGuard(fake.pool);

    await assert.rejects(
      () => guard.withTenantTx(TENANT_A, async () => 'never'),
      /query failed on: SELECT set_config/
    );
    assert.deepEqual(
      fake.calls.map((c) => c.sql),
      ['BEGIN', 'SELECT set_config($1, $2, true)', 'ROLLBACK']
    );
    assert.deepEqual(fake.releases, [null]);
  });

  it('rolls back and propagates original error when callback throws', async () => {
    const fake = createFakePool();
    const guard = createRlsGuard(fake.pool);

    await assert.rejects(
      () =>
        guard.withTenantTx(TENANT_A, async () => {
          throw new Error('boom');
        }),
      /boom/
    );
    assert.deepEqual(
      fake.calls.map((c) => c.sql),
      ['BEGIN', 'SELECT set_config($1, $2, true)', 'ROLLBACK']
    );
    assert.deepEqual(fake.releases, [null]);
  });

  it('discards pooled client and invokes onRollbackError when ROLLBACK fails', async () => {
    const fake = createFakePool({ failRollback: true });
    let capturedRollbackErr = null;
    const guard = createRlsGuard(fake.pool, {
      onRollbackError: (err) => {
        capturedRollbackErr = err;
      },
    });

    await assert.rejects(
      () =>
        guard.withTenantTx(TENANT_A, async () => {
          throw new Error('original failure');
        }),
      /original failure/
    );
    assert.match(capturedRollbackErr?.message ?? '', /connection reset/);
    assert.ok(fake.releases[0] instanceof Error);
  });
});
