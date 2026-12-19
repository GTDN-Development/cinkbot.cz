<script lang="ts">
  import { CircleAlert, FileCheck, FilePenLine } from "@lucide/svelte";
  import { Badge } from "@cinkbot/ui/badge";
  import type { Invoice } from "@cinkbot/core/invoice";
  import { today } from "./format.ts";

  let { invoice }: { invoice: Invoice } = $props();
</script>

{#if invoice.status === "draft"}
  <Badge variant="outline" class="border-dashed">
    <FilePenLine data-icon="inline-start" />Koncept
  </Badge>
{:else if invoice.dueDate && invoice.dueDate < today()}
  <Badge variant="destructive">
    <CircleAlert data-icon="inline-start" />Po splatnosti
  </Badge>
{:else}
  <Badge variant="secondary">
    <FileCheck data-icon="inline-start" />Vystavená
  </Badge>
{/if}
