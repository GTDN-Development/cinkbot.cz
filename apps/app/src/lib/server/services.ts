import { createAuth } from "@cinkbot/core";
import { createDatabase } from "@cinkbot/db";

function initialize() {
  const { DATABASE_URL, BETTER_AUTH_URL, BETTER_AUTH_SECRET } = process.env;
  if (!DATABASE_URL || !BETTER_AUTH_URL || !BETTER_AUTH_SECRET) {
    throw new Error(
      "Missing database or authentication settings. For local development run pnpm setup:app."
    );
  }
  const origin = new URL(BETTER_AUTH_URL).origin;
  const db = createDatabase(DATABASE_URL);
  const auth = createAuth(db, origin, BETTER_AUTH_SECRET);
  return { db, auth, origin };
}

let instance: ReturnType<typeof initialize> | undefined;
export function services() {
  return (instance ??= initialize());
}

export async function identity(headers: Headers) {
  const result = await services().auth.api.getSession({
    headers,
    query: { disableCookieCache: true },
  });
  if (!result) return null;
  const { id, email, name, image } = result.user;
  const avatar = image && /^\/profil\/avatar\/[0-9a-f-]{36}$/.test(image) ? image : null;
  return {
    user: { id, email, name, avatar },
    emailVerified: result.user.emailVerified,
    actor: { userId: id, sessionId: result.session.id },
    active: result.session.activeOrganizationId,
  };
}
