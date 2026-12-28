import fs from "node:fs";
import path from "node:path";
import { getPool, closePool, loadMigrationFiles } from "../src/lib/db";

function loadEnvLocal(): void {
  const envPath = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2];
    }
  }
}

async function main() {
  loadEnvLocal();
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS _migrations (
        name text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    const files = loadMigrationFiles();
    for (const file of files) {
      const done = await client.query(
        "SELECT 1 FROM _migrations WHERE name = $1",
        [file.name]
      );
      if (done.rowCount && done.rowCount > 0) {
        console.log(`[migrate] skipped ${file.name} (already applied)`);
        continue;
      }
      console.log(`[migrate] applying ${file.name}...`);
      await client.query("BEGIN");
      try {
        await client.query(file.sql);
        await client.query("INSERT INTO _migrations(name) VALUES ($1)", [
          file.name,
        ]);
        await client.query("COMMIT");
        console.log(`[migrate] applied ${file.name}`);
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    }
    console.log("[migrate] all migrations complete.");
  } finally {
    client.release();
    await closePool();
  }
}

main().catch((err) => {
  console.error("[migrate] failed:", err);
  process.exit(1);
});
