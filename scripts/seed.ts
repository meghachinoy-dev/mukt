import fs from "node:fs";
import path from "node:path";
import { closePool } from "../src/lib/db";
import { runSeed } from "../src/lib/seed/seed";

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
  await runSeed();
  await closePool();
}

main().catch((err) => {
  console.error("[seed] failed:", err);
  process.exit(1);
});
