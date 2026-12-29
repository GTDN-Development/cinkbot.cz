<script lang="ts">
  import { ArrowUp, ArrowDown, ArrowUpDown, RotateCcw } from "@lucide/svelte";
  import { Button } from "@cinkbot/ui/button";
  import * as DropdownMenu from "@cinkbot/ui/dropdown-menu";
  import {
    columnLabels,
    newestIssued,
    type SortColumn,
    type InvoiceOrder,
  } from "./invoice-sorting.ts";

  let {
    order,
    defaultOrder = newestIssued,
    fields,
    href,
  }: {
    order: InvoiceOrder;
    defaultOrder?: InvoiceOrder;
    fields: SortColumn[];
    href: (order: InvoiceOrder) => string;
  } = $props();

  const displayedOrder = $derived(order ?? defaultOrder);
  const label = $derived(
    displayedOrder
      ? "Řazení faktur podle sloupce " +
          columnLabels[displayedOrder.sort] +
          (displayedOrder.direction === "asc" ? " vzestupně" : " sestupně")
      : "Řazení faktur"
  );
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger>
    {#snippet child({ props })}
      <Button
        {...props}
        aria-label={label}
        title={label}
        size="icon"
        variant={order ? "secondary" : "outline"}
        class="justify-self-end max-md:size-11 @min-[51rem]/invoices:hidden"
      >
        <ArrowUpDown />
      </Button>
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content align="end" class="w-56">
    <DropdownMenu.Group>
      <DropdownMenu.GroupHeading>Řadit podle</DropdownMenu.GroupHeading>
      {#each fields as sort (sort)}
        {@const active = displayedOrder?.sort === sort}
        {@const direction = active && displayedOrder?.direction === "asc" ? "desc" : "asc"}
        <DropdownMenu.Item class="min-h-10">
          {#snippet child({ props })}
            <a
              {...props}
              href={href({ sort, direction })}
              data-sveltekit-reset={false}
              aria-label={columnLabels[sort] +
                (direction === "asc" ? " · Seřadit vzestupně" : " · Seřadit sestupně")}
            >
              {columnLabels[sort]}
              {#if active}
                {#if displayedOrder?.direction === "asc"}<ArrowUp
                    class="ml-auto"
                  />{:else}<ArrowDown class="ml-auto" />{/if}
              {/if}
            </a>
          {/snippet}
        </DropdownMenu.Item>
      {/each}
    </DropdownMenu.Group>
    <DropdownMenu.Separator />
    <DropdownMenu.Item class="min-h-10" disabled={!order}>
      {#snippet child({ props })}
        <a {...props} href={href(null)} data-sveltekit-reset={false}><RotateCcw />Výchozí pořadí</a>
      {/snippet}
    </DropdownMenu.Item>
  </DropdownMenu.Content>
</DropdownMenu.Root>
