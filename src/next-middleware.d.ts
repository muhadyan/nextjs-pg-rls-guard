export interface TenantRouteContext<TParams = Record<string, unknown>> {
  readonly tenantId: string;
  readonly params?: TParams;
  readonly [key: string]: unknown;
}

export interface TenantRouteOptions<TContext = Record<string, unknown>> {
  readonly extractTenantId: (
    request: Request,
    context: TContext
  ) => string | null | undefined | Promise<string | null | undefined>;
  readonly untrustedHeaders?: readonly string[];
  readonly rejectForgedHeaders?: boolean;
  readonly onError?: (err: unknown) => void;
}

export type TenantRouteHandler<TContext = Record<string, unknown>> = (
  request: Request,
  context: Readonly<TContext & { tenantId: string }>
) => Response | Promise<Response>;

export function withTenantRoute<TContext extends Record<string, unknown> = Record<string, unknown>>(
  options: TenantRouteOptions<TContext>,
  handler: TenantRouteHandler<TContext>
): (request: Request, context?: TContext) => Promise<Response>;
