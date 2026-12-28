import { getRequestEvent } from "$app/server";
import { error } from "@sveltejs/kit";
import { execute, OperationError } from "@cinkbot/core";
import type { z } from "zod";
import { measureRead, readIdentity } from "./read-request.ts";
import { services } from "./services.ts";

type Action<I extends z.ZodType<{ organizationId: string }>, O extends z.ZodType> = Parameters<
  typeof execute<I, O>
>[2];

async function run<I extends z.ZodType<{ organizationId: string }>, O extends z.ZodType>(
  operation: Action<I, O>,
  input: z.input<I>,
  expectedUserId?: string
) {
  const { request } = getRequestEvent();
  const current = await readIdentity(request);
  if (!current || (expectedUserId !== undefined && expectedUserId !== current.user.id))
    error(401, "Přihlaste se prosím znovu.");
  return measureRead(request, operation.name, () =>
    execute(services().db, current.actor, operation, input)
  );
}

export async function read<I extends z.ZodType<{ organizationId: string }>, O extends z.ZodType>(
  operation: Action<I, O>,
  input: z.input<I>
) {
  try {
    return await run(operation, input);
  } catch (cause) {
    if (cause instanceof OperationError && cause.code === "conflict")
      error(409, "Údaje se mezitím změnily.");
    if (cause instanceof OperationError)
      error(cause.code === "not_found" ? 404 : 403, "Údaje nejsou dostupné.");
    throw cause;
  }
}

export async function write<I extends z.ZodType<{ organizationId: string }>, O extends z.ZodType>(
  operation: Action<I, O>,
  input: z.input<I>,
  expectedUserId?: string
) {
  try {
    return { ok: true, record: await run(operation, input, expectedUserId) } as const;
  } catch (cause) {
    if (cause instanceof OperationError)
      return { ok: false, reason: cause.code, issues: cause.issues } as const;
    throw cause;
  }
}
