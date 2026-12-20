<script lang="ts">
  import { ChevronDown } from "@lucide/svelte";
  import { Skeleton } from "@cinkbot/ui/skeleton";
  import * as Table from "@cinkbot/ui/table";
  import { amount } from "./format.ts";

  let {
    rows,
    label,
    invoicedOnly = false,
  }: {
    rows: { period: string; invoicedHalere: string; receivedHalere?: string }[];
    label: string;
    invoicedOnly?: boolean;
  } = $props();
  const chart = typeof window === "undefined" ? null : import("./Bars.svelte");
</script>

<div class={["min-w-0 noscript:hidden", invoicedOnly ? "h-40 sm:h-52" : "h-52 sm:h-60"]}>
  {#await chart}
    <Skeleton
      role="status"
      aria-label="Načítám graf…"
      class="size-full motion-reduce:animate-none"
    />
  {:then component}
    {#if component}
      <component.default {rows} {invoicedOnly} />
    {/if}
  {:catch}
    <p class="text-muted-foreground">Graf se nepodařilo načíst. Částky najdete v tabulce níže.</p>
  {/await}
</div>
<details class="group/table min-w-0">
  <summary
    class="flex w-fit cursor-pointer list-none items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden"
  >
    <ChevronDown class="size-4 group-open/table:rotate-180" />
    <span class="group-open/table:hidden">Zobrazit čísla v tabulce</span>
    <span class="hidden group-open/table:inline">Skrýt tabulku</span>
  </summary>
  <Table.Root aria-label={label} class="mt-3 tabular-nums max-sm:text-xs">
    <Table.Header>
      <Table.Row>
        <Table.Head class="pl-0">Období</Table.Head>
        <Table.Head class="text-right">Vyfakturováno</Table.Head>
        {#if !invoicedOnly}<Table.Head class="pr-0 text-right">Uhrazeno</Table.Head>{/if}
      </Table.Row>
    </Table.Header>
    <Table.Body>
      {#each rows as row (row.period)}
        <Table.Row>
          <Table.Cell class="pl-0 font-medium">{row.period}</Table.Cell>
          <Table.Cell class="text-right">{amount(row.invoicedHalere)}</Table.Cell>
          {#if !invoicedOnly}<Table.Cell class="pr-0 text-right">
              {amount(row.receivedHalere ?? "0")}
            </Table.Cell>{/if}
        </Table.Row>
      {/each}
    </Table.Body>
  </Table.Root>
</details>
