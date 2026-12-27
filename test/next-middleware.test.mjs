import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { withTenantRoute } from '../src/next-middleware.mjs';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';

describe('withTenantRoute', () => {
  it('requires a caller-supplied extractTenantId function and handler', () => {
    assert.throws(() => withTenantRoute({}, async () => new Response('ok')), TypeError);
    assert.throws(
      () => withTenantRoute({ extractTenantId: () => TENANT_A }, null),
      TypeError
    );
  });

  it('returns 401 when verified session extractor returns missing tenant', async () => {
    const route = withTenantRoute(
      { extractTenantId: async () => null },
      async () => Response.json({ ok: true })
    );

    const res = await route(new Request('https://example.com/api/projects'));
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.equal(res.headers.get('cache-control'), 'no-store');
  });

  it('returns 401 when session extractor returns malformed or nil UUID without echoing it', async () => {
    const secretJunk = 'bad-session-token-xyz';
    const route = withTenantRoute(
      { extractTenantId: async () => secretJunk },
      async () => Response.json({ ok: true })
    );

    const res = await route(new Request('https://example.com/api/projects'));
    assert.equal(res.status, 401);
    const text = await res.text();
    assert.equal(text.includes(secretJunk), false);
  });

  it('rejects duplicate comma-merged tenant headers with 400 and never echoes input', async () => {
    const headers = new Headers();
    headers.append('x-tenant-id', TENANT_A);
    headers.append('x-tenant-id', TENANT_B);
    const req = new Request('https://example.com/api/projects', { headers });

    const route = withTenantRoute(
      { extractTenantId: async () => TENANT_A },
      async () => Response.json({ ok: true })
    );

    const res = await route(req);
    assert.equal(res.status, 400);
    const text = await res.text();
    assert.equal(text.includes(TENANT_A), false);
    assert.equal(text.includes(TENANT_B), false);
  });

  it('rejects duplicate tenant headers in rawHeaders arrays with 400', async () => {
    const fakeReq = {
      headers: new Headers({ 'x-org-id': TENANT_A }),
      rawHeaders: ['X-Org-Id', TENANT_A, 'x-org-id', TENANT_A],
    };

    const route = withTenantRoute(
      { extractTenantId: async () => TENANT_A },
      async () => Response.json({ ok: true })
    );

    const res = await route(fakeReq);
    assert.equal(res.status, 400);
  });

  it('rejects forged client tenant header that disagrees with verified session', async () => {
    const req = new Request('https://example.com/api/projects', {
      headers: { 'x-tenant-id': TENANT_B },
    });

    const route = withTenantRoute(
      { extractTenantId: async () => TENANT_A },
      async () => Response.json({ ok: true })
    );

    const res = await route(req);
    assert.equal(res.status, 400);
    const text = await res.text();
    assert.equal(text.includes(TENANT_B), false);
  });

  it('rejects malformed client tenant header even when session is valid', async () => {
    const payload = "1111' OR 1=1--";
    const req = new Request('https://example.com/api/projects', {
      headers: { 'x-workspace-id': payload },
    });

    const route = withTenantRoute(
      { extractTenantId: async () => TENANT_A },
      async () => Response.json({ ok: true })
    );

    const res = await route(req);
    assert.equal(res.status, 400);
    const text = await res.text();
    assert.equal(text.includes(payload), false);
  });

  it('passes canonical tenantId in an immutable copy of context when authorized', async () => {
    const originalContext = { params: { id: 'p1' } };
    let receivedContext;
    const req = new Request('https://example.com/api/projects', {
      headers: { 'x-tenant-id': TENANT_A.toUpperCase() },
    });

    const route = withTenantRoute(
      { extractTenantId: async () => TENANT_A.toUpperCase() },
      async (_req, ctx) => {
        receivedContext = ctx;
        return Response.json({ ok: true, tenantId: ctx.tenantId });
      }
    );

    const res = await route(req, originalContext);
    assert.equal(res.status, 200);
    assert.equal(receivedContext.tenantId, TENANT_A);
    assert.deepEqual(receivedContext.params, { id: 'p1' });
    assert.equal('tenantId' in originalContext, false);
  });

  it('supports disabling forged-header check when caller opts out explicitly', async () => {
    const req = new Request('https://example.com/api/projects', {
      headers: { 'x-tenant-id': TENANT_B },
    });

    const route = withTenantRoute(
      {
        extractTenantId: async () => TENANT_A,
        rejectForgedHeaders: false,
      },
      async (_req, ctx) => Response.json({ tenantId: ctx.tenantId })
    );

    const res = await route(req);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.tenantId, TENANT_A);
  });

  it('sanitizes handler errors and calls onError without leaking internals', async () => {
    let seenError = null;
    const route = withTenantRoute(
      {
        extractTenantId: async () => TENANT_A,
        onError: (err) => {
          seenError = err;
        },
      },
      async () => {
        throw new Error('SELECT password_hash FROM users failed');
      }
    );

    const res = await route(new Request('https://example.com/api/projects'));
    assert.equal(res.status, 500);
    const text = await res.text();
    assert.equal(text.includes('password_hash'), false);
    assert.match(seenError?.message ?? '', /password_hash/);
  });
});
