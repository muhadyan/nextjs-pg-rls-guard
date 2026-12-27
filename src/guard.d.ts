export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount?: number | null;
}

export interface PgClientLike {
  query<T = Record<string, unknown>>(sql: string, params?: readonly unknown[]): Promise<QueryResult<T>>;
  release(err?: Error | boolean): void;
}

export interface PgPoolLike {
  connect(): Promise<PgClientLike>;
}

export interface RlsGuardOptions {
  readonly settingKey?: string;
  readonly statementTimeoutMs?: number | null;
  readonly defaultReadOnly?: boolean;
  readonly onRollbackError?: ((err: Error) => void) | null;
}

export interface RlsGuardConfig {
  readonly settingKey: string;
  readonly statementTimeoutMs: number | null;
  readonly defaultReadOnly: boolean;
  readonly onRollbackError: ((err: Error) => void) | null;
}

export interface TenantTxOptions {
  readonly readOnly?: boolean;
  readonly statementTimeoutMs?: number | null;
}

export interface RlsGuard {
  readonly config: RlsGuardConfig;
  withTenantTx<T>(
    tenantId: string,
    fn: (client: PgClientLike, canonicalTenantId: string) => Promise<T>,
    txOptions?: TenantTxOptions
  ): Promise<T>;
}

export function createRlsGuard(pool: PgPoolLike, options?: RlsGuardOptions): RlsGuard;
