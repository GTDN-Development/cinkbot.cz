<script lang="ts">
  import { goto, invalidate } from "$app/navigation";
  import { onDestroy, onMount } from "svelte";
  import {
    BellRing,
    Bell,
    CalendarClock,
    ChevronRight,
    Clock3,
    Landmark,
    History,
    LoaderCircle,
    Mail,
    MailWarning,
  } from "@lucide/svelte";
  import { bankForSource, type BankEntry } from "@cinkbot/core/bank";
  import {
    notificationLabels,
    notificationPageSize,
    type NotificationItem,
    type NotificationKind,
  } from "@cinkbot/core/notifications";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Dialog from "@cinkbot/ui/dialog";
  import { Checkbox } from "@cinkbot/ui/checkbox";
  import { invoiceHref, recurringHref, viewHref } from "#lib/navigation.ts";
  import { getInvoiceBankAccounts } from "#lib/invoices.remote.ts";
  import { getUnreadCount, openAlert, saveDigest } from "#lib/notifications.remote.ts";
  import { getWorkspace } from "#lib/workspace.ts";
  import { date, money, wrapAmount } from "#lib/invoices/format.ts";
  import BankDialog from "#lib/invoices/BankDialog.svelte";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
  const workspace = getWorkspace();
  const profile = $derived(data.profile);
  const list = $derived(data.list);
  const filters = [
    ["all", "Vše"],
    ["payment", "Nespárované platby"],
    ["reminder", "Upomínky"],
    ["other", "Ostatní"],
  ] as const;
  const icons = {
    payment: Landmark,
    reminder: Clock3,
    delivery: MailWarning,
    recurring: CalendarClock,
  };
  const labels = {
    payment: "Vyřešit",
    reminder: "Otevřít fakturu",
    delivery: "Otevřít fakturu",
    recurring: "Otevřít šablonu",
  };

  let pending = $state("");
  let problem = $state("");
  let stale = $state(false);
  let message = $state("");
  let digestOpen = $state(false);
  let digestError = $state("");
  let digestVersion = $state(0);
  let kinds = $state<NotificationKind[]>([]);
  let transfer = $state.raw<BankEntry>();
  let trigger: HTMLElement | null;
  let active = true;
  onDestroy(() => {
    active = false;
  });

  function url(filter: typeof data.filter, offset = 0) {
    const params = new URLSearchParams();
    if (filter !== "all") params.set("filter", filter);
    if (offset > 0) params.set("offset", String(offset));
    return viewHref(profile.slug, "notifications") + (params.size ? "?" + params : "");
  }

  function title(row: NotificationItem) {
    if (row.kind === "payment") {
      const bank = bankForSource(row.detail);
      return bank ? "Nespárovaná platba · " + bank.name : "Nespárovaná testovací platba";
    }
    if (row.kind === "reminder")
      return "Faktura " + row.reference + " zůstává po upomínce neuhrazená";
    if (row.kind === "recurring") return "Vystavení se nezdařilo · " + row.reference;
    const label =
      row.detail === "bounced"
        ? "E-mail se vrátil"
        : row.detail === "unknown"
          ? "Odeslání e-mailu se nepodařilo ověřit"
          : "E-mail se nepodařilo odeslat";
    return label + " · " + row.reference;
  }

  async function refresh() {
    try {
      await invalidate("app:notifications", true);
      stale = false;
    } catch {
      stale = true;
    }
  }

  onMount(() => {
    // The bell polls the count. A resolved item can disappear even if it was already read.
    let refreshing = false;
    async function sync() {
      if (refreshing) return;
      const badge = getUnreadCount({ organizationId: profile.id });
      if (!badge.loading) void badge.refresh().catch(() => {});
      if (pending || digestOpen || transfer) return;
      refreshing = true;
      await refresh();
      refreshing = false;
    }
    workspace.refresh = sync;
    return () => {
      if (workspace.refresh === sync) delete workspace.refresh;
    };
  });

  async function openItem(button: HTMLElement, id: string) {
    if (pending) return;
    const organizationId = profile.id;
    pending = id;
    problem = message = "";
    try {
      const result = await openAlert({ organizationId, id });
      if (!active || organizationId !== profile.id) return;
      void getUnreadCount({ organizationId })
        .refresh()
        .catch(() => {});
      if (!result.ok) {
        problem = "Upozornění už není dostupné.";
        await refresh();
        return;
      }
      const { kind, target, payment } = result.record;
      if (payment) {
        trigger = button;
        transfer = payment;
        await refresh();
      } else {
        await goto(
          kind === "recurring"
            ? recurringHref(profile.slug, target)
            : invoiceHref(profile.slug, target)
        );
      }
    } catch {
      problem = "Upozornění se nepodařilo otevřít. Zkuste to znovu.";
    } finally {
      pending = "";
    }
  }

  function loadDigest() {
    kinds = [...list.digestKinds];
    digestVersion = list.digestVersion;
  }

  async function updateDigest() {
    if (pending) return;
    pending = "digest";
    digestError = problem = message = "";
    try {
      const result = await saveDigest({
        organizationId: profile.id,
        kinds,
        version: digestVersion,
      });
      if (!result.ok) {
        if (result.reason === "conflict") {
          await refresh();
          if (!stale) loadDigest();
          digestError = stale
            ? "Nastavení se mezitím změnilo. Obnovte stránku a zkuste to znovu."
            : "Nastavení se mezitím změnilo. Zkontrolujte aktuální volby a uložte je znovu.";
          return;
        }
        digestError = "Zkontrolujte přístup k profilu a obnovte stránku.";
        return;
      }
      digestOpen = false;
      message = result.record.length ? "Ranní souhrn jsme nastavili." : "Ranní souhrn je vypnutý.";
      await refresh();
    } catch {
      digestError = "Nastavení se nepodařilo uložit. Zkuste to znovu.";
    } finally {
      pending = "";
    }
  }
</script>

<header class="mb-4 flex flex-wrap items-center justify-between gap-2 sm:mb-5">
  <h1 class="text-2xl font-semibold tracking-tight max-[23rem]:text-xl">Upozornění</h1>
  <Dialog.Root
    bind:open={
      () => digestOpen,
      (open) => {
        if (pending) return;
        digestOpen = open;
        if (open) {
          loadDigest();
          digestError = "";
        }
      }
    }
  >
    <Dialog.Trigger class={buttonVariants({ variant: "outline", class: "max-md:h-11" })}>
      <Mail /> Ranní souhrn
      {#if list.digestKinds.length}
        <span class="size-2 rounded-full bg-emerald-600" aria-hidden="true"></span>
        <span class="sr-only">Zapnuto</span>
      {/if}
    </Dialog.Trigger>
    <Dialog.Content mobileSheet class="max-h-[calc(100dvh-2rem)] overflow-y-auto">
      <Dialog.Header>
        <Dialog.Title>Ranní souhrn</Dialog.Title>
        <Dialog.Description class="wrap-anywhere">
          Kolem 7:00 vám pošleme nová nepřečtená upozornění z profilu {profile.name}. Každé jen
          jednou.
        </Dialog.Description>
      </Dialog.Header>
      <fieldset disabled={!!pending} class="grid text-sm">
        <legend class="mb-1 font-medium">Co zahrnout do souhrnu</legend>
        {#each list.kinds as kind}
          <div class="flex items-center gap-3">
            <Checkbox
              id={"digest-" + kind}
              checked={kinds.includes(kind)}
              onCheckedChange={(checked) =>
                (kinds = checked ? [...kinds, kind] : kinds.filter((k) => k !== kind))}
            />
            <label for={"digest-" + kind} class="flex min-h-11 flex-1 items-center">
              {kind === "payment" && !data.bankMail
                ? "Nespárované testovací platby"
                : notificationLabels[kind]}
            </label>
          </div>
        {/each}
      </fieldset>
      <div class="grid min-w-0 gap-1 text-[13px] text-muted-foreground">
        <p>Adresa pro souhrn</p>
        <p class="font-medium wrap-anywhere text-foreground">{data.user.email}</p>
        {#if list.digestKinds.length}
          <p>Souhrn vypnete zrušením všech voleb.</p>
        {/if}
      </div>
      {#if digestError}<p class="text-destructive text-sm" role="alert">{digestError}</p>{/if}
      <Dialog.Footer class="max-sm:grid max-sm:grid-cols-2">
        <Button
          variant="outline"
          class="max-md:h-11"
          onclick={() => (digestOpen = false)}
          disabled={!!pending}
        >
          Zrušit
        </Button>
        <Button class="max-md:h-11" onclick={updateDigest} disabled={!!pending}>
          {pending ? "Ukládám…" : "Uložit"}
        </Button>
      </Dialog.Footer>
    </Dialog.Content>
  </Dialog.Root>
</header>

<nav
  aria-label="Druh upozornění"
  class={[
    "mb-4 flex flex-wrap gap-1 max-sm:rounded-xl max-sm:bg-muted/70 max-sm:p-1",
    data.bankMatching && "max-sm:grid max-sm:grid-cols-2",
  ]}
>
  {#each filters as [filter, label]}
    {#if filter !== "payment" || data.bankMatching}
      <Button
        href={url(filter)}
        aria-current={filter === data.filter ? "page" : undefined}
        variant={filter === data.filter ? "secondary" : "ghost"}
        size="sm"
        class="aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground max-md:h-11 max-sm:flex-1 max-sm:px-1 max-sm:aria-[current=page]:shadow-sm max-[23rem]:text-[13px]"
        onclick={() => (problem = message = "")}
      >
        {label}
      </Button>
    {/if}
  {/each}
</nav>

{#if data.bankMatching && data.filter === "payment"}
  <div class="mb-4 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
    {#if list.items.length}
      <p>Platby tu zůstanou do spárování nebo vyřazení.</p>
    {/if}
    <Button
      size="sm"
      class="max-md:h-11"
      variant="outline"
      href={viewHref(profile.slug, "matching")}
    >
      <History /> Historie plateb
    </Button>
  </div>
{/if}

{#if problem}<p role="alert" class="text-destructive mb-4 text-sm">{problem}</p>{/if}
{#if message}<p role="status" class="mb-4 text-sm">{message}</p>{/if}
{#if stale}
  <div role="alert" class="mb-4 flex flex-wrap items-center gap-2 text-sm">
    Upozornění se nepodařilo obnovit.
    <Button variant="outline" onclick={refresh}>Zkusit znovu</Button>
  </div>
{/if}

{#if list.items.length}
  <ul class="divide-y overflow-hidden rounded-xl border">
    {#each list.items as row (row.id)}
      {@const Icon = icons[row.kind]}
      <li
        class="relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 p-4 text-sm hover:bg-muted/50 max-[23rem]:gap-2 max-[23rem]:px-3 sm:p-5"
      >
        <div
          class={[
            "rounded-full p-2.5",
            row.openedAt
              ? "bg-muted text-muted-foreground"
              : "bg-secondary text-secondary-foreground",
          ]}
        >
          <Icon class="size-4" aria-hidden="true" />
        </div>
        <div id={"notification-" + row.id} class="grid min-w-0 gap-1 wrap-anywhere">
          <h2 class={row.openedAt ? "font-medium" : "font-semibold"}>
            {#if !row.openedAt}
              <span class="bg-primary mr-1 inline-block size-2 rounded-full align-middle">
                <span class="sr-only">Nepřečteno</span>
              </span>
            {/if}
            {title(row)}
          </h2>
          <div
            class="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[13px] text-muted-foreground"
          >
            <time datetime={row.at.toISOString()}>{date(row.at.toISOString())}</time>
            {#if row.kind === "payment"}
              <span>{row.reference ? "VS " + row.reference : "Bez VS"}</span>
            {/if}
            {#if row.amountHalere}
              <span class="font-medium text-foreground tabular-nums">
                {row.kind === "reminder" ? "Zbývá uhradit " : ""}{wrapAmount(
                  money(row.amountHalere)
                )}
              </span>
            {/if}
            {#if row.kind === "recurring"}<span>{row.detail}</span>{/if}
          </div>
        </div>
        <!-- Keep the trigger focusable if a payment dialog closes before its list refresh finishes. -->
        <button
          type="button"
          class="focus-visible:after:ring-ring flex min-h-11 items-center gap-1 font-medium after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset"
          aria-label={labels[row.kind]}
          aria-describedby={"notification-" + row.id}
          aria-haspopup={row.kind === "payment" ? "dialog" : undefined}
          aria-busy={pending === row.id}
          aria-disabled={!!pending}
          disabled={!!pending && pending !== row.id}
          onclick={(event) => openItem(event.currentTarget, row.id)}
        >
          {#if row.kind === "payment"}{labels.payment}{/if}
          {#if pending === row.id}
            <LoaderCircle
              aria-hidden="true"
              class="size-4 animate-spin motion-reduce:animate-none"
            />
          {:else}
            <ChevronRight aria-hidden="true" class="size-4 text-muted-foreground" />
          {/if}
        </button>
      </li>
    {/each}
  </ul>
  {#if data.offset || list.more}
    <nav
      class="mt-4 flex items-center justify-between gap-1 text-sm"
      aria-label="Stránky upozornění"
    >
      <Button
        variant="outline"
        size="sm"
        disabled={!data.offset}
        href={data.offset ? url(data.filter, data.offset - notificationPageSize) : undefined}
      >
        Předchozí
      </Button>
      <span>{data.offset + 1}–{data.offset + list.items.length}</span>
      <Button
        variant="outline"
        size="sm"
        disabled={!list.more}
        href={list.more ? url(data.filter, data.offset + notificationPageSize) : undefined}
      >
        Další
      </Button>
    </nav>
  {/if}
{:else}
  <div
    class="grid justify-items-center gap-2 rounded-xl border border-dashed px-5 py-12 text-center"
  >
    {#if data.filter === "all"}<Bell class="mb-2 size-6 text-muted-foreground" />{:else}<BellRing
        class="mb-2 size-6 text-muted-foreground"
      />{/if}
    <h2 class="font-semibold">
      {data.filter === "all"
        ? "Žádná aktuální upozornění"
        : "V tomto výběru nejsou žádná upozornění"}
    </h2>
    {#if data.filter === "reminder"}
      <p class="max-w-md text-sm text-muted-foreground">
        Neuhrazené faktury se tu objeví den po odeslání upomínky.
      </p>
    {:else if data.filter === "other"}
      <p class="max-w-md text-sm text-muted-foreground">
        Zde najdete potíže s doručením e-mailů a vystavením pravidelných faktur.
      </p>
    {/if}
  </div>
{/if}

{#if transfer}
  {@const accounts = getInvoiceBankAccounts({ organizationId: profile.id })}
  <BankDialog
    slug={profile.slug}
    organizationId={profile.id}
    accounts={[]}
    bankAccountLabels={accounts.error ? undefined : accounts.current?.bankAccountLabels}
    row={transfer}
    onresult={async (entry) => {
      message = entry.status === "matched" ? "Platba je spárovaná." : "Platba je vyřazená.";
      await refresh();
    }}
    onclose={() => {
      transfer = undefined;
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
      else document.getElementById("main")?.focus({ preventScroll: true });
    }}
  />
{/if}
