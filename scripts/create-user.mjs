#!/usr/bin/env node
/**
 * Provision or update a user for a self-hosted instance.
 * Usage: node scripts/create-user.mjs --email ops@your-domain.tld --name "Ops Lead" --role admin
 */
import pg from "pg";

const ROLES = new Set(["admin", "technician", "requester"]);
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parseArgs(argv) {
  const values = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      values[key] = "";
    } else {
      values[key] = next;
      i += 1;
    }
  }
  return values;
}

const args = parseArgs(process.argv.slice(2));
const email = (args.email || "").trim().toLowerCase();
const name = (args.name || "").trim();
const role = (args.role || "").trim().toLowerCase();

if (!EMAIL_PATTERN.test(email) || email.length > 254) {
  console.error("Provide a valid --email.");
  process.exit(1);
}
if (name.length < 1 || name.length > 80) {
  console.error("Provide --name between 1 and 80 characters.");
  process.exit(1);
}
if (!ROLES.has(role)) {
  console.error("Provide --role as one of: admin, technician, requester.");
  process.exit(1);
}

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is required.");
  process.exit(1);
}

const pool = new pg.Pool({ connectionString, max: 1 });
try {
  const orgName = (process.env.ORG_NAME || "OpsDeck").trim().slice(0, 80) || "OpsDeck";
  await pool.query(
    `INSERT INTO organizations (name)
     SELECT $1 WHERE NOT EXISTS (SELECT 1 FROM organizations)`,
    [orgName],
  );
  const result = await pool.query(
    `INSERT INTO users (email, name, role, is_active)
     VALUES ($1, $2, $3, true)
     ON CONFLICT (email) DO UPDATE
       SET name = EXCLUDED.name, role = EXCLUDED.role, is_active = true, updated_at = now()
     RETURNING id, email, name, role`,
    [email, name, role],
  );
  const user = result.rows[0];
  console.log(`User ready: ${user.email} (${user.role}) — ${user.name}`);
} catch (error) {
  console.error("Could not create user:", error instanceof Error ? error.message : "unknown error");
  process.exitCode = 1;
} finally {
  await pool.end();
}
