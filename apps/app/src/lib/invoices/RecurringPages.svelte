<script lang="ts">
  import { navigating } from "$app/state";
  import { goto } from "$app/navigation";
  import { ChevronLeft, ChevronRight } from "@lucide/svelte";
  import { Button } from "@cinkbot/ui/button";
  import type { InvoiceOrder } from "./invoice-sorting.ts";
  import { recurringUrl } from "./recurring.ts";

  let {
    path,
    total,
    offset,
    order = null,
    search = "",
    anchor,
    label,
  }: {
    path: string;
    total: number;
    offset: number;
    order?: InvoiceOrder;
    search?: string;
    anchor: string;
    label: string;
  } = $props();
  const limit = 25;

  function href(start: number) {
    return recurringUrl(path, search, start, order) + "#" + anchor;
  }

  // A deleted template can leave the last page empty.
  $effect(() => {
    if (!offset || offset < total || navigating.to) return;
    const last = Math.floor(Math.max(0, total - 1) / limit) * limit;
    void goto(href(last), { replace: true });
  });
</script>

{#if total > offset}
  <div class="mt-3 flex flex-wrap items-center justify-between gap-2">
    <p class="text-[13px] text-muted-foreground" aria-live="polite">
      {offset + 1}–{Math.min(offset + limit, total)} z {total}
    </p>
    {#if total > limit || offset}
      <nav class="flex gap-2" aria-label={label}>
        <Button
          size="sm"
          class="aria-disabled:opacity-50 max-md:h-11"
          variant="outline"
          href={href(offset - limit)}
          disabled={!offset || !!navigating.to}
        >
          <ChevronLeft />Předchozí
        </Button>
        <Button
          size="sm"
          class="aria-disabled:opacity-50 max-md:h-11"
          variant="outline"
          href={href(offset + limit)}
          disabled={offset + limit >= total || !!navigating.to}
        >
          Další<ChevronRight />
        </Button>
      </nav>
    {/if}
  </div>
{/if}
