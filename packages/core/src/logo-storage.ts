import { createHash } from "node:crypto";
import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from "@aws-sdk/client-s3";
import { logoMaxBytes as maxBytes } from "./supplier.ts";

const signature = Buffer.from("89504e470d0a1a0a", "hex");

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name} for logo storage.`);
  return value;
}

async function connect() {
  const endpoint = new URL(required("S3_ENDPOINT"));
  const local =
    ["127.0.0.1", "localhost", "[::1]"].includes(endpoint.hostname) ||
    (process.env.S3_COMPOSE_STORAGE === "true" && endpoint.href === "http://storage:9000/");
  if (endpoint.protocol !== "https:" && !(local && endpoint.protocol === "http:")) {
    throw new Error("Remote logo storage requires HTTPS.");
  }
  const bucket = required("S3_BUCKET");
  const client = new S3Client({
    endpoint: endpoint.href,
    region: required("S3_REGION"),
    credentials: {
      accessKeyId: required("S3_ACCESS_KEY_ID"),
      secretAccessKey: required("S3_SECRET_ACCESS_KEY"),
    },
    forcePathStyle: local,
    requestChecksumCalculation: "WHEN_REQUIRED",
    requestHandler: { connectionTimeout: 5000, requestTimeout: 20000, throwOnRequestTimeout: true },
  });

  if (local && process.env.S3_AUTO_CREATE_BUCKET === "true") {
    try {
      await client.send(new HeadBucketCommand({ Bucket: bucket }));
    } catch (error) {
      if (!(error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404))
        throw error;
      try {
        await client.send(new CreateBucketCommand({ Bucket: bucket }));
      } catch (race) {
        if (!(race instanceof S3ServiceException && race.$metadata.httpStatusCode === 409))
          throw race;
        await client.send(new HeadBucketCommand({ Bucket: bucket }));
      }
    }
  }
  return { client, bucket };
}

let connection: ReturnType<typeof connect> | undefined;
export function logoStore() {
  return (connection ??= connect().catch((error) => {
    connection = undefined;
    throw error;
  }));
}

export function logoDigest(png: Buffer) {
  if (png.length > maxBytes || !png.subarray(0, signature.length).equals(signature)) {
    throw new Error("Invalid stored logo.");
  }
  return createHash("sha256").update(png).digest("hex");
}

// Neither the original file name nor any URL supplied by a client is an object key.
export function logoObjectKey(organizationId: string, logoId: string) {
  if (!organizationId || !/^[a-f0-9]{64}$/.test(logoId)) throw new Error("Invalid logo reference.");
  return `logos/${Buffer.from(organizationId).toString("base64url")}/${logoId}.png`;
}

export async function putLogo(organizationId: string, png: Buffer) {
  const id = logoDigest(png);
  const key = logoObjectKey(organizationId, id);
  const { client, bucket } = await logoStore();
  try {
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: png,
        ContentType: "image/png",
        CacheControl: "private, no-store",
        IfNoneMatch: "*",
      })
    );
  } catch (error) {
    // Saving the same image again reuses the existing immutable object.
    if (!(error instanceof S3ServiceException && error.$metadata.httpStatusCode === 412))
      throw error;
    await getLogo(organizationId, id);
  }
  return id;
}

export async function getLogo(organizationId: string, logoId: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const key = logoObjectKey(organizationId, logoId);
  // The client is shared. Only cancel this read, never another request's setup.
  const { client, bucket } = await logoStore();
  signal?.throwIfAborted();
  const response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }), {
    abortSignal: signal,
  });
  if (!response.Body || !response.ContentLength || response.ContentLength > maxBytes) {
    if (response.Body && "destroy" in response.Body) response.Body.destroy();
    throw new Error("Invalid logo length.");
  }
  const png = Buffer.from(await response.Body.transformToByteArray());
  signal?.throwIfAborted();
  if (logoDigest(png) !== logoId) throw new Error("Stored logo does not match the invoice.");
  return png;
}
