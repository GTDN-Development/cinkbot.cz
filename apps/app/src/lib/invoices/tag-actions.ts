import { invoiceTagLimit, type InvoiceTag } from "@cinkbot/core/invoice";
import { assignInvoiceTag } from "../invoice-tags.remote.ts";

export type TagTarget = { id: string; tags: InvoiceTag[]; number: string | null };

export function tagCounts(targets: TagTarget[]) {
  const counts = new Map<string, number>();
  for (const { tags } of targets)
    for (const { name } of tags) counts.set(name, (counts.get(name) ?? 0) + 1);
  return counts;
}

// Only change the chosen tag. Mixed selections must keep their other labels.
export async function assignTag(
  organizationId: string,
  targets: TagTarget[],
  tag: InvoiceTag,
  action: "add" | "remove" | "create"
) {
  const result = await assignInvoiceTag({
    organizationId,
    ids: targets.map(({ id }) => id),
    tag,
    action,
  });
  if (result.ok) return "";
  if (result.reason === "conflict")
    return "Štítek už se změnil. Obnovte seznam a vyberte ho znovu.";
  if (result.reason === "duplicate") return "Tento název už používá jiný štítek.";
  return result.reason === "invalid_input"
    ? `Doklad může mít nejvýše ${invoiceTagLimit} štítků.`
    : "Změnu se nepodařilo uložit. Zkontrolujte výběr dokladů a oprávnění.";
}
