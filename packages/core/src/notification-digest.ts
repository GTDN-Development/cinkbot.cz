import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import {
  member,
  notificationPreferences as preferences,
  notificationReceipt as receipt,
  organization,
  user,
  type Database,
} from "@cinkbot/db";
import { z } from "zod";
import { notificationFeed } from "./notification-feed.ts";
import { notificationLabels, type NotificationKind } from "./notifications.ts";
import { role, type Transaction } from "./operations.ts";

type Send = (message: {
  to: string;
  text: string;
}) => Promise<"sent" | "retry" | "failed" | "unknown">;

const local = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Prague",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
});

async function recipient(tx: Transaction, memberId: string) {
  const [viewer] = await tx
    .select({
      memberId: member.id,
      organizationId: member.organizationId,
      role: member.role,
      email: user.email,
      slug: organization.slug,
      name: organization.name,
      kinds: preferences.digestKinds,
      last: preferences.lastDigestOn,
    })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .innerJoin(user, eq(user.id, member.userId))
    .innerJoin(preferences, eq(preferences.memberId, member.id))
    .where(and(eq(member.id, memberId), eq(user.emailVerified, true)))
    .for("share", { of: [member, user, organization] });
  if (
    !viewer?.kinds.length ||
    !role.safeParse(viewer.role).success ||
    !z.email().safeParse(viewer.email).success
  )
    return;
  return viewer;
}

// Roll back the claim if preparation fails. Commit before SMTP so a second
// worker or a lost SMTP receipt cannot cause a duplicate.
async function claimAndPrepare(db: Database, memberId: string, day: string, origin: string) {
  return db.transaction(async (tx) => {
    const candidate = await recipient(tx, memberId);
    if (!candidate || (candidate.last && candidate.last >= day)) return;
    const [claimed] = await tx
      .update(preferences)
      .set({ lastDigestOn: day })
      .where(
        and(
          eq(preferences.memberId, memberId),
          or(isNull(preferences.lastDigestOn), lt(preferences.lastDigestOn, day))
        )
      )
      .returning({ id: preferences.memberId });
    if (!claimed) return;
    const result = await tx.execute(sql`
      ${notificationFeed(candidate, "member")}
      insert into ${receipt} (member_id, event_id, digest_on)
      select ${memberId}, id, ${day}::date from feed
      where opened_at is null and digest_on is null and ${inArray(sql`kind`, candidate.kinds)}
      on conflict (member_id, event_id) do nothing
    `);
    if (!result.rowCount) return;

    // Recheck the address, membership, preferences and active alerts before handoff.
    const viewer = await recipient(tx, memberId);
    if (!viewer || viewer.last !== day) return;
    const { rows } = await tx.execute<{ kind: NotificationKind; count: string }>(sql`
      ${notificationFeed(viewer, "member")}
      select kind, count(*) from feed
      where opened_at is null and digest_on = ${day}::date and ${inArray(sql`kind`, viewer.kinds)}
      group by kind order by kind
    `);
    if (!rows.length) return;
    const path = "/p/" + encodeURIComponent(viewer.slug) + "/upozorneni";
    return {
      to: viewer.email,
      text: [
        "Nová upozornění pro profil „" + viewer.name.replace(/[\p{Cc}\u2028\u2029]/gu, " ") + "“",
        rows.map(({ kind, count }) => notificationLabels[kind] + " · " + count).join("\n"),
        "Otevřít upozornění v Cinkbotu\n" + new URL(path, origin).href,
        "Odběr můžete upravit v části Upozornění pod volbou Ranní souhrn.",
      ].join("\n\n"),
    };
  });
}

// Graphile runs on UTC. Accept the first tick in the local 07:00 hour, including
// a late start. A membership can receive at most one digest per Prague date.
function morning(now: Date) {
  const parts = local.formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value;
  if (get("hour") !== "07") return;
  return [get("year"), get("month"), get("day")].join("-");
}

// One low-priority job per membership keeps invoice issuance and customer
// email moving even on the single-slot standalone worker. Store no addresses.
export async function scheduleNotificationDigests(db: Database, now = new Date()) {
  const day = morning(now);
  if (!day) return;
  await db.execute(sql`
    select graphile_worker.add_job(
      'deliver_notification_digest',
      json_build_object('memberId', member_id, 'day', ${day}::text),
      priority := 10,
      max_attempts := 3,
      job_key := 'notification-digest:' || member_id || ':' || ${day}::text
    )
    from ${preferences}
    where cardinality(digest_kinds) > 0 and (last_digest_on is null or last_digest_on < ${day}::date)
  `);
}

export async function deliverNotificationDigest(
  db: Database,
  send: Send,
  job: { memberId: string; day: string },
  now = new Date()
) {
  const { memberId, day } = job;
  if (morning(now) !== day) return;
  const origin = z.url({ protocol: /^https?$/ }).safeParse(process.env.BETTER_AUTH_URL);
  if (!origin.success) return;
  const message = await claimAndPrepare(db, memberId, day, new URL(origin.data).origin);
  if (!message) return;
  const outcome = await send(message);
  if (outcome === "retry") {
    // Only a temporary, definite rejection can re-enter a later morning's digest.
    await db
      .delete(receipt)
      .where(
        and(eq(receipt.memberId, memberId), eq(receipt.digestOn, day), isNull(receipt.openedAt))
      );
  }
  if (outcome !== "sent") console.warn("Notification digest delivery", outcome);
}
