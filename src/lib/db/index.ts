import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";
import fs from "node:fs";
import path from "node:path";

export type AppRole = "owner" | "office" | "technician";

export interface OrgContext {
  orgId: string;
  memberId: string;
  role: AppRole;
}

export interface DbClient {
  query<T extends QueryResultRow = Record<string, unknown>>(
    text: string,
    values?: unknown[]
  ): Promise<QueryResult<T>>;
}

declare global {
  var __muktPgPool: Pool | undefined;
}

export function getDatabaseUrl(): string {
  return (
    process.env.DATABASE_URL ||
    "postgresql://postgres:postgres@localhost:54322/mukt"
  );
}

export function getPool(): Pool {
  if (!global.__muktPgPool) {
    global.__muktPgPool = new Pool({
      connectionString: getDatabaseUrl(),
      max: 25,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    });
  }
  return global.__muktPgPool;
}

export async function closePool(): Promise<void> {
  if (global.__muktPgPool) {
    const p = global.__muktPgPool;
    global.__muktPgPool = undefined;
    await p.end();
  }
}

/**
 * Executes a callback inside a transaction under the non-superuser `mukt_app`
 * role with `app.org_id`, `app.member_id`, and `app.role` set locally so
 * PostgreSQL FORCE ROW LEVEL SECURITY strictly applies to every statement.
 */
export async function withOrgContext<T>(
  ctx: OrgContext,
  fn: (client: DbClient) => Promise<T>
): Promise<T> {
  const pool = getPool();
  const client: PoolClient = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE mukt_app");
    await client.query(
      "SELECT set_config('app.org_id', $1, true), set_config('app.member_id', $2, true), set_config('app.role', $3, true)",
      [ctx.orgId, ctx.memberId, ctx.role]
    );
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Executes a callback with the database owner connection.
 * Reserved strictly for auth login, public link token-hash lookup,
 * webhooks, background jobs, migrations, and seeding.
 */
export async function withServiceContext<T>(
  fn: (client: DbClient) => Promise<T>
): Promise<T> {
  const pool = getPool();
  const client: PoolClient = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Lightweight standalone query helper for scripts/auth lookups.
 */
export async function serviceQuery<T extends QueryResultRow = Record<string, unknown>>(
  text: string,
  values?: unknown[]
): Promise<QueryResult<T>> {
  return getPool().query<T>(text, values);
}

/**
 * Helper to load SQL migration files in order.
 */
export function loadMigrationFiles(): { name: string; sql: string }[] {
  const dir = path.resolve(process.cwd(), "supabase/migrations");
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((name) => ({
      name,
      sql: fs.readFileSync(path.join(dir, name), "utf8"),
    }));
}
