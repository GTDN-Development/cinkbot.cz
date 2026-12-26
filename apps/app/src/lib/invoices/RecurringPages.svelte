<script lang="ts">
  import { navigating } from "$app/state";
  import { goto } from "$app/navigation";
  import ListPagination from "../components/ListPagination.svelte";
  import { rememberPageSize } from "../page-size.ts";
  import type { InvoiceOrder } from "./invoice-sorting.ts";
  import { recurringUrl } from "./recurring.ts";

  let {
    path,
    total,
    offset,
    limit,
    order = null,
    search = "",
    anchor,
    label,
    busy = false,
  }: {
    path: string;
    total: number;
    offset: number;
    limit: number;
    order?: InvoiceOrder;
    search?: string;
    anchor: string;
    label: string;
    busy?: boolean;
  } = $props();
  const resize = rememberPageSize(() => anchor);

  function href(start: number) {
    return recurringUrl(path, search, limit, start, order) + "#" + anchor;
  }

  // A deleted template can leave the last page empty.
  $effect(() => {
    if (!offset || offset < total || navigating.to) return;
    const last = Math.floor(Math.max(0, total - 1) / limit) * limit;
    void goto(href(last), { replace: true });
  });
</script>

{#if total > offset}
  <ListPagination
    {label}
    {offset}
    {limit}
    {total}
    busy={busy || !!navigating.to}
    {href}
    onresize={resize}
  />
{/if}
