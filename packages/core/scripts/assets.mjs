// The object keys and digests are part of the backup format. Never accept a filesystem path.
import { paginateListObjectsV2 } from "@aws-sdk/client-s3";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { createDatabase } from "@cinkbot/db";
import { getLogo, logoDigest, logoObjectKey, logoStore, putLogo } from "../src/logo-storage.ts";

function reference(key) {
  const match = /^logos\/([A-Za-z0-9_-]+)\/([a-f0-9]{64})\.png$/.exec(key);
  if (!match) throw new Error("Unexpected object in logo storage.");
  const profile = Buffer.from(match[1], "base64url").toString();
  if (Buffer.from(profile).toString("base64url") !== match[1])
    throw new Error("Invalid logo owner.");
  return [profile, match[2]];
}

async function backup() {
  const missing = await referencedKeys();
  const { client, bucket } = await logoStore();
  const pages = paginateListObjectsV2({ client }, { Bucket: bucket, Prefix: "logos/" });
  for await (const page of pages) {
    for (const { Key } of page.Contents ?? []) {
      const png = await getLogo(...reference(Key));
      missing.delete(Key);
      // One object at a time, including logos used only by superseded invoice revisions.
      const line = JSON.stringify([Key, png.toString("base64")]) + "\n";
      if (!process.stdout.write(line)) await once(process.stdout, "drain");
    }
  }
  if (missing.size) throw new Error(`Missing ${missing.size} referenced logos in storage.`);
}

async function restore() {
  await logoStore();
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of lines) {
    const [key, body] = JSON.parse(line);
    const [profile, digest] = reference(key);
    const png = Buffer.from(body, "base64");
    if (logoDigest(png) !== digest) throw new Error("Logo digest does not match the backup.");
    await putLogo(profile, png);
  }
  const keys = await referencedKeys();
  for (const key of keys) await getLogo(...reference(key));
  console.error(`Verified ${keys.size} referenced logos.`);
}

async function referencedKeys() {
  const db = createDatabase(process.env.DATABASE_URL);
  try {
    const { rows } = await db.$client.query(`
      select distinct organization_id, logo from (
        select organization_id, appearance->>'logoId' as logo from supplier_settings
        union all select organization_id, appearance->>'logoId' from invoice
        union all select organization_id, previous_invoice#>>'{appearance,logoId}' from invoice_change
      ) refs where logo is not null
    `);
    return new Set(rows.map(({ organization_id, logo }) => logoObjectKey(organization_id, logo)));
  } finally {
    await db.$client.end();
  }
}

switch (process.argv[2]) {
  case "init":
    await logoStore();
    break;
  case "backup":
    await backup();
    break;
  case "restore":
    await restore();
    break;
  default:
    throw new Error("Expected init, backup or restore.");
}
