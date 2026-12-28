<script lang="ts">
  import { onMount } from "svelte";
  import { Archive, ArchiveRestore, Ellipsis, Pencil } from "@lucide/svelte";
  import { Button } from "@cinkbot/ui/button";
  import * as DropdownMenu from "@cinkbot/ui/dropdown-menu";
  import { compactLayout } from "../workspace.ts";
  import * as Item from "@cinkbot/ui/item";
  import * as Table from "@cinkbot/ui/table";
  import type { CatalogItem, Customer } from "@cinkbot/core/directory";
  import { customerHref } from "../navigation.ts";
  import { formatPrice } from "./price.ts";
  import DirectoryDetails from "./DirectoryDetails.svelte";

  type Row = Customer | CatalogItem;
  let {
    rows,
    slug,
    customers,
    editable,
    pending,
    open,
    archive,
  }: {
    rows: Row[];
    slug: string;
    customers: boolean;
    editable: boolean;
    pending: boolean;
    open: (row: Row, trigger?: HTMLElement) => void;
    archive: (row: Row) => void;
  } = $props();

  let mounted = $state(false);
  onMount(() => {
    mounted = true;
  });
  const compact = compactLayout("(width < 40rem)");
  const label = $derived(customers ? "Kontakty" : "Ceník");
</script>

{#snippet title(row: Row)}
  {@const titleClass =
    "focus-visible:ring-ring/50 flex w-full items-center rounded-sm text-left font-semibold hover:underline focus-visible:ring-[3px] focus-visible:outline-none max-sm:min-h-11 max-sm:text-[15px]"}
  {#if customers}
    <a
      class={titleClass}
      data-sveltekit-preload-code="hover"
      data-sveltekit-preload-data="tap"
      href={customerHref(slug, row.id)}
    >
      <span class="line-clamp-2 wrap-anywhere">{row.name}</span>
    </a>
  {:else}
    <button
      type="button"
      class={titleClass}
      aria-haspopup="dialog"
      onclick={(event) => open(row, event.currentTarget)}
    >
      <span class="line-clamp-2 wrap-anywhere">{row.name}</span>
    </button>
  {/if}
{/snippet}

{#snippet actions(row: Row)}
  <DropdownMenu.Root>
    <DropdownMenu.Trigger disabled={!mounted || pending}>
      {#snippet child({ props })}
        <Button {...props} variant="ghost" size="icon-sm" class="data-open:bg-muted max-md:size-11">
          <Ellipsis /><span class="sr-only">Akce pro {row.name}</span>
        </Button>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content align="end" class="w-44">
      <DropdownMenu.Item class="max-md:min-h-11" onSelect={() => open(row)}>
        <Pencil />Upravit
      </DropdownMenu.Item>
      <DropdownMenu.Item class="max-md:min-h-11" onSelect={() => archive(row)}>
        {#if row.archived}<ArchiveRestore />Obnovit{:else}<Archive />Archivovat{/if}
      </DropdownMenu.Item>
    </DropdownMenu.Content>
  </DropdownMenu.Root>
{/snippet}

{#if compact.current}
  <Item.Group aria-label={label} class="gap-0 overflow-hidden rounded-xl border">
    {#each rows as row (row.id)}
      <Item.Root
        role="listitem"
        class="border-border grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 gap-y-1 rounded-none border-0 px-4 pt-1.5 pb-3 not-first:border-t"
      >
        <Item.Content class="min-w-0">
          {@render title(row)}
        </Item.Content>
        {#if editable}
          <Item.Actions class="-mr-2">
            {@render actions(row)}
          </Item.Actions>
        {/if}
        <div class="col-span-full min-w-0 wrap-anywhere">
          <DirectoryDetails {row} compact />
        </div>
      </Item.Root>
    {/each}
  </Item.Group>
{:else}
  <div class="min-w-0 overflow-hidden rounded-xl border">
    <Table.Root class="table-fixed" aria-label={label}>
      <Table.Header>
        <Table.Row class="hover:bg-transparent">
          <Table.Head scope="col" aria-sort={customers ? "ascending" : undefined} class="pl-4">
            {customers ? "Kontakt" : "Položka"}
          </Table.Head>
          {#if customers}
            <Table.Head scope="col" class="w-[30%]">Kontaktní údaje</Table.Head>
            <Table.Head scope="col" class="hidden w-[26%] md:table-cell">Adresa</Table.Head>
            <Table.Head scope="col" class="hidden w-[20%] lg:table-cell">Poznámka</Table.Head>
          {:else}
            <Table.Head scope="col" class="w-[20%]">Jednotka</Table.Head>
            <Table.Head scope="col" class="w-[25%] text-right">Cena za jednotku</Table.Head>
          {/if}
          {#if editable}<Table.Head scope="col" class="w-12 sm:w-16">
              <span class="sr-only">Akce</span>
            </Table.Head>{/if}
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {#each rows as row (row.id)}
          <Table.Row>
            <Table.Cell class="py-2.5 pr-1 pl-4 whitespace-normal">
              {@render title(row)}
              {#if "ico" in row}
                {#if row.ico || row.dic}<p class="truncate text-[13px] text-muted-foreground">
                    {row.ico ? "IČO " + row.ico : ""}{row.ico && row.dic ? " · " : ""}{row.dic}
                  </p>{/if}
              {:else if row.description}
                <p class="line-clamp-2 text-[13px] wrap-anywhere text-muted-foreground">
                  {row.description}
                </p>
              {/if}
            </Table.Cell>
            {#if "ico" in row}
              <Table.Cell>
                {#if row.email}<a
                    class="block truncate hover:underline"
                    href={"mailto:" + row.email}
                  >
                    {row.email}
                  </a>{/if}
                {#if row.phone}<a
                    class="block truncate text-[13px] text-muted-foreground hover:underline"
                    href={"tel:" + row.phone}
                  >
                    {row.phone}
                  </a>{/if}
                {#if !row.email && !row.phone}<span class="text-muted-foreground">—</span>{/if}
              </Table.Cell>
              <Table.Cell class="hidden md:table-cell">
                <div class="truncate">{row.street || row.city || row.postalCode || "—"}</div>
                {#if row.street}<p class="truncate text-[13px] text-muted-foreground">
                    {row.postalCode}
                    {row.city}
                  </p>{/if}
              </Table.Cell>
              <Table.Cell class="hidden text-muted-foreground lg:table-cell">
                <p class="line-clamp-2 wrap-anywhere whitespace-normal">{row.note || "—"}</p>
              </Table.Cell>
            {:else}
              <Table.Cell class="truncate">{row.unit}</Table.Cell>
              <Table.Cell
                class="text-right font-medium wrap-anywhere whitespace-normal tabular-nums"
              >
                {formatPrice(row.priceHalere)}
              </Table.Cell>
            {/if}
            {#if editable}
              <Table.Cell class="p-0 text-center">
                {@render actions(row)}
              </Table.Cell>
            {/if}
          </Table.Row>
        {/each}
      </Table.Body>
    </Table.Root>
  </div>
{/if}
