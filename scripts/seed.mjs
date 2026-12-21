#!/usr/bin/env node
/**
 * Idempotent demo seed. All identities are fictional @example.com accounts.
 * Fixed UUIDs let the seed update its own records without touching anything else.
 */
import pg from "pg";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is required to run the seed script.");
  process.exit(1);
}

const pool = new pg.Pool({ connectionString, max: 1 });

const ORG_ID = "00000000-0000-4000-8000-000000000001";
const USERS = {
  admin: { id: "11111111-1111-4111-8111-111111111111", email: "admin@example.com", name: "Demo Admin", role: "admin" },
  tech: { id: "22222222-2222-4222-8222-222222222222", email: "technician@example.com", name: "Demo Technician", role: "technician" },
  requester: { id: "33333333-3333-4333-8333-333333333333", email: "requester@example.com", name: "Demo Requester", role: "requester" },
  requester2: { id: "44444444-4444-4444-8444-444444444444", email: "requester2@example.com", name: "Second Requester", role: "requester" },
};

const ASSETS = [
  { id: "a0000000-0000-4000-8000-000000000001", code: "FAC-001", name: "Main Boiler", category: "Mechanical", location: "Rooftop Plant Room", status: "active", notes: "Primary hydronic boiler serving the main building." },
  { id: "a0000000-0000-4000-8000-000000000002", code: "HVAC-014", name: "Rooftop Air Handler 2", category: "HVAC", location: "Roof North", status: "active", notes: "Serves east wing offices and the training room." },
  { id: "a0000000-0000-4000-8000-000000000003", code: "ELEC-007", name: "Main Distribution Board", category: "Electrical", location: "Basement Level B1", status: "active", notes: "Three-phase distribution board, annual thermographic scan due Q2." },
  { id: "a0000000-0000-4000-8000-000000000004", code: "LIFT-002", name: "Passenger Lift A", category: "Vertical Transport", location: "Lobby Core", status: "in_maintenance", notes: "Four-stop passenger lift. Service contract covers door operators." },
  { id: "a0000000-0000-4000-8000-000000000005", code: "PUMP-005", name: "Sump Pump Station", category: "Plumbing", location: "Basement Level B2", status: "active", notes: "Twin pump station with float switch alarm." },
  { id: "a0000000-0000-4000-8000-000000000006", code: "SEC-011", name: "Loading Dock Gate", category: "Security & Access", location: "Loading Dock", status: "retired", notes: "Decommissioned roller gate replaced by the new barrier in 2024." },
  { id: "a0000000-0000-4000-8000-000000000007", code: "FIRE-003", name: "Fire Panel Zone Controller", category: "Life Safety", location: "Ground Floor Reception", status: "active", notes: "Addressable fire panel covering zones 1-12." },
  { id: "a0000000-0000-4000-8000-000000000008", code: "FLEET-009", name: "Service Van 04", category: "Fleet", location: "Bay 2", status: "in_maintenance", notes: "Used by the mobile maintenance team for call-outs." },
];

const now = Date.now();
const minutesAgo = (minutes) => new Date(now - minutes * 60 * 1000);

const TICKETS = [
  {
    id: "b0000000-0000-4000-8000-000000000001",
    title: "Lift A intermittently stopping between floors",
    description: "Operators report the car stopping between levels 2 and 3 during the morning peak, then resuming after the doors cycle. No passengers were trapped. Please inspect the door sensors and controller logs.",
    priority: "urgent",
    status: "in_progress",
    assetId: ASSETS[3].id,
    createdById: USERS.requester.id,
    assignedToId: USERS.tech.id,
    createdAt: minutesAgo(190),
    updatedAt: minutesAgo(12),
    resolvedAt: null,
    closedAt: null,
  },
  {
    id: "b0000000-0000-4000-8000-000000000002",
    title: "Rooftop air handler 2 vibrating at start-up",
    description: "A pronounced vibration starts when AHU-2 ramps up and settles after about a minute. It is noticeable in the east wing ceiling. Could be a belt, bearing or loose mount.",
    priority: "high",
    status: "open",
    assetId: ASSETS[1].id,
    createdById: USERS.requester.id,
    assignedToId: null,
    createdAt: minutesAgo(140),
    updatedAt: minutesAgo(25),
    resolvedAt: null,
    closedAt: null,
  },
  {
    id: "b0000000-0000-4000-8000-000000000003",
    title: "Basement sump pump alarm not clearing",
    description: "The sump pump alarm beacon in B2 stays lit even after the pit level drops. The pumps themselves run normally. Suspect a faulty float switch.",
    priority: "high",
    status: "open",
    assetId: ASSETS[4].id,
    createdById: USERS.requester.id,
    assignedToId: null,
    createdAt: minutesAgo(260),
    updatedAt: minutesAgo(120),
    resolvedAt: null,
    closedAt: null,
  },
  {
    id: "b0000000-0000-4000-8000-000000000004",
    title: "Quarterly fire panel inspection",
    description: "Complete the quarterly walk test of zones 1-12 and confirm the panel logs are clear. Record any faulty sounders or call points.",
    priority: "medium",
    status: "resolved",
    assetId: ASSETS[6].id,
    createdById: USERS.requester.id,
    assignedToId: USERS.tech.id,
    createdAt: minutesAgo(2880),
    updatedAt: minutesAgo(300),
    resolvedAt: minutesAgo(300),
    closedAt: null,
  },
  {
    id: "b0000000-0000-4000-8000-000000000005",
    title: "Reception light flicker near west entrance",
    description: "Two ceiling panels flicker when the automatic doors open. Suspect a loose driver connection.",
    priority: "low",
    status: "closed",
    assetId: ASSETS[2].id,
    createdById: USERS.requester.id,
    assignedToId: USERS.tech.id,
    createdAt: minutesAgo(4320),
    updatedAt: minutesAgo(2880),
    resolvedAt: minutesAgo(3100),
    closedAt: minutesAgo(2880),
  },
  {
    id: "b0000000-0000-4000-8000-000000000006",
    title: "Service Van 04 brake warning light",
    description: "The brake warning light stays on after start-up and the pedal feels soft at low speed. The van is parked in Bay 2 and should not be used for call-outs until checked.",
    priority: "medium",
    status: "open",
    assetId: ASSETS[7].id,
    createdById: USERS.requester2.id,
    assignedToId: null,
    createdAt: minutesAgo(75),
    updatedAt: minutesAgo(40),
    resolvedAt: null,
    closedAt: null,
  },
  {
    id: "b0000000-0000-4000-8000-000000000007",
    title: "Loading dock gate sensor misaligned",
    description: "The dock gate reverses before fully closing and the safety sensor bracket looks bent. Gate still opens normally with the remote.",
    priority: "medium",
    status: "in_progress",
    assetId: ASSETS[5].id,
    createdById: USERS.requester2.id,
    assignedToId: USERS.tech.id,
    createdAt: minutesAgo(420),
    updatedAt: minutesAgo(65),
    resolvedAt: null,
    closedAt: null,
  },
  {
    id: "b0000000-0000-4000-8000-000000000008",
    title: "Boiler pressure reading drift",
    description: "The boiler gauge reads 0.4 bar higher than the test gauge on the same manifold. Pressure holds steady; likely a sensor calibration issue.",
    priority: "high",
    status: "open",
    assetId: ASSETS[0].id,
    createdById: USERS.requester.id,
    assignedToId: null,
    createdAt: minutesAgo(360),
    updatedAt: minutesAgo(180),
    resolvedAt: null,
    closedAt: null,
  },
  {
    id: "b0000000-0000-4000-8000-000000000009",
    title: "Quarterly HVAC filter replacement",
    description: "Replace pre-filters and bag filters on AHU-2 and log the differential pressure readings after restart.",
    priority: "medium",
    status: "closed",
    assetId: ASSETS[1].id,
    createdById: USERS.admin.id,
    assignedToId: USERS.tech.id,
    createdAt: minutesAgo(10080),
    updatedAt: minutesAgo(8640),
    resolvedAt: minutesAgo(9000),
    closedAt: minutesAgo(8640),
  },
];

const COMMENTS = [
  { id: "c0000000-0000-4000-8000-000000000001", ticket: 0, author: USERS.admin, body: "Assigned to Demo Technician. Lift vendor has been notified as a precaution; please check the door sensor alignment first.", at: minutesAgo(160) },
  { id: "c0000000-0000-4000-8000-000000000002", ticket: 0, author: USERS.tech, body: "On site. Controller log shows three door-reopen faults between 08:10 and 08:40. Inspecting the lower door track now.", at: minutesAgo(14) },
  { id: "c0000000-0000-4000-8000-000000000003", ticket: 1, author: USERS.admin, body: "Thanks for the report. Please keep AHU-2 running for now and avoid the plant room while it is being looked at.", at: minutesAgo(110) },
  { id: "c0000000-0000-4000-8000-000000000004", ticket: 3, author: USERS.tech, body: "All 12 zones tested. Zone 7 sounder was weak but still audible; noted for replacement next quarter.", at: minutesAgo(330) },
  { id: "c0000000-0000-4000-8000-000000000005", ticket: 6, author: USERS.tech, body: "Bracket is bent about 15 degrees. Straightened it temporarily and ordered the replacement kit for Thursday.", at: minutesAgo(70) },
  { id: "c0000000-0000-4000-8000-000000000006", ticket: 6, author: USERS.requester2, body: "Confirmed the gate closes fully now. Keep the ticket open until the new bracket is fitted.", at: minutesAgo(55) },
  { id: "c0000000-0000-4000-8000-000000000007", ticket: 4, author: USERS.tech, body: "Re-seated the LED driver connector and replaced one panel. No flicker after 24 hours.", at: minutesAgo(3100) },
  { id: "c0000000-0000-4000-8000-000000000008", ticket: 4, author: USERS.admin, body: "Verified with reception and closing the ticket.", at: minutesAgo(2880) },
  { id: "c0000000-0000-4000-8000-000000000009", ticket: 8, author: USERS.tech, body: "All filters replaced. Differential pressure is within range on both stages.", at: minutesAgo(9050) },
];

async function upsertUser(client, user) {
  await client.query(
    `INSERT INTO users (id, email, name, role, is_active)
     VALUES ($1, $2, $3, $4, true)
     ON CONFLICT (id) DO UPDATE
       SET email = EXCLUDED.email, name = EXCLUDED.name, role = EXCLUDED.role, is_active = true, updated_at = now()`,
    [user.id, user.email, user.name, user.role],
  );
}

async function upsertAsset(client, asset, adminId) {
  await client.query(
    `INSERT INTO assets (id, name, code, location, status, category, notes, created_by_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (id) DO UPDATE
       SET name = EXCLUDED.name, code = EXCLUDED.code, location = EXCLUDED.location, status = EXCLUDED.status,
           category = EXCLUDED.category, notes = EXCLUDED.notes, updated_at = now()`,
    [asset.id, asset.name, asset.code, asset.location, asset.status, asset.category, asset.notes, adminId],
  );
}

async function upsertTicket(client, ticket) {
  await client.query(
    `INSERT INTO tickets (id, title, description, priority, status, asset_id, created_by_id, assigned_to_id, resolved_at, closed_at, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     ON CONFLICT (id) DO UPDATE
       SET title = EXCLUDED.title, description = EXCLUDED.description, priority = EXCLUDED.priority, status = EXCLUDED.status,
           asset_id = EXCLUDED.asset_id, created_by_id = EXCLUDED.created_by_id, assigned_to_id = EXCLUDED.assigned_to_id,
           resolved_at = EXCLUDED.resolved_at, closed_at = EXCLUDED.closed_at, created_at = EXCLUDED.created_at, updated_at = EXCLUDED.updated_at`,
    [
      ticket.id,
      ticket.title,
      ticket.description,
      ticket.priority,
      ticket.status,
      ticket.assetId,
      ticket.createdById,
      ticket.assignedToId,
      ticket.resolvedAt,
      ticket.closedAt,
      ticket.createdAt,
      ticket.updatedAt,
    ],
  );
}

async function main() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO organizations (id, name) VALUES ($1, $2)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [ORG_ID, process.env.ORG_NAME?.trim() || "Demo Org"],
    );
    for (const user of Object.values(USERS)) await upsertUser(client, user);
    for (const asset of ASSETS) await upsertAsset(client, asset, USERS.admin.id);
    for (const ticket of TICKETS) await upsertTicket(client, ticket);
    for (const comment of COMMENTS) {
      const ticket = TICKETS[comment.ticket];
      await client.query(
        `INSERT INTO ticket_comments (id, ticket_id, author_id, body, created_at)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (id) DO UPDATE SET body = EXCLUDED.body, created_at = EXCLUDED.created_at`,
        [comment.id, ticket.id, comment.author.id, comment.body, comment.at],
      );
    }
    await client.query("COMMIT");
    console.log(
      `Seed complete: 1 organization, ${Object.keys(USERS).length} demo users, ${ASSETS.length} assets, ${TICKETS.length} tickets, ${COMMENTS.length} comments.`,
    );
    console.log("Demo accounts: admin@example.com, technician@example.com, requester@example.com, requester2@example.com");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

try {
  await main();
} catch (error) {
  console.error("Seed failed:", error instanceof Error ? error.message : "unknown error");
  process.exitCode = 1;
} finally {
  await pool.end();
}
