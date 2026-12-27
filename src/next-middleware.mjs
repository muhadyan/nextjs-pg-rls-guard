import { validateTenantId } from './tenant.mjs';

const DEFAULT_UNTRUSTED_HEADERS = Object.freeze([
  'x-tenant-id',
  'x-org-id',
  'x-workspace-id',
]);

function jsonError(status, message) {
  return new Response(
    JSON.stringify({ ok: false, error: message }),
    {
      status,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      },
    }
  );
}

function normalizeHeaderNames(names) {
  const source = names ?? DEFAULT_UNTRUSTED_HEADERS;
  if (!Array.isArray(source)) {
    throw new TypeError('untrustedHeaders must be an array of header names');
  }
  return Object.freeze(source.map((name) => String(name).trim().toLowerCase()).filter(Boolean));
}

function hasDuplicateRawHeader(rawHeaders, targetNames) {
  if (!Array.isArray(rawHeaders)) {
    return false;
  }
  const counts = new Map();
  for (let i = 0; i < rawHeaders.length; i += 2) {
    const key = String(rawHeaders[i] ?? '').toLowerCase();
    if (!targetNames.includes(key)) {
      continue;
    }
    const nextCount = (counts.get(key) ?? 0) + 1;
    if (nextCount > 1) {
      return true;
    }
    counts.set(key, nextCount);
  }
  return false;
}

function hasDuplicateHeaderValue(headers, targetNames) {
  for (const name of targetNames) {
    const value = headers.get(name);
    if (value !== null && value.includes(',')) {
      return true;
    }
  }
  return false;
}

function hasForgedHeader(headers, targetNames, canonicalTenantId) {
  for (const name of targetNames) {
    const value = headers.get(name);
    if (value === null) {
      continue;
    }
    try {
      const parsed = validateTenantId(value);
      if (parsed !== canonicalTenantId) {
        return true;
      }
    } catch {
      return true;
    }
  }
  return false;
}

export function withTenantRoute(options, handler) {
  if (!options || typeof options.extractTenantId !== 'function') {
    throw new TypeError('options.extractTenantId must be a caller-supplied verified session extractor');
  }
  if (typeof handler !== 'function') {
    throw new TypeError('handler must be a function');
  }

  const config = Object.freeze({
    extractTenantId: options.extractTenantId,
    untrustedHeaders: normalizeHeaderNames(options.untrustedHeaders),
    rejectForgedHeaders: options.rejectForgedHeaders ?? true,
    onError: typeof options.onError === 'function' ? options.onError : null,
  });

  return async function tenantScopedRoute(request, context = {}) {
    if (
      hasDuplicateRawHeader(request?.rawHeaders, config.untrustedHeaders) ||
      hasDuplicateHeaderValue(request.headers, config.untrustedHeaders)
    ) {
      return jsonError(400, 'Invalid tenant header');
    }

    let rawTenantId;
    try {
      rawTenantId = await config.extractTenantId(request, context);
    } catch (err) {
      if (config.onError) {
        config.onError(err);
      }
      return jsonError(401, 'Authentication required');
    }

    if (rawTenantId === null || rawTenantId === undefined || rawTenantId === '') {
      return jsonError(401, 'Authentication required');
    }

    let canonicalTenantId;
    try {
      canonicalTenantId = validateTenantId(rawTenantId);
    } catch {
      return jsonError(401, 'Invalid session tenant');
    }

    if (
      config.rejectForgedHeaders &&
      hasForgedHeader(request.headers, config.untrustedHeaders, canonicalTenantId)
    ) {
      return jsonError(400, 'Conflicting or invalid tenant header');
    }

    const nextContext = Object.freeze({
      ...context,
      tenantId: canonicalTenantId,
    });

    try {
      return await handler(request, nextContext);
    } catch (err) {
      if (config.onError) {
        config.onError(err);
      }
      return jsonError(500, 'Internal server error');
    }
  };
}
