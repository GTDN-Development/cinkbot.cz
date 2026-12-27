import type { Invoice, InvoiceSettlement, PaymentFields } from "@cinkbot/core/invoice";
import { recordPayment, reversePayment } from "../invoices.remote.ts";

// Keep both versions and the retry key fixed for the lifetime of the dialog.
export function paymentTarget(
  invoice: Pick<Invoice, "organizationId" | "id" | "version">,
  settlement: InvoiceSettlement
) {
  return {
    organizationId: invoice.organizationId,
    id: invoice.id,
    version: invoice.version,
    paymentVersion: settlement.paymentVersion,
    requestId: crypto.randomUUID(),
  };
}

export async function submitPayment(
  target: ReturnType<typeof paymentTarget>,
  values: PaymentFields | { paymentId: string; refund?: boolean }
): Promise<{ message: string } | { problem: string }> {
  try {
    const result =
      "paymentId" in values
        ? await reversePayment({ ...target, paymentId: values.paymentId })
        : await recordPayment({ ...target, ...values });
    if (result.ok) {
      const label = values.refund ? "Vratka" : "Úhrada";
      return { message: label + ("paymentId" in values ? " byla zrušena." : " byla zapsána.") };
    }
    if (result.reason === "conflict" || result.reason === "not_found") {
      return { message: "Faktura nebo úhrady se mezitím změnily. Zkontrolujte aktuální zůstatek." };
    }
    return {
      problem:
        result.reason === "access_denied"
          ? "K úpravě plateb nemáte oprávnění."
          : values.refund
            ? "Zkontrolujte částku a datum vrácení."
            : "Zkontrolujte částku a datum úhrady.",
    };
  } catch {
    return {
      problem:
        "Výsledek se nepodařilo ověřit. Zkuste stejnou akci znovu nebo obnovte stránku a zkontrolujte úhrady.",
    };
  }
}
