import { eq } from "drizzle-orm";
import { z } from "zod";
import { notificationPreferences as prefs } from "@cinkbot/db";
import { businessInput, defineOperation, OperationError } from "./operations.ts";
import { notificationKind } from "./notifications.ts";
import { availableKinds } from "./notification-feed.ts";
import { reportPeriod } from "./report-period.ts";

// Defaults belong to this membership. Explicit links and device-specific choices
// (including custom date windows) take precedence over defaults.
export const preferenceDefaults = z.strictObject({
  theme: z.enum(["light", "dark", "system"]).optional(),
  overview: reportPeriod.optional(),
  invoices: reportPeriod.optional(),
  customers: reportPeriod.optional(),
  contact: reportPeriod.optional(),
  quarters: z.boolean().optional(),
  hideInvoicesReport: z.boolean().optional(),
  hideCustomersReport: z.boolean().optional(),
});
export type PreferenceDefaults = z.output<typeof preferenceDefaults>;

const kinds = notificationKind.array().max(notificationKind.options.length);
const output = z.strictObject({
  version: z.int().nonnegative(),
  availableDigestKinds: kinds,
  digestKinds: kinds,
  defaults: preferenceDefaults,
});

export const readPreferences = defineOperation({
  name: "read_preferences",
  permission: "preferences:read",
  kind: "read",
  description:
    "Read your morning email choices and profile defaults. Explicit browser choices and URL filters take precedence. No alerts or bank details.",
  input: businessInput,
  output,
  async run({ tx, memberId, business }) {
    const [row] = await tx.select().from(prefs).where(eq(prefs.memberId, memberId));
    const availableDigestKinds = availableKinds(business.role);
    return {
      version: row?.version ?? 0,
      availableDigestKinds,
      digestKinds: availableDigestKinds.filter((k) => row?.digestKinds.includes(k)),
      defaults: preferenceDefaults.parse(row?.defaults ?? {}),
    };
  },
});

export const updatePreferences = defineOperation({
  name: "update_preferences",
  permission: "preferences:write",
  additionalPermissions: ["preferences:read"],
  kind: "write",
  description:
    "Change your own preferences at the current version. Each supplied field replaces its full value. An empty digestKinds disables the morning email. An empty defaults object restores screen defaults.",
  input: businessInput
    .extend({
      version: output.shape.version,
      digestKinds: kinds.optional(),
      defaults: preferenceDefaults.optional(),
    })
    .refine((v) => v.digestKinds !== undefined || v.defaults !== undefined),
  output,
  async run(context, { organizationId, version, defaults, digestKinds }) {
    const { tx, memberId } = context;
    const before = await readPreferences.run(context, { organizationId });
    if (before.version !== version) throw new OperationError("conflict");
    if (
      digestKinds &&
      (new Set(digestKinds).size !== digestKinds.length ||
        digestKinds.some((k) => !before.availableDigestKinds.includes(k)))
    )
      throw new OperationError("invalid_input");
    const values = { version: version + 1, defaults, digestKinds };
    // A preference change must not reset the worker's lastDigestOn marker.
    await tx
      .insert(prefs)
      .values({ memberId, ...values })
      .onConflictDoUpdate({ target: prefs.memberId, set: values });
    return readPreferences.run(context, { organizationId });
  },
});
