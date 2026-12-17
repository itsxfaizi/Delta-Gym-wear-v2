/**
 * Journal-verified Drizzle migration runner supporting both fresh installs and
 * existing unjournaled Postgres schemas (where 0000..0003 were applied via psql).
 *
 * Usage:
 *   DATABASE_URL=postgres://... node scripts/migrate.mjs
 *   node scripts/migrate.mjs --check-only
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { drizzle } from "drizzle-orm/postgres-js";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsFolder = path.resolve(__dirname, "../db/migrations");
const journalPath = path.join(migrationsFolder, "meta", "_journal.json");

export function verifyMigrationJournal() {
  const journal = JSON.parse(fs.readFileSync(journalPath, "utf8"));
  const sqlFiles = fs
    .readdirSync(migrationsFolder)
    .filter((file) => file.endsWith(".sql"))
    .sort();
  const entries = journal.entries ?? [];

  if (entries.length !== sqlFiles.length) {
    throw new Error(
      `Migration journal mismatch: ${entries.length} journal entries vs ${sqlFiles.length} SQL files`,
    );
  }

  let prevWhen = -1;
  entries.forEach((entry, idx) => {
    const expectedFile = `${entry.tag}.sql`;
    if (entry.idx !== idx) {
      throw new Error(`Journal idx mismatch at ${entry.tag}: expected ${idx}, got ${entry.idx}`);
    }
    if (sqlFiles[idx] !== expectedFile) {
      throw new Error(`Journal order mismatch at index ${idx}: ${expectedFile} vs ${sqlFiles[idx]}`);
    }
    if (typeof entry.when !== "number" || entry.when <= prevWhen) {
      throw new Error(`Journal timestamp must strictly increase at ${entry.tag}`);
    }
    prevWhen = entry.when;
  });

  const parsed = readMigrationFiles({ migrationsFolder });
  if (parsed.length !== sqlFiles.length) {
    throw new Error(`Drizzle readMigrationFiles read ${parsed.length} of ${sqlFiles.length} migrations`);
  }
  return { entries, parsed };
}

const { entries, parsed } = verifyMigrationJournal();

if (process.argv.includes("--check-only")) {
  console.log(`Verified ${entries.length} migrations in meta/_journal.json`);
  process.exit(0);
}

const dbUrl = process.env.DATABASE_URL || process.env.DB_URL;
if (!dbUrl) {
  console.error("DATABASE_URL (or DB_URL) is required");
  process.exit(1);
}

const host = new URL(dbUrl).hostname;
const isLocal = ["127.0.0.1", "localhost", "::1", "[::1]"].includes(host);
const sql = postgres(dbUrl, {
  ssl: isLocal ? false : "require",
  max: 1,
  connect_timeout: 30,
  onnotice: () => {},
});

try {
  await sql`create schema if not exists drizzle`;
  await sql`
    create table if not exists drizzle.__drizzle_migrations (
      id serial primary key,
      hash text not null,
      created_at bigint
    )
  `;

  const [{ count }] = await sql`select count(*)::int as count from drizzle.__drizzle_migrations`;
  if (count === 0) {
    // Detect historical migrations already present on pre-journaled databases so
    // historical non-idempotent DDL (0000..0003) is preserved untouched.
    const probes = [
      async () => {
        const [r] = await sql`select to_regclass('public.tenants') is not null as ok`;
        return Boolean(r?.ok);
      },
      async () => {
        const [r] = await sql`select to_regclass('public.orders') is not null as ok`;
        return Boolean(r?.ok);
      },
      async () => {
        const [r] = await sql`select to_regclass('public.order_ops') is not null as ok`;
        return Boolean(r?.ok);
      },
      async () => {
        const [r] = await sql`
          select exists (
            select 1 from information_schema.columns
            where table_schema = 'public' and table_name = 'orders' and column_name = 'checkout_key_hash'
          ) as ok
        `;
        return Boolean(r?.ok);
      },
      async () => {
        const [r] = await sql`
          select to_regclass('public.rate_limits') is not null and exists (
            select 1 from information_schema.columns
            where table_schema = 'public' and table_name = 'orders' and column_name = 'checkout_request_hash'
          ) as ok
        `;
        return Boolean(r?.ok);
      },
    ];

    for (let i = 0; i < parsed.length; i++) {
      const present = probes[i] ? await probes[i]() : false;
      if (!present) break;
      await sql`
        insert into drizzle.__drizzle_migrations (hash, created_at)
        values (${parsed[i].hash}, ${parsed[i].folderMillis})
      `;
    }
  }

  const db = drizzle(sql);
  await migrate(db, { migrationsFolder });
  const [{ total }] = await sql`select count(*)::int as total from drizzle.__drizzle_migrations`;
  console.log(`Migrations up to date (${total}/${entries.length} recorded).`);
} finally {
  await sql.end({ timeout: 5 });
}
