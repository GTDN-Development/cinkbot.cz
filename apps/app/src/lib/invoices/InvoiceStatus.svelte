<script lang="ts" module>
  import type { InvoiceSettlement } from "@cinkbot/core/invoice";
  import { today } from "./format.ts";
  import type { ActionInvoice } from "./list-rows.ts";

  export function isOverdue(invoice: ActionInvoice, settlement: InvoiceSettlement | null) {
    return (
      invoice.status === "issued" &&
      !invoice.credit &&
      !!invoice.dueDate &&
      (settlement?.outstandingHalere ?? 0) > 0 &&
      invoice.dueDate < today()
    );
  }
</script>

<script lang="ts">
  import {
    ChartPie,
    Check,
    CircleAlert,
    CirclePlus,
    Clock,
    FileCheck,
    FilePenLine,
    FileMinus2,
  } from "@lucide/svelte";
  import { Badge } from "@cinkbot/ui/badge";

  let { invoice, settlement }: { invoice: ActionInvoice; settlement: InvoiceSettlement | null } =
    $props();
</script>

{#if invoice.status === "draft"}
  <Badge variant="outline" class="border-dashed">
    <FilePenLine data-icon="inline-start" />Koncept
  </Badge>
{:else if invoice.credit}
  <Badge variant="outline">
    <FileMinus2 data-icon="inline-start" />{invoice.supplier.fields.vatStatus === "payer"
      ? "Dobropis"
      : "Storno"}
  </Badge>
{:else if settlement?.status === "credited"}
  <Badge variant="secondary">
    <FileMinus2 data-icon="inline-start" />{invoice.supplier.fields.vatStatus === "payer"
      ? "Dobropisováno"
      : "Stornováno"}
  </Badge>
{:else if isOverdue(invoice, settlement)}
  <Badge variant="destructive">
    <CircleAlert data-icon="inline-start" />Po splatnosti
  </Badge>
{:else if settlement?.status === "paid"}
  <Badge
    variant="secondary"
    class="dark:bg-secondary dark:text-secondary-foreground bg-lime text-plum dark:[&_svg]:text-lime"
  >
    <Check data-icon="inline-start" />Uhrazeno
  </Badge>
{:else if settlement?.status === "overpaid"}
  <Badge
    variant="secondary"
    class="bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
  >
    <CirclePlus data-icon="inline-start" />{settlement.creditedHalere ? "K vrácení" : "Přeplatek"}
  </Badge>
{:else if settlement?.status === "partial"}
  <Badge variant="secondary">
    <ChartPie data-icon="inline-start" />Část uhrazena
  </Badge>
{:else if settlement?.status === "unpaid"}
  <Badge variant="secondary">
    <Clock data-icon="inline-start" />Neuhrazeno
  </Badge>
{:else}
  <Badge variant="secondary">
    <FileCheck data-icon="inline-start" />Vystavená
  </Badge>
{/if}
