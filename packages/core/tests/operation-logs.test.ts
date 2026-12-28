import { expect, it, vi } from "vitest";
import { prepareInvoice } from "../src/invoice-operations.ts";
import { execute } from "../src/operations.ts";
import { db, delegateGrant, fixture } from "./profile-fixture.ts";

it("reports MCP outcomes without logging input, output or identity", async () => {
  const profile = await fixture();
  const actor = await delegateGrant(profile, ["invoice:write"]);
  const input = { organizationId: profile.organizationId };
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  try {
    vi.stubEnv("CINKBOT_LOG_OPERATIONS", "0");
    await execute(db, actor, prepareInvoice, input);
    expect(log).not.toHaveBeenCalled();
    vi.stubEnv("CINKBOT_LOG_OPERATIONS", "1");
    await execute(db, actor, prepareInvoice, input);
    await expect(
      execute(db, actor, prepareInvoice, { ...input, secret: "sensitive" })
    ).rejects.toMatchObject({ code: "invalid_input" });
    await expect(
      execute(db, actor, prepareInvoice, { organizationId: profile.other })
    ).rejects.toMatchObject({ code: "access_denied" });
    expect(log.mock.calls.map(([line]) => JSON.parse(line))).toEqual(
      ["ok", "invalid_input", "access_denied"].map((outcome) => ({
        message: "Operation",
        operation: "prepare_invoice",
        surface: "mcp",
        durationMs: expect.any(Number),
        outcome,
      }))
    );
  } finally {
    log.mockRestore();
    vi.unstubAllEnvs();
  }
});
