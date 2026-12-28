import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { member } from "@cinkbot/db";
import { db, fixture } from "./profile-fixture.ts";
import { storeLogo } from "../src/logos.ts";
import { execute } from "../src/operations.ts";
import { defaultSupplierSettings } from "../src/supplier.ts";
import { readSupplierSettings, updateSupplierSettings } from "../src/supplier-operations.ts";

vi.mock("../src/logos.ts", () => ({ storeLogo: vi.fn() }));

it.each(["settings", "membership"] as const)(
  "releases the profile during uploads and rechecks %s on commit",
  async (change) => {
    const { actor, organizationId, memberId } = await fixture();
    const settings = defaultSupplierSettings(organizationId, "Firma");
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<string>();
    const upload = vi.mocked(storeLogo).mockImplementationOnce(async () => {
      started.resolve();
      return finish.promise;
    });
    const image = { ...settings, logoChange: "AAAA" };
    await expect(
      execute(db, actor, updateSupplierSettings, { ...image, version: 1 })
    ).rejects.toMatchObject({ code: "conflict" });
    expect(upload).not.toHaveBeenCalled();
    const saving = execute(db, actor, updateSupplierSettings, image);
    try {
      await started.promise;
      // Both operations must be able to finish while the PUT is outstanding.
      if (change === "settings") await execute(db, actor, updateSupplierSettings, settings);
      else await db.delete(member).where(eq(member.id, memberId));
    } finally {
      finish.resolve("d".repeat(64));
    }
    await expect(saving).rejects.toMatchObject({
      code: change === "settings" ? "conflict" : "access_denied",
    });
    if (change === "settings") {
      const saved = await execute(db, actor, readSupplierSettings, { organizationId });
      expect(saved.version).toBe(1);
      expect(saved.appearance.logoId).toBeUndefined();
    }
    upload.mockReset();
  }
);
