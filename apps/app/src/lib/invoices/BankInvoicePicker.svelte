<script lang="ts">
  import type { BankCandidate, BankEntry } from "@cinkbot/core/bank";
  import { Input } from "@cinkbot/ui/input";
  import { Button } from "@cinkbot/ui/button";
  import { accountLabel } from "../account-label.ts";
  import { getBankSuggestions } from "../bank.remote.ts";
  import { getInvoices } from "../invoices.remote.ts";
  import { money } from "./format.ts";
  import type { InvoiceRow } from "./list-rows.ts";

  let {
    organizationId,
    bankAccountLabels,
    row,
    onselect,
  }: {
    organizationId: string;
    bankAccountLabels?: Record<string, string>;
    row?: BankEntry;
    onselect: (item: BankCandidate) => void;
  } = $props();

  const hints = {
    symbol: "Stejný VS a účet",
    history: "U tohoto odběratele už byl použit stejný VS",
    amount: "Stejná částka a účet",
  };
  let text = $state("");
  let search = $state("");
  let offset = $state(0);
  let all = $state(false);
  const limit = 5;
  const suggestions = $derived(
    row && !all && !text.trim() ? getBankSuggestions({ organizationId, id: row.id }) : null
  );
  const query = $derived(
    suggestions || text.trim() !== search
      ? null
      : getInvoices({ organizationId, search, offset, limit, status: "unpaid" })
  );

  function candidate(item: InvoiceRow): BankCandidate {
    return {
      id: item.id,
      number: item.number!,
      version: item.version,
      paymentMethod: item.paymentMethod,
      variableSymbol: item.variableSymbol,
      issueDate: item.issueDate,
      customerName: item.customer?.fields.name ?? "",
      bankAccount: item.bankAccount,
      paymentVersion: item.settlement!.paymentVersion,
      outstandingHalere: item.settlement!.outstandingHalere,
    };
  }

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

{#snippet option(item: BankCandidate, hint?: string)}
  {@const account = accountLabel(item.bankAccount, bankAccountLabels)}
  <button
    type="button"
    class="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 text-left hover:bg-muted focus-visible:bg-muted"
    onclick={() => onselect(item)}
  >
    <span class="min-w-0 wrap-anywhere">
      <span class="block font-medium">{item.number} · {item.customerName}</span>
      <span class="block text-xs text-muted-foreground">
        {item.variableSymbol ? "VS " + item.variableSymbol : "Bez VS"}
        {#if item.paymentMethod === "bank" && account !== item.bankAccount}
          · {account}
        {/if}
      </span>
    </span>
    <span class="tabular-nums">{money(item.outstandingHalere)}</span>
    {#if hint}<span class="text-primary w-full text-xs font-medium">{hint}</span>{/if}
  </button>
{/snippet}

<div class="grid min-w-0 gap-2 text-sm">
  <label class="font-medium" for="find-invoice">Vybrat fakturu k úhradě</label>
  <Input
    class="max-md:h-11"
    id="find-invoice"
    type="search"
    bind:value={text}
    maxlength={200}
    placeholder="Číslo faktury, VS nebo odběratel"
    onkeydown={(event) => {
      if (event.key === "Enter") event.preventDefault();
    }}
  />
  {#if text.trim() !== search || suggestions?.loading || query?.loading}
    <p role="status" class="text-muted-foreground">Hledám faktury…</p>
  {:else if suggestions}
    {#if suggestions.error}
      <p role="alert">Návrhy se nepodařilo načíst. Fakturu můžete vyhledat ručně.</p>
    {:else if suggestions.current?.length}
      <p class="mt-1 text-xs font-semibold text-muted-foreground">Navrhované faktury</p>
      <div class="grid min-w-0 divide-y rounded-lg border">
        {#each suggestions.current as item (item.id)}
          {@render option(item, hints[item.hint])}
        {/each}
      </div>
    {:else if row?.reason !== "own_transfer"}
      <p class="text-muted-foreground">Nenašli jsme shodu. Zkuste vyhledat fakturu ručně.</p>
    {/if}
  {:else if query?.error}
    <p role="alert">Faktury se nepodařilo načíst.</p>
    <Button type="button" variant="outline" onclick={() => query?.refresh()}>Zkusit znovu</Button>
  {:else if query?.current?.items.length}
    <div class="grid max-h-52 min-w-0 divide-y overflow-y-auto rounded-lg border">
      {#each query.current.items as item (item.id)}
        {@render option(candidate(item))}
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
  {#if row}
    <Button
      type="button"
      variant="link"
      class="w-fit max-w-full px-0 whitespace-normal max-md:h-11"
      onclick={() => {
        all = !!suggestions || !!text.trim();
        text = "";
        offset = 0;
      }}
    >
      {suggestions || text.trim() ? "Hledat ve všech neuhrazených" : "Zpět k návrhům"}
    </Button>
  {/if}
</div>
