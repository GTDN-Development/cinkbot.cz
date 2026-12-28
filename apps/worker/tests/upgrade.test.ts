import { randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { runMigrations, runOnce } from "graphile-worker";
import { expect, it, vi } from "vitest";
import { execute, issueCreditNote } from "@cinkbot/core";
import { createDatabase, invoiceDelivery, type Database } from "@cinkbot/db";
import { databaseReady, migrateDatabase } from "@cinkbot/db/migrate";
import { customerBillingFixture } from "../../../packages/core/tests/customer-billing-fixture.ts";
import { db as admin } from "../../../packages/core/tests/profile-fixture.ts";
import { deliverInvoice, type Transport } from "../src/delivery.ts";

// Use the original SQL and journal timestamps so Drizzle sees a real upgrade.
async function migrateTo0030(db: Database) {
  const source = fileURLToPath(new URL("../../../packages/db/drizzle/", import.meta.url));
  const migrationsFolder = await mkdtemp(join(tmpdir(), "cinkbot-upgrade-"));
  try {
    const journal = JSON.parse(await readFile(join(source, "meta/_journal.json"), "utf8"));
    journal.entries = journal.entries.slice(0, 31);
    expect(journal.entries.at(-1).tag).toBe("0030_fruit_palette");
    await mkdir(join(migrationsFolder, "meta"));
    await writeFile(join(migrationsFolder, "meta/_journal.json"), JSON.stringify(journal));
    for (const { tag } of journal.entries) {
      const file = tag + ".sql";
      await copyFile(join(source, file), join(migrationsFolder, file));
    }
    await migrate(db, { migrationsFolder });
    await runMigrations({ pgPool: db.$client });
  } finally {
    await rm(migrationsFolder, { recursive: true, force: true });
  }
}

async function queueLegacyMail(db: Database) {
  const { actor, organizationId, issue } = await customerBillingFixture();
  const valid = await issue(1000);
  const cancelled = await issue(1000);
  await execute(admin, actor, issueCreditNote, {
    organizationId,
    id: cancelled.id,
    version: cancelled.version,
    paymentVersion: 0,
    requestId: randomUUID(),
    issueDate: "2040-12-03",
    taxDate: "",
    reason: "Storno",
    lines: [{ id: cancelled.items[0].id, netHalere: 1000 }],
  });
  // Copy valid invoice snapshots into the columns present in the old schema.
  for (const table of ["organization", "customer", "invoice"]) {
    const key = table === "organization" ? "id" : "organization_id";
    const { rows } = await admin.$client.query(
      `select jsonb_agg(t)::text as data from ${table} t where ${key} = $1`,
      [organizationId]
    );
    await db.$client.query(
      `insert into ${table} select * from jsonb_populate_recordset(null::${table}, $1::jsonb)`,
      [rows[0].data]
    );
  }
  await db.execute(sql`
    with queued as (
      insert into invoice_delivery (organization_id, invoice_id, version, request_id, request_hash,
        recipient, subject, message, reply_to, from_address, user_id, surface)
      select organization_id, id, version, gen_random_uuid(), 'legacy', 'client@example.test',
        'Faktura', 'Dobrý den', 'supplier@example.test', 'invoices@example.test', ${actor.userId}, 'app'
      from invoice where credit_of_id is null
      returning id
    )
    select graphile_worker.add_job('send_invoice_email', json_build_object('deliveryId', id),
      job_key := 'invoice-email:' || id::text) from queued
  `);
  return { valid, cancelled };
}

it("upgrades populated 0030 and delivers only the uncredited legacy invoice", async () => {
  const name = "upgrade_" + randomUUID().replaceAll("-", "");
  const url = new URL(process.env.DATABASE_URL!);
  url.pathname = "/" + name;
  await admin.$client.query("create database " + name);
  const db = createDatabase(url.href);
  try {
    await migrateTo0030(db);
    const { valid, cancelled } = await queueLegacyMail(db);
    expect(await databaseReady(db)).toBe(false);
    await migrateDatabase(db);
    await migrateDatabase(db);
    expect(await databaseReady(db)).toBe(true);
    const queued = await db.select().from(invoiceDelivery);
    expect(queued).toHaveLength(2);
    for (const row of queued) expect(row).toMatchObject({ status: "queued", creditVersion: null });
    const send = vi.fn<Transport["send"]>(async () => "sent");
    const transport = {
      from: "invoices@example.test",
      render: async () => Buffer.from("%PDF-1.7\n\n%%EOF\n"),
      send,
    };
    await runOnce({
      pgPool: db.$client,
      concurrency: 2,
      noHandleSignals: true,
      taskList: {
        async send_invoice_email(payload, { job }) {
          await deliverInvoice(db, (payload as { deliveryId: string }).deliveryId, transport, job);
        },
      },
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1].id).toBe(valid.id);
    expect(await db.select().from(invoiceDelivery)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ invoiceId: valid.id, status: "sent" }),
        expect.objectContaining({ invoiceId: cancelled.id, status: "cancelled" }),
      ])
    );
  } finally {
    await db.$client.end();
    await admin.$client.query("drop database " + name);
  }
}, 30_000);
