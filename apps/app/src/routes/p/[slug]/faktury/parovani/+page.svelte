<script lang="ts">
  import { onMount } from "svelte";
  import { goto, invalidate } from "$app/navigation";
  import { CircleCheck, FlaskConical, Landmark, Plus } from "@lucide/svelte";
  import { bankPageSize, type BankEntry } from "@cinkbot/core/bank";
  import { Button } from "@cinkbot/ui/button";
  import { invoiceHref, labels, viewHref } from "#lib/navigation.ts";
  import { money, date } from "#lib/invoices/format.ts";
  import { discrepancyLabel, states } from "#lib/invoices/bank.ts";
  import BankDialog from "#lib/invoices/BankDialog.svelte";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
  const profile = $derived(data.profile);
  const path = $derived(viewHref(profile.slug, "matching"));
  const list = $derived(data.list);
  const filters = [
    [undefined, "Vše"],
    ["pending", "Ke kontrole"],
    ["matched", "Spárované"],
    ["ignored", "Vyřazené"],
    ["reversed", "Zrušené"],
  ] as const;
  // Server-rendered buttons cannot open a dialog until hydration has finished.
  let ready = $state(false);
  onMount(() => {
    ready = true;
  });
  let dialog = $state.raw<{ row?: BankEntry }>();
  let result = $state.raw<BankEntry>();
  let refreshError = $state(false);
  let trigger: HTMLElement | null;

  function url(status?: BankEntry["status"], offset = 0) {
    const params = new URLSearchParams();
    if (status) params.set("status", status);
    if (offset > 0) params.set("offset", String(offset));
    return path + (params.size ? "?" + params : "");
  }

  function show(button: HTMLElement, row?: BankEntry) {
    trigger = button;
    result = undefined;
    dialog = { row };
  }

  async function saved(entry: BankEntry) {
    result = entry;
    refreshError = false;
    try {
      if (!dialog?.row && (data.status || data.offset)) await goto(path, { invalidateAll: true });
      else await invalidate("app:bank", true);
    } catch {
      refreshError = true;
    }
  }
</script>

<header class="mb-5 flex flex-wrap items-center justify-between gap-3">
  <div class="min-w-0">
    <h1 class="text-2xl font-semibold tracking-tight">{labels.matching}</h1>
    <p class="mt-1 wrap-anywhere text-muted-foreground">{profile.name}</p>
  </div>
  {#if list.accounts.length}
    <Button
      disabled={!ready}
      class="max-md:h-11 max-sm:w-full"
      onclick={(event) => show(event.currentTarget)}
    >
      <Plus /> Přidat testovací platbu
    </Button>
  {:else}
    <Button class="max-md:h-11 max-sm:w-full" href={viewHref(profile.slug, "bank")}>
      <Landmark /> Nastavit bankovní účet
    </Button>
  {/if}
</header>

<div class="mb-6 flex items-start gap-3 rounded-xl border bg-muted/40 p-4 text-sm">
  <FlaskConical class="mt-0.5 size-4 shrink-0" />
  <div>
    <p class="font-medium">Testovací režim</p>
    <p class="mt-1 text-muted-foreground">
      Banka není připojená. Spárované platby změní stav úhrad v tomto profilu.
    </p>
  </div>
</div>

{#if result}
  <p role="status" class="mb-4 flex items-start gap-2 text-sm wrap-anywhere">
    <CircleCheck class="mt-0.5 size-4 shrink-0" />
    <span>
      {money(result.amountHalere)} · {states[result.status]}
      {#if result.invoiceId}
        · <a
          class="font-semibold underline underline-offset-4"
          href={invoiceHref(profile.slug, result.invoiceId)}
        >
          Faktura {result.invoiceNumber}
        </a>
      {:else if result.status === "pending" && result.reason}
        · {discrepancyLabel(result)}
      {/if}
      {#if refreshError}
        Záznam je uložený. Pro aktuální přehled obnovte stránku.{/if}
    </span>
  </p>
{/if}

<nav
  class="mb-4 grid grid-cols-6 gap-1 max-sm:rounded-xl max-sm:bg-muted/70 max-sm:p-1 sm:flex"
  aria-label="Stav platby"
>
  {#each filters as [status, label]}
    <Button
      variant={data.status === status ? "secondary" : "ghost"}
      size="sm"
      class={[
        "aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground max-md:h-11 max-sm:gap-1 max-sm:px-1 max-sm:aria-[current=page]:shadow-sm",
        status === "ignored" || status === "reversed" ? "col-span-3" : "col-span-2",
      ]}
      href={url(status)}
      aria-current={data.status === status ? "page" : undefined}
      onclick={() => (result = undefined)}
    >
      {label}
      {#if status === "pending" && list.pending}
        <span
          class="rounded-full bg-amber-100 px-1.5 text-xs text-amber-900 dark:bg-amber-900 dark:text-amber-100"
        >
          {list.pending}
        </span>
      {/if}
    </Button>
  {/each}
</nav>

{#if list.items.length}
  <ul class="divide-y rounded-xl border">
    {#each list.items as row (row.id)}
      <li
        class="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 p-4 text-sm md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_8rem] md:px-5"
      >
        <div class="min-w-0 wrap-anywhere">
          <div class="font-medium">
            {row.variableSymbol ? "VS " + row.variableSymbol : "Bez variabilního symbolu"}
          </div>
          <div class="mt-1 text-muted-foreground">{date(row.paidOn)} · {row.account}</div>
          <div class="mt-0.5 text-xs text-muted-foreground">ID {row.externalId}</div>
        </div>
        <div class="min-w-0 wrap-anywhere max-md:row-start-2">
          <span
            class={[
              "inline-block rounded-full px-2 py-0.5 text-xs font-medium",
              row.status === "pending"
                ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
                : row.status === "matched"
                  ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
                  : "bg-muted text-muted-foreground",
            ]}
          >
            {states[row.status]}
          </span>
          {#if row.reason}
            <p class="mt-1 text-[13px] text-muted-foreground">
              {row.status === "matched" ? "Spárováno ručně" : discrepancyLabel(row)}
            </p>
          {:else if row.status === "matched"}
            <p class="mt-1 text-[13px] text-muted-foreground">Automaticky</p>
          {/if}
        </div>
        <div class="text-right font-semibold tabular-nums max-md:max-w-36 max-md:wrap-anywhere">
          {money(row.amountHalere)}
        </div>
        <div class="min-w-0 text-right">
          {#if row.status === "pending"}
            <Button
              disabled={!ready}
              variant="outline"
              onclick={(event) => show(event.currentTarget, row)}
            >
              Zkontrolovat
            </Button>
          {:else if row.invoiceId}
            <a
              class="font-medium wrap-anywhere underline underline-offset-4"
              href={invoiceHref(profile.slug, row.invoiceId)}
            >
              {row.invoiceNumber}
            </a>
          {/if}
        </div>
      </li>
    {/each}
  </ul>
  {#if data.offset || list.more}
    <nav class="mt-4 flex items-center justify-between" aria-label="Stránky plateb">
      <Button
        variant="outline"
        disabled={!data.offset}
        href={data.offset ? url(data.status, data.offset - bankPageSize) : undefined}
      >
        Předchozí
      </Button>
      <span class="text-sm text-muted-foreground">
        {data.offset + 1}–{data.offset + list.items.length}
      </span>
      <Button
        variant="outline"
        disabled={!list.more}
        href={list.more ? url(data.status, data.offset + bankPageSize) : undefined}
      >
        Další
      </Button>
    </nav>
  {/if}
{:else}
  <div
    class="grid justify-items-center gap-2 rounded-xl border border-dashed px-5 py-12 text-center"
  >
    <Landmark class="mb-2 size-6 text-muted-foreground" />
    <h2 class="font-semibold">
      {data.status === "pending"
        ? "Žádné platby ke kontrole"
        : data.status
          ? "V tomto výběru nejsou žádné platby"
          : "Zatím tu nejsou žádné platby"}
    </h2>
    {#if !data.status}
      <p class="max-w-md text-sm text-muted-foreground">
        {list.accounts.length
          ? "Přidejte platbu k vystavené faktuře. Při shodě účtu, variabilního symbolu a částky k úhradě ji spárujeme automaticky."
          : "Nejdřív v nastavení přidejte účet pro příjem plateb."}
      </p>
    {/if}
  </div>
{/if}

{#if dialog}
  <BankDialog
    organizationId={profile.id}
    accounts={list.accounts}
    row={dialog.row}
    onresult={saved}
    onclose={() => {
      dialog = undefined;
      trigger?.focus({ preventScroll: true });
    }}
  />
{/if}
