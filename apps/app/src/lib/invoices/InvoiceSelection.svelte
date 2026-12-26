<script lang="ts">
  import type { InvoiceList } from "@cinkbot/core/invoice";
  import { money } from "./format.ts";

  let { targets }: { targets: InvoiceList["items"] } = $props();
</script>

<ul class="max-h-[35dvh] divide-y overflow-auto rounded-lg border px-3 text-sm">
  {#each targets as row (row.id)}
    <li class="flex items-center justify-between gap-2 py-2">
      <div class="min-w-0 wrap-anywhere">
        <span class="font-medium">
          {row.number ?? row.customer?.fields.name ?? "Bez odběratele"}
        </span>
        <p class="truncate text-xs text-muted-foreground">
          {row.number ? row.customer?.fields.name : row.items[0]?.name}
        </p>
      </div>
      <span class="shrink-0 tabular-nums">{money(row.totals.grossHalere)}</span>
    </li>
  {/each}
</ul>
