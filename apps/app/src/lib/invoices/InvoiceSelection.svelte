<script lang="ts">
  import { money } from "./format.ts";
  import type { InvoiceRow } from "./list-rows.ts";

  let { targets }: { targets: InvoiceRow[] } = $props();
</script>

<ul class="max-h-[35dvh] divide-y overflow-auto rounded-lg border px-3 text-sm">
  {#each targets as row (row.id)}
    <li class="flex items-center justify-between gap-2 py-2">
      <div class="min-w-0 wrap-anywhere">
        <span class="font-medium">
          {row.number ?? row.customer?.fields.name ?? "Bez odběratele"}
        </span>
        <p class="truncate text-xs text-muted-foreground">
          {row.number ? row.customer?.fields.name : row.firstItemName}
        </p>
      </div>
      <span class="shrink-0 tabular-nums">{money(row.totals.grossHalere)}</span>
    </li>
  {/each}
</ul>
