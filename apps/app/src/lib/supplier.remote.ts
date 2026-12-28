import { command, getRequestEvent, query } from "$app/server";
import { error } from "@sveltejs/kit";
import { z } from "zod";
import {
  execute,
  OperationError,
  previewVatChange,
  readSupplierSettings,
  updateBillingProfile,
  updateBusinessProfile,
  updateSupplierSettings,
} from "@cinkbot/core";
import { LogoError } from "@cinkbot/core/logos";
import { normalizeAvatar } from "@cinkbot/core/personal-profile";
import { supplierWrite } from "@cinkbot/core/supplier";
import { read } from "./server/run.ts";
import { identity, services } from "./server/services.ts";

async function actor() {
  const current = await identity(getRequestEvent().request.headers);
  if (!current) error(401, "Přihlaste se prosím znovu.");
  return current.actor;
}

export const getSupplierSettings = query(readSupplierSettings.input, (input) =>
  read(readSupplierSettings, input)
);

export const getVatImpact = query(previewVatChange.input, (input) => read(previewVatChange, input));

const billingProfile = z.strictObject({
  settings: supplierWrite,
  userId: z.string(),
  expectedSlug: z.string(),
  slug: z.string(),
  profileColor: updateBusinessProfile.input.shape.profileColor,
  originalAvatar: z.string().nullable(),
  avatar: z.instanceof(Uint8Array).nullable().optional(),
});

export const saveSupplierSettings = command(
  z.union([updateSupplierSettings.input, billingProfile]),
  async (input) => {
    try {
      const current = await actor();
      if ("settings" in input) {
        if (current.userId !== input.userId) throw new OperationError("access_denied");
        const { organizationId } = input.settings;
        const webp = input.avatar ? await normalizeAvatar(Buffer.from(input.avatar)) : input.avatar;
        if (input.avatar && !webp) return { ok: false, reason: "invalid_avatar" } as const;
        const settings = await execute(services().db, current, updateBillingProfile, {
          organizationId,
          settings: input.settings,
          profile: {
            expectedSlug: input.expectedSlug,
            slug: input.slug,
            profileColor: input.profileColor,
            avatar: webp === undefined ? undefined : { expectedId: input.originalAvatar, webp },
          },
        });
        return { ok: true, settings } as const;
      }
      const settings = await execute(services().db, current, updateSupplierSettings, input);
      return { ok: true, settings } as const;
    } catch (cause) {
      if (cause instanceof OperationError || cause instanceof LogoError)
        return { ok: false, reason: cause.code } as const;
      throw cause;
    }
  }
);
