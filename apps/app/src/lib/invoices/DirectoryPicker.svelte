<script lang="ts">
  import { tick } from "svelte";
  import { ChevronDown, ListPlus, UserPlus } from "@lucide/svelte";
  import type { CatalogItem, Customer } from "@cinkbot/core/directory";
  import type { InvoiceInput } from "@cinkbot/core/invoice";
  import { Button } from "@cinkbot/ui/button";
  import * as Command from "@cinkbot/ui/command";
  import * as Popover from "@cinkbot/ui/popover";
  import { findCatalogItems, findCustomers } from "../directory.remote.ts";
  import { formatPrice } from "../directory/price.ts";
  import { defaultPageSize as limit } from "../pagination.ts";

  let {
    organizationId,
    customer,
    disabled,
    invalid = false,
    oncreate,
    onselect,
  }: {
    organizationId: string;
    customer?: InvoiceInput["customer"];
    disabled: boolean;
    invalid?: boolean;
    oncreate?: (query: string) => void;
    onselect: (record: Customer | CatalogItem | null) => void;
  } = $props();

  const catalog = $derived(customer === undefined);
  const placeholder = $derived(catalog ? "Hledat v ceníku…" : "Hledat podle názvu nebo IČO…");
  let trigger = $state<HTMLButtonElement>(null!);
  let open = $state(false);
  let query = $state("");
  let offset = $state(0);
  let result = $state.raw<{ items: (Customer | CatalogItem)[]; total: number }>();
  let failed = $state(false);
  let attempt = $state(0);

  $effect(() => {
    if (!open) return;
    attempt;
    const input = { organizationId, search: query.trim(), limit, offset };
    const lookup = catalog ? findCatalogItems : findCustomers;
    result = undefined;
    failed = false;
    let active = true;
    const timer = setTimeout(
      async () => {
        try {
          const request = lookup(input);
          if (request.ready || request.error) await request.refresh();
          const matches = await request;
          if (!active) return;
          if (offset && offset >= matches.total) {
            offset = Math.floor(Math.max(0, matches.total - 1) / limit) * limit;
            return;
          }
          result = matches;
        } catch {
          if (active) failed = true;
        }
      },
      input.search ? 180 : 0
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  });

  async function createCustomer() {
    if (disabled || !oncreate) return;
    const search = query.trim();
    open = false;
    await tick();
    if (!trigger?.isConnected) return;
    trigger.focus({ preventScroll: true });
    oncreate(search);
  }

  function select(record: Customer | CatalogItem | null) {
    if (disabled) return;
    open = false;
    onselect(record);
    tick().then(() => trigger.focus({ preventScroll: true }));
  }
</script>

<Popover.Root
  bind:open
  onOpenChange={() => {
    query = "";
    offset = 0;
  }}
>
  <Popover.Trigger
    bind:ref={trigger}
    id={catalog ? "invoice-catalog" : "invoice-customer"}
    {disabled}
  >
    {#snippet child({ props })}
      <Button
        {...props}
        type="button"
        variant={catalog ? "ghost" : "outline"}
        class={catalog
          ? "max-md:h-auto max-md:min-h-11 max-md:whitespace-normal max-sm:px-1.5"
          : "w-full min-w-0 justify-between font-normal max-md:h-11"}
        role={catalog ? "button" : "combobox"}
        aria-label={catalog ? "Vybrat z ceníku" : "Odběratel"}
        aria-expanded={open}
        aria-invalid={invalid}
        aria-describedby={invalid ? "invoice-customer-error" : undefined}
      >
        {#if catalog}
          <ListPlus class="@max-[21rem]/lines:hidden" />Vybrat z ceníku
        {:else}
          {#if customer}
            <span class="truncate">{customer.fields.name}</span>
            {#if customer.fields.ico}
              <span class="ml-auto text-muted-foreground">IČO {customer.fields.ico}</span>
            {/if}
          {:else}
            <span class="truncate text-muted-foreground">Vybrat z kontaktů…</span>
          {/if}
          <ChevronDown class="text-muted-foreground" />
        {/if}
      </Button>
    {/snippet}
  </Popover.Trigger>
  <Popover.Content
    align="start"
    collisionPadding={12}
    class={["max-w-[calc(100vw-1.5rem)] p-0", catalog ? "w-96" : "w-(--bits-popover-anchor-width)"]}
  >
    <Command.Root shouldFilter={false} class="max-h-(--bits-popover-content-available-height)">
      <Command.Input
        {placeholder}
        aria-label={catalog ? "Hledat v ceníku" : "Hledat odběratele"}
        maxlength={200}
        bind:value={
          () => query,
          (value) => {
            query = value;
            offset = 0;
          }
        }
      />
      <Command.List
        aria-busy={!result && !failed}
        aria-label={catalog ? "Položky ceníku" : "Odběratelé"}
      >
        {#if !result || !result.items.length}
          <div role="status" class="px-3 py-5 text-center text-sm text-muted-foreground">
            {#if failed}
              Seznam se nepodařilo načíst.
            {:else if !result}
              Načítám…
            {:else if query.trim()}
              {oncreate ? "Odběratele jsme nenašli." : "Žádné výsledky. Zkuste jiný výraz."}
            {:else}
              {catalog ? "Ceník je zatím prázdný." : "Zatím tu nejsou žádné kontakty."}
            {/if}
          </div>
        {/if}
        {#if failed}
          <Command.Item
            value="retry"
            class="justify-center font-medium max-md:min-h-11"
            onSelect={() => attempt++}
          >
            Zkusit znovu
          </Command.Item>
        {:else if result}
          <Command.Group>
            {#each result.items as record (record.id)}
              <Command.Item
                value={record.id}
                data-checked={customer?.sourceId === record.id}
                onSelect={() => select(record)}
                class="max-md:min-h-11"
              >
                <span class="min-w-0 flex-1 truncate">{record.name}</span>
                <span class="max-w-1/2 truncate text-muted-foreground">
                  {#if "ico" in record}
                    {record.ico ? "IČO " + record.ico : record.city}
                  {:else}
                    {formatPrice(record.priceHalere)} / {record.unit}
                  {/if}
                </span>
              </Command.Item>
            {/each}
            {#if oncreate && !result.total}
              <Command.Item
                value="create"
                onSelect={createCustomer}
                class="font-medium max-md:min-h-11"
              >
                <UserPlus /> Přidat odběratele
              </Command.Item>
            {/if}
            {#if customer && !query.trim()}
              <Command.Item
                value="clear"
                onSelect={() => select(null)}
                class="text-muted-foreground"
              >
                Zrušit výběr odběratele
              </Command.Item>
            {/if}
          </Command.Group>
        {/if}
      </Command.List>
      {#if result && (offset || result.total > limit)}
        <div class="flex items-center justify-between border-t px-1 pt-1 text-xs tabular-nums">
          <Button size="sm" variant="ghost" disabled={!offset} onclick={() => (offset -= limit)}>
            Předchozí
          </Button>
          {offset + 1}–{offset + result.items.length} z {result.total}
          <Button
            size="sm"
            variant="ghost"
            disabled={offset + limit >= result.total}
            onclick={() => (offset += limit)}
          >
            Další
          </Button>
        </div>
      {/if}
    </Command.Root>
  </Popover.Content>
</Popover.Root>
