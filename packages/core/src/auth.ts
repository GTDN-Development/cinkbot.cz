import { betterAuth } from "better-auth/minimal";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { organization } from "better-auth/plugins/organization";
import { memberAc, ownerAc } from "better-auth/plugins/organization/access";
import { jwt } from "better-auth/plugins/jwt";
import { oauthProvider } from "./oauth.ts";
import type { Database } from "@cinkbot/db";

export function createAuth(db: Database, origin: string, secret: string) {
  if (!secret || secret.length < 32)
    throw new Error("BETTER_AUTH_SECRET must be at least 32 characters.");
  return betterAuth({
    appName: "Cinkbot",
    baseURL: new URL(origin).origin,
    secret,
    database: drizzleAdapter(db, { provider: "pg", transaction: true }),
    emailAndPassword: { enabled: true, minPasswordLength: 10, maxPasswordLength: 128 },
    session: { disableSessionRefresh: true },
    advanced: { ipAddress: { ipAddressHeaders: ["x-cinkbot-client-ip"] } },
    rateLimit: { enabled: true },
    disabledPaths: ["/token", "/oauth2/update-consent", "/oauth2/delete-consent"],
    plugins: [
      jwt({ disableSettingJwtHeader: true }),
      oauthProvider(db, new URL(origin).origin),
      organization({
        roles: { owner: ownerAc, clerk: memberAc, accountant: memberAc },
        creatorRole: "owner",
        disableOrganizationDeletion: true,
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
