import { randomUUID } from "node:crypto";
import { afterAll } from "vitest";
import {
  createDatabase,
  member,
  organization,
  session,
  user,
  integrationGrant,
  oauthClient,
  oauthConsent,
} from "@cinkbot/db";
import type { OAuthActor } from "../src/operations.ts";

if (process.env.CINKBOT_TEST_DB !== "1")
  throw new Error("Run pnpm test from the workspace root with Docker running.");
export const db = createDatabase(process.env.DATABASE_URL!);
afterAll(() => db.$client.end());

// Give one user access to two profiles so a wrong ID cannot be hidden by a membership failure.
export async function fixture(role = "owner") {
  const actor = { userId: randomUUID(), sessionId: randomUUID() };
  const organizationId = randomUUID();
  const other = randomUUID();
  const memberId = randomUUID();
  await db.insert(user).values({
    id: actor.userId,
    name: "Test",
    email: actor.userId + "@example.test",
  });
  await db.insert(session).values({
    id: actor.sessionId,
    userId: actor.userId,
    token: randomUUID(),
    expiresAt: new Date(Date.now() + 3600000),
  });
  await db
    .insert(organization)
    .values(
      [organizationId, other].map((id) => ({ id, slug: id, name: id, createdAt: new Date() }))
    );
  await db.insert(member).values([
    { id: memberId, organizationId, userId: actor.userId, role, createdAt: new Date() },
    {
      id: randomUUID(),
      organizationId: other,
      userId: actor.userId,
      role: "owner",
      createdAt: new Date(),
    },
  ]);
  return { actor, organizationId, other, memberId };
}

export async function delegateGrant(
  { actor, memberId, organizationId }: Awaited<ReturnType<typeof fixture>>,
  scopes: string[]
) {
  const userId = actor.userId;
  const grantId = randomUUID();
  const clientId = randomUUID();
  const delegate: OAuthActor = {
    userId,
    surface: "mcp",
    oauth: {
      organizationId,
      grantId,
      clientId,
      scopes,
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
    },
  };
  await db
    .insert(oauthClient)
    .values({ id: randomUUID(), clientId, redirectUris: ["https://example.test/"] });
  await db.insert(integrationGrant).values({ id: grantId, memberId });
  await db.insert(oauthConsent).values({
    id: randomUUID(),
    referenceId: grantId,
    clientId,
    userId,
    scopes,
    resources: ["https://example.test/mcp"],
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return delegate;
}
