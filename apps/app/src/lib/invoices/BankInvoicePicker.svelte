<script lang="ts">
  import { untrack } from "svelte";
  import type { InvoiceList } from "@cinkbot/core/invoice";
  import { Input } from "@cinkbot/ui/input";
  import { Button } from "@cinkbot/ui/button";
  import { getInvoices } from "../invoices.remote.ts";
  import { money } from "./format.ts";

  let {
    organizationId,
    symbol,
    onselect,
  }: {
    organizationId: string;
    symbol: string;
    onselect: (item: InvoiceList["items"][number]) => void;
  } = $props();

  let text = $state(untrack(() => symbol));
  let search = $state(untrack(() => symbol));
  let offset = $state(0);
  const limit = 5;
  const query = $derived(getInvoices({ organizationId, search, offset, limit, status: "unpaid" }));

  $effect(() => {
    const value = text.trim();
    const timer = setTimeout(() => {
      if (value !== search) {
        search = value;
        offset = 0;
      }
    }, 220);
    return () => clearTimeout(timer);
  });
</script>

<div class="grid min-w-0 gap-2 text-sm">
  <label class="font-medium" for="find-invoice">Vybrat fakturu k úhradě</label>
  <Input
    id="find-invoice"
    type="search"
    bind:value={text}
    maxlength={200}
    placeholder="Číslo faktury, VS nebo odběratel"
    onkeydown={(event) => {
      if (event.key === "Enter") event.preventDefault();
    }}
  />
  {#if text.trim() !== search || query.loading}
    <p role="status" class="text-muted-foreground">Hledám faktury…</p>
  {:else if query.error}
    <p role="alert">Faktury se nepodařilo načíst.</p>
    <Button type="button" variant="outline" onclick={() => query.refresh()}>Zkusit znovu</Button>
  {:else if query.current?.items.length}
    <div class="grid max-h-52 min-w-0 divide-y overflow-y-auto rounded-lg border">
      {#each query.current.items as item (item.id)}
        <button
          type="button"
          class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 text-left hover:bg-muted focus-visible:bg-muted"
          onclick={() => onselect(item)}
        >
          <div class="min-w-0 wrap-anywhere">
            <div class="font-medium">{item.number} · {item.customer?.fields.name}</div>
            <div class="text-xs text-muted-foreground">
              {item.variableSymbol ? "VS " + item.variableSymbol : "Bez VS"}
            </div>
          </div>
          <span class="tabular-nums">{money(item.settlement!.outstandingHalere)}</span>
        </button>
      {/each}
    </div>
    {#if query.current.total > limit}
      <div class="flex justify-between">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!offset}
          onclick={() => (offset -= limit)}
        >
          Předchozí
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={offset + limit >= query.current.total}
          onclick={() => (offset += limit)}
        >
          Další
        </Button>
      </div>
    {/if}
  {:else}
    <p class="text-muted-foreground">Žádná neuhrazená faktura.</p>
  {/if}
  {#if symbol && text}
    <Button type="button" variant="link" class="w-fit px-0" onclick={() => (text = "")}>
      Hledat ve všech neuhrazených
    </Button>
  {/if}
</div>
