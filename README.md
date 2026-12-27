# nextjs-pg-rls-guard (MIT Starter)

Fail-closed Next.js App Router helpers and a plain PostgreSQL 16 Row-Level Security (RLS) migration for multi-tenant apps. Zero external runtime dependencies; works with `pg`, Neon serverless driver pools, RDS, Supabase Postgres, or self-hosted PostgreSQL 16.

> Note: This library targets **plain PostgreSQL 16 RLS** (compatible with Supabase Postgres, Neon, AWS RDS, or self-hosted Postgres). It does not rely on hosted Supabase Auth or Edge Functions.

## Why this exists

Most multi-tenant leaks in Next.js and AI-built apps happen in one of four ways:

1. A Route Handler trusts a raw `x-tenant-id` header instead of a verified session claim.
2. Code interpolates a tenant ID into `` `SET app.current_tenant_id = '${id}'` `` instead of binding SQL parameters.
3. Session-level `SET` leaks tenant A's context onto the next request over a pooled connection (especially behind PgBouncer transaction mode).
4. The runtime connects as a `SUPERUSER` or `BYPASSRLS` role, silently disabling every RLS policy.

`nextjs-pg-rls-guard` enforces transaction-local scoping at the database boundary:

```
Next.js Route Handler
  -> withTenantRoute({ extractTenantId }, handler)
       1. Reject duplicate tenant headers (HTTP 400, never echoes input)
       2. Call caller-supplied verified session extractor (HTTP 401 when missing/invalid)
       3. Reject forged client tenant headers disagreeing with session (HTTP 400)
  -> guard.withTenantTx(tenantId, fn)
       1. Validate canonical non-nil UUID before calling pool.connect()
       2. BEGIN (or BEGIN READ ONLY)
       3. SELECT set_config($1, $2, true)   -- parameterized, is_local = true
       4. fn(client, canonicalTenantId)
       5. COMMIT (or ROLLBACK + discard poisoned client on rollback error)
  -> PostgreSQL 16 RLS (app_user with NOBYPASSRLS + FORCE ROW LEVEL SECURITY)
```

## Quickstart

### 1. Start local PostgreSQL 16

```bash
cp .env.example .env
docker compose up -d
```

The migration in `migrations/001_multi_tenant_rls.sql` creates a non-superuser `app_user` role (`NOBYPASSRLS`) and a `projects` table with both `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`. Set the login password outside version control using your secret manager:

```sql
ALTER ROLE app_user WITH PASSWORD '<from-secret-manager>';
```

### 2. Wire Next.js App Router Route Handler

```ts
import { Pool } from 'pg';
import { createRlsGuard, withTenantRoute } from 'nextjs-pg-rls-guard';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const guard = createRlsGuard(pool, { statementTimeoutMs: 5000 });

export const GET = withTenantRoute(
  {
    // Replace with your verified auth session lookup (JWT, Auth.js, Clerk, Lucia, etc.).
    // Never return raw client headers directly from this function.
    extractTenantId: async (req) => {
      const session = await verifySession(req);
      return session?.tenantId ?? null;
    },
  },
  async (_req, { tenantId }) => {
    const projects = await guard.withTenantTx(tenantId, async (client) => {
      const res = await client.query(
        'SELECT id, name, created_at FROM projects ORDER BY created_at DESC LIMIT 50'
      );
      return res.rows;
    });
    return Response.json({ ok: true, data: projects });
  }
);
```

### 3. Run unit tests with coverage

Requires Node.js 22+. Zero installs needed.

```bash
npm test
npm run test:coverage
```

## Security properties

- **Parameterized `set_config`:** Always executes `SELECT set_config($1, $2, true)` with `is_local = true`. No SQL string interpolation.
- **Fail-closed UUID check:** Rejects empty strings, whitespace, surrounding spaces, SQL fragments, and the all-zero nil UUID before acquiring a pool client.
- **No raw header trust:** `withTenantRoute` requires a caller-supplied verified session extractor and rejects duplicate or conflicting `x-tenant-id`, `x-org-id`, and `x-workspace-id` headers with HTTP 400 without echoing input.
- **Immutable options:** Options and handler context objects are copied and frozen.
- **Safe pool recovery:** Rolls back on `set_config` or callback failures, and passes rollback errors to `client.release(err)` so poisoned connections are discarded instead of recycled.

## Free self-audit tool

Check your PostgreSQL RLS and AWS cost posture before changing code:

https://adyan.admos.id/en/audit/

## Need CI leak detection, CSRF/rate-limit guards, or a 48-hour fix?

This MIT starter covers canonical UUID validation, transaction-local `set_config`, verified-session route wrapping, and a hardened `projects` migration.

- **Next.js + Postgres RLS & AI-App Security CI Pro Kit ($59 launch / $79 standard, Polar.sh digital download)** adds:
  - `bin/rls-audit.mjs`: zero-dep static CI auditor CLI catching 10 real-world RLS and AI-app leaks (`RLS001`-`RLS007` + `APP001`-`APP003`) with text, Markdown, and JSON outputs.
  - `src/tenant-tx.mjs`: startup `verifyAppRole` check (`!rolsuper && !rolbypassrls`), PgBouncer transaction-mode helper, and `withAuditedAdminTx` (committed `audit_events` row followed by separate `READ ONLY` role-switched tx).
  - `src/ai-app-guard.mjs`: Route Handler and Server Action wrapper with Origin/Host CSRF validation, injectable rate-limit hook, and sanitized fail-closed error envelopes.
  - Append-only `002_audit_events_rls.sql` migration, vulnerable and hardened fixtures, GitHub Actions CI workflow, production runbook, and single-team commercial license.
  - **Get the Pro Kit ($59 launch on Polar.sh):** https://buy.polar.sh/polar_cl_WXrhNf1pCXVZ5xKyb8xGBwRk7QJyYmmb1PaVS42pZur
- **Fixed-scope 48-hour AI-App & Postgres RLS Rescue Sprint ($500-$750)** if you already have a live SaaS or AI-built app leaking tenant rows or running slow queries and want a senior backend engineer to ship the PR directly: https://adyan.admos.id/en/rescue/

## License

MIT License. Copyright (c) 2026 M Adyan Rohutomo.
