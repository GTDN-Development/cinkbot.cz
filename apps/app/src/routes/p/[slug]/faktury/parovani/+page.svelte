<script lang="ts">
  import { onMount } from "svelte";
  import { goto, invalidate } from "$app/navigation";
  import { CircleCheck, FlaskConical, Landmark, Plus, RefreshCw } from "@lucide/svelte";
  import { bankPageSize, bankForSource, type BankEntry } from "@cinkbot/core/bank";
  import { Button } from "@cinkbot/ui/button";
  import { Badge } from "@cinkbot/ui/badge";
  import { accountLabel } from "#lib/account-label.ts";
  import { invoiceHref, labels, viewHref } from "#lib/navigation.ts";
  import { onResume } from "#lib/refresh.svelte.ts";
  import { getWorkspace } from "#lib/workspace.ts";
  import { money, date, wrapAmount } from "#lib/invoices/format.ts";
  import { discrepancyLabel, states, transactionId } from "#lib/invoices/bank.ts";
  import BankDialog from "#lib/invoices/BankDialog.svelte";
  import BankNoticePreview from "#lib/invoices/BankNoticePreview.svelte";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
  const workspace = getWorkspace();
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
    workspace.refresh = refresh;
    return () => {
      if (workspace.refresh === refresh) delete workspace.refresh;
    };
  });
  let dialog = $state.raw<{ row?: BankEntry }>();
  let result = $state.raw<BankEntry>();
  let refreshError = $state(false);
  let refreshing = $state(false);
  let trigger: HTMLElement | null;

  async function refresh() {
    if (refreshing || dialog) return;
    refreshing = true;
    try {
      await invalidate("app:bank", true);
      refreshError = false;
    } catch {
      refreshError = true;
    } finally {
      refreshing = false;
    }
  }

  onResume(() => {
    if (data.bankMail) void refresh();
  });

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
      else if (dialog?.row && entry.status === "pending") {
        await goto(url("pending"), { invalidateAll: true });
      } else await invalidate("app:bank", true);
    } catch {
      refreshError = true;
    }
  }
</script>

<header class="mb-5 flex flex-wrap items-center justify-between gap-3">
  <h1 class="text-2xl font-semibold tracking-tight">{labels.matching}</h1>
  <div class="flex flex-wrap gap-2 max-sm:w-full max-md:[&>*]:h-11 max-sm:[&>*]:grow">
    {#if data.bankMail}
      <Button
        variant="outline"
        disabled={!ready || refreshing}
        onclick={refresh}
        aria-busy={refreshing}
      >
        <RefreshCw class={refreshing ? "animate-spin motion-reduce:animate-none" : ""} /> Obnovit
      </Button>
    {/if}
    <Button
      variant="outline"
      href={viewHref(profile.slug, "bank") +
        (data.bankMail && list.accounts.length ? "#aviza" : "")}
    >
      <Landmark />
      {list.accounts.length ? "Bankovní účty" : "Nastavit bankovní účet"}
    </Button>
  </div>
</header>

{#if data.testTransactions}
  <div class="mb-5 flex flex-wrap items-center gap-3 rounded-xl border bg-muted/40 p-4 text-sm">
    <div class="min-w-0 flex-auto sm:flex-1">
      <p class="flex items-center gap-2 font-medium">
        <FlaskConical class="size-4" /> Testovací režim
      </p>
      <p class="mt-1 text-[13px] text-muted-foreground">
        Náhled avíza nic neuloží. Spárování testovací platby změní úhrady faktury.
      </p>
    </div>
    <div class="flex flex-wrap gap-2 max-sm:w-full">
      <BankNoticePreview
        accounts={list.accounts}
        bankAccountLabels={list.bankAccountLabels}
        organizationId={profile.id}
        disabled={!ready}
      />
      {#if list.accounts.length}
        <Button
          variant={data.bankMail ? "outline" : "default"}
          disabled={!ready}
          class="max-md:h-11 max-sm:w-full"
          onclick={(event) => show(event.currentTarget)}
        >
          <Plus /> Přidat testovací platbu
        </Button>
      {/if}
    </div>
  </div>
{/if}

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
        · {result.reviewVersion ? "Vráceno ke kontrole" : discrepancyLabel(result)}
      {/if}
    </span>
  </p>
{/if}
{#if refreshError}
  <p role="alert" class="text-destructive mb-4 text-sm">
    Přehled se nepodařilo aktualizovat. Obnovte stránku.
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
        "aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground max-md:h-11 max-sm:gap-1 max-sm:px-1 max-sm:text-[13px] max-sm:aria-[current=page]:shadow-sm",
        !status || status === "pending" ? "col-span-3" : "col-span-2",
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
        class="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-4 text-sm md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_9rem] md:px-5"
      >
        <div class="min-w-0 wrap-anywhere max-md:contents">
          <div
            class="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold max-md:col-span-full max-md:justify-between"
          >
            {row.variableSymbol ? "VS " + row.variableSymbol : "Bez VS"}
            <span class="ml-auto tabular-nums md:hidden">
              {wrapAmount(money(row.amountHalere))}
            </span>
          </div>
          <div class="col-span-full text-[13px] text-muted-foreground md:mt-1">
            <time datetime={row.paidOn}>{date(row.paidOn)}</time> · {accountLabel(
              row.account,
              list.bankAccountLabels
            )}
          </div>
          <div
            class="col-span-full flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground md:mt-1"
          >
            <Badge variant={row.source === "test" ? "outline" : "secondary"}>
              {#if row.source === "test"}<FlaskConical />Testovací platba{:else}{bankForSource(
                  row.source
                )?.name}{/if}
            </Badge>
            <span>ID {transactionId(row)}</span>
          </div>
        </div>
        <div class="min-w-0 wrap-anywhere max-md:mt-2">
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
            <p
              class={[
                "mt-1 text-[13px]",
                row.status === "pending" && row.reason === "possible_duplicate"
                  ? "font-medium text-amber-800 dark:text-amber-200"
                  : "text-muted-foreground",
              ]}
            >
              {row.status === "matched" ? "Spárováno ručně" : discrepancyLabel(row)}
            </p>
          {:else if row.status === "matched"}
            <p class="mt-1 text-[13px] text-muted-foreground">
              Automaticky · Shoda VS, účtu a částky
            </p>
          {/if}
        </div>
        <div class="text-right font-semibold tabular-nums max-md:hidden">
          {money(row.amountHalere)}
        </div>
        <div
          class="grid min-w-0 justify-items-end gap-1 text-right max-md:mt-2 max-md:max-w-32 max-md:[&_a]:min-h-6"
        >
          {#if row.status === "pending"}
            <Button
              disabled={!ready}
              variant="outline"
              class="max-md:h-11"
              onclick={(event) => show(event.currentTarget, row)}
            >
              Zkontrolovat
            </Button>
          {:else}
            {#if row.invoiceId}
              <a
                class="font-medium wrap-anywhere underline underline-offset-4"
                href={invoiceHref(profile.slug, row.invoiceId)}
              >
                {row.invoiceNumber}
              </a>
            {/if}
            {#if row.reversalBlocked}
              <p class="text-xs text-muted-foreground">
                Spárování můžete zrušit až po opravě vratky u faktury.
              </p>
            {:else}
              <Button
                disabled={!ready}
                variant="ghost"
                size="sm"
                class="h-auto min-h-8 px-2 text-[13px] whitespace-normal text-muted-foreground max-md:min-h-11 max-md:max-w-32"
                onclick={(event) => show(event.currentTarget, row)}
              >
                {row.status === "matched" ? "Zrušit spárování" : "Vrátit ke kontrole"}
              </Button>
            {/if}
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
        {#if data.bankMail}
          Příchozí platby z ověřených avíz se zobrazí po připojení účtu. Samostatná avíza o zůstatku
          najdete na přehledu.
        {:else}
          {list.accounts.length
            ? "Přidejte platbu k vystavené faktuře. Při shodě účtu, variabilního symbolu a částky k úhradě ji spárujeme automaticky."
            : "Nejdřív v nastavení přidejte účet pro příjem plateb."}
        {/if}
      </p>
    {/if}
  </div>
{/if}

{#if dialog}
  <BankDialog
    slug={profile.slug}
    organizationId={profile.id}
    accounts={list.accounts}
    bankAccountLabels={list.bankAccountLabels}
    row={dialog.row}
    onresult={saved}
    onclose={() => {
      dialog = undefined;
      const target = trigger?.isConnected ? trigger : document.getElementById("main");
      target?.focus({ preventScroll: true });
    }}
  />
{/if}
