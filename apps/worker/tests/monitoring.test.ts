import { sql } from "drizzle-orm";
import { afterEach, expect, it, vi } from "vitest";
import { databaseReady } from "@cinkbot/db/migrate";
import { db } from "../../../packages/core/tests/profile-fixture.ts";
import { reportWorkerTick, waitForSchema } from "../src/monitoring.ts";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("requires the bundled migration receipt even if a newer release has already migrated", async () => {
  const rollback = new Error("Discard test receipts");
  await expect(
    db.transaction(async (tx) => {
      expect(await databaseReady(tx)).toBe(true);
      await tx.execute(sql`
        insert into drizzle.__drizzle_migrations (id, hash, created_at)
        select -1, 'future', max(created_at) + 1 from drizzle.__drizzle_migrations
      `);
      expect(await databaseReady(tx)).toBe(true);
      await tx.execute(sql`
        update drizzle.__drizzle_migrations set hash = 'unexpected'
        where created_at = (select max(created_at) from drizzle.__drizzle_migrations where id <> -1)
      `);
      expect(await databaseReady(tx)).toBe(false);
      throw rollback;
    })
  ).rejects.toBe(rollback);
});

it("waits for migrations at startup but fails closed after one minute", async () => {
  vi.useFakeTimers();
  const ready = vi
    .fn<() => Promise<boolean>>()
    .mockRejectedValueOnce(new Error("Missing table"))
    .mockResolvedValueOnce(false)
    .mockResolvedValue(true);
  const start = waitForSchema(ready);
  await vi.advanceTimersByTimeAsync(4000);
  await start;
  expect(ready).toHaveBeenCalledTimes(3);

  const stopped = expect(waitForSchema(async () => false)).rejects.toThrow("schema is not ready");
  await vi.advanceTimersByTimeAsync(60000);
  await stopped;
});

it("reports due mail and exhausted jobs without disclosing job payloads", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const rollback = new Error("Discard test jobs");
  await expect(
    db.transaction(async (tx) => {
      await tx.execute(sql`
        select graphile_worker.add_job('send_invoice_email', '{"note":"private"}'::json,
          run_at := now() - interval '12 minutes')
      `);
      const {
        rows: [job],
      } = await tx.execute<{ id: string }>(sql`
        select id from graphile_worker.add_job('send_invoice_email', max_attempts := 1)
      `);
      await tx.execute(sql`
        select graphile_worker.reschedule_jobs(array[${job.id}::bigint], attempts := 1)
      `);
      await reportWorkerTick(tx, 0);
      const [line] = warn.mock.calls[0];
      expect(line).not.toContain("private");
      const report = JSON.parse(line);
      expect(report).toMatchObject({
        message: "Worker tick",
        issued: 0,
        completedAt: expect.any(String),
        dueRecurring: expect.any(Number),
      });
      expect(report.oldestDueMailSeconds).toBeGreaterThanOrEqual(720);
      expect(report.exhaustedJobs).toBeGreaterThanOrEqual(1);
      throw rollback;
    })
  ).rejects.toBe(rollback);
});

it("keeps the successful tick when the queue check fails", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(db, "execute").mockRejectedValueOnce(new Error("private"));
  await reportWorkerTick(db, 3);
  expect(JSON.parse(warn.mock.calls[0][0])).toEqual({
    message: "Worker tick",
    completedAt: expect.any(String),
    issued: 3,
    queueCheckFailed: true,
  });
});
