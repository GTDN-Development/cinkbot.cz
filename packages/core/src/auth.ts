import { betterAuth } from "better-auth/minimal";
import { APIError } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { emailOTP } from "better-auth/plugins/email-otp";
import { organization } from "better-auth/plugins/organization";
import { memberAc, ownerAc } from "better-auth/plugins/organization/access";
import { jwt } from "better-auth/plugins/jwt";
import { oauthProvider } from "./oauth.ts";
import { sendAccountEmail, type AccountEmail } from "./smtp.ts";
import type { Database } from "@cinkbot/db";
import type { Transaction } from "./operations.ts";

export function createAuth(
  db: Database | Transaction,
  origin: string,
  secret: string,
  deliverCode: (message: Extract<AccountEmail, { otp: string }>) => Promise<void> = sendAccountEmail
) {
  if (!secret || secret.length < 32)
    throw new Error("BETTER_AUTH_SECRET must be at least 32 characters.");
  return betterAuth({
    appName: "Cinkbot",
    baseURL: new URL(origin).origin,
    secret,
    database: drizzleAdapter(db, { provider: "pg", transaction: true }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      requireEmailVerification: true,
      revokeSessionsOnPasswordReset: true,
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      async beforeEmailVerification(user) {
        // A password reset may already have verified this address in another tab.
        if (user.emailVerified) throw new APIError("BAD_REQUEST");
      },
    },
    session: { disableSessionRefresh: true },
    advanced: { ipAddress: { ipAddressHeaders: ["x-cinkbot-client-ip"] } },
    rateLimit: { enabled: true },
    disabledPaths: ["/token", "/oauth2/update-consent", "/oauth2/delete-consent"],
    plugins: [
      emailOTP({
        overrideDefaultEmailVerification: true,
        disableSignUp: true,
        otpLength: 6,
        expiresIn: 600,
        allowedAttempts: 5,
        storeOTP: "hashed",
        rateLimit: { window: 60, max: 5 },
        async sendVerificationOTP({ email, type, otp }) {
          if (type !== "email-verification" && type !== "forget-password") {
            throw new APIError("BAD_REQUEST");
          }
          // Keep the code out of the persistent mail queue. SMTP timing and
          // failures must not reveal whether the requested account exists.
          const kind = type === "forget-password" ? "reset" : "verify";
          void deliverCode({ kind, email, otp }).catch(() => {
            console.error("Could not send an account verification code.");
          });
        },
      }),
      jwt({ disableSettingJwtHeader: true }),
      oauthProvider(db, new URL(origin).origin),
      organization({
        roles: { owner: ownerAc, clerk: memberAc, accountant: memberAc },
        creatorRole: "owner",
        invitationExpiresIn: 48 * 60 * 60,
        requireEmailVerificationOnInvitation: true,
        disableOrganizationDeletion: true,
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
