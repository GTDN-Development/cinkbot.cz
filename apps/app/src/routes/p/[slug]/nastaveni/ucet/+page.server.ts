import { fail, redirect, error, type RequestEvent } from "@sveltejs/kit";
import { normalizeAvatar, savePersonalProfile } from "@cinkbot/core/personal-profile";
import { logoMaxBytes } from "@cinkbot/core/supplier";
import { profileActions } from "#lib/server/account-actions.ts";
import { authRequest } from "#lib/server/credentials.ts";
import { identity, services } from "#lib/server/services.ts";
import type { Actions, PageServerLoad } from "./$types";

export const load: PageServerLoad = ({ url }) => ({
  passwordChanged: url.searchParams.get("heslo") === "zmeneno",
});

async function ownForm(event: RequestEvent) {
  const current = await identity(event.request.headers);
  if (!current) error(401, "Přihlaste se prosím znovu.");
  const form = await event.request.formData();
  if (form.get("userId") !== current.user.id)
    error(403, "Přihlášený účet se změnil. Načtěte stránku znovu.");
  return { user: current.user, form };
}

async function readPhoto(form: FormData) {
  const file = form.get("avatar");
  if (file instanceof File && (file.name || file.size)) {
    if (form.has("removeAvatar") || file.size > logoMaxBytes)
      return { error: "Vyberte jeden obrázek do 2 MB, nebo ho odeberte." };
    const avatar = await normalizeAvatar(Buffer.from(await file.arrayBuffer()));
    if (!avatar)
      return { error: "Fotku se nepodařilo načíst. Vyberte obrázek JPG, PNG nebo WebP do 16 Mpx." };
    return { avatar };
  }
  return { avatar: form.has("removeAvatar") ? null : undefined };
}

export const actions = {
  ...profileActions,
  async saveProfile(event) {
    const { user, form } = await ownForm(event);
    const action = "saveProfile";
    const conflict = () =>
      fail(409, { action, error: "Profil se mezitím změnil. Načtěte stránku znovu." });
    if (
      form.get("originalName") !== user.name ||
      form.get("originalAvatar") !== (user.avatar ?? "")
    )
      return conflict();
    const name = form.get("name");
    if (typeof name !== "string" || !name.trim() || name.length > 100 || /[\0\r\n]/.test(name))
      return fail(400, { action, field: "name", error: "Zadejte jméno do 100 znaků." });
    const photo = await readPhoto(form);
    if ("error" in photo) return fail(422, { action, error: photo.error });
    if (!(await savePersonalProfile(services().db, user, name.trim(), photo.avatar)))
      return conflict();
    return { action, success: "Profil byl uložen." };
  },
  async changePassword(event) {
    const { form } = await ownForm(event);
    const action = "changePassword";
    const currentPassword = form.get("currentPassword");
    const newPassword = form.get("newPassword");
    if (
      typeof currentPassword !== "string" ||
      !currentPassword ||
      currentPassword.length > 128 ||
      typeof newPassword !== "string" ||
      newPassword.length < 10 ||
      newPassword.length > 128
    )
      return fail(400, {
        action,
        error: "Vyplňte současné heslo a nové heslo o délce 10 až 128 znaků.",
      });
    if (newPassword === currentPassword)
      return fail(400, { action, error: "Nové heslo se musí lišit od současného." });
    const result = await authRequest(event, "change-password", {
      currentPassword,
      newPassword,
      revokeOtherSessions: true,
    });
    if (!result.ok) {
      if (result.status === 400 && (await result.json()).code === "INVALID_PASSWORD")
        return fail(400, { action, field: "password", error: "Současné heslo nesouhlasí." });
      return fail(result.status, {
        action,
        error:
          result.status === 429
            ? "Příliš mnoho pokusů. Počkejte chvíli a zkuste to znovu."
            : "Heslo se nepodařilo změnit. Přihlaste se znovu a opakujte akci.",
      });
    }
    // Better Auth rotates this session and revokes the old cookie.
    redirect(303, event.url.pathname + "?heslo=zmeneno");
  },
} satisfies Actions;
