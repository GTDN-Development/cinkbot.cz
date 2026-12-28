<script lang="ts">
  import { onMount } from "svelte";
  import type { ReportPeriod } from "@cinkbot/core/report-period";
  import { navigating, page } from "$app/state";
  import { goto, invalidate } from "$app/navigation";
  import { FilePenLine, Plus } from "@lucide/svelte";
  import { missingSupplierFields } from "@cinkbot/core/supplier";
  import { Badge } from "@cinkbot/ui/badge";
  import { Button } from "@cinkbot/ui/button";
  import Activity from "#lib/dashboard/Activity.svelte";
  import BankBalances from "#lib/dashboard/BankBalances.svelte";
  import GettingStarted from "#lib/dashboard/GettingStarted.svelte";
  import InvoiceSummary from "#lib/invoices/InvoiceSummary.svelte";
  import { reportPreferences } from "#lib/dashboard/preferences.svelte.ts";
  import { sum } from "#lib/dashboard/format.ts";
  import { today } from "#lib/invoices/format.ts";
  import { invoiceHref, viewHref } from "#lib/navigation.ts";
  import { onResume } from "#lib/refresh.svelte.ts";
  import { getWorkspace } from "#lib/workspace.ts";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
  const workspace = getWorkspace();
  const profile = $derived(data.profile);
  const dashboard = $derived(data.dashboard);
  const report = reportPreferences();
  const total = $derived(sum(dashboard.rows));
  const period = $derived(dashboard.period);
  let cards = $state<InvoiceSummary>();
  const switching = $derived(
    navigating.to?.url.pathname === page.url.pathname &&
      navigating.to.url.searchParams.get("period") !== page.url.searchParams.get("period")
  );
  function changePeriod(next: ReportPeriod) {
    const target = new URL(page.url.href);
    target.searchParams.set("period", next);
    report.update({ period: next });
    void goto(target, { reset: false, replace: true });
  }
  const oldestDays = $derived(
    dashboard.overdue.oldestDueDate
      ? (Date.parse(dashboard.today) - Date.parse(dashboard.overdue.oldestDueDate)) / 86400000
      : 0
  );
  const bankBalances = $derived(data.bankMail ? data.bankBalances : []);
  const invoices = $derived(viewHref(profile.slug, "invoices"));
  const incomplete = $derived(data.settings && missingSupplierFields(data.settings).length > 0);
  let stale = $state(false);
  const day = new Intl.DateTimeFormat("cs-CZ", {
    weekday: "long",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    timeZone: "Europe/Prague",
  });

  async function refresh() {
    try {
      await invalidate("app:dashboard", true);
      void cards?.refreshRows();
      stale = false;
    } catch {
      stale = true;
    }
  }

  let waking = false;
  async function wake() {
    if (waking || document.hidden || !navigator.onLine) return;
    waking = true;
    await refresh();
    waking = false;
  }
  onResume(wake, today);
  onMount(() => {
    workspace.refresh = refresh;
    return () => {
      if (workspace.refresh === refresh) delete workspace.refresh;
    };
  });
</script>

<header class="mb-4 flex flex-wrap items-center justify-between gap-3 sm:mb-6 sm:gap-4">
  <div class="min-w-0 wrap-anywhere">
    <h1 class="text-2xl font-semibold tracking-tight">Přehled</h1>
    <p class="mt-1 text-muted-foreground">
      <time datetime={dashboard.today} class="inline-block first-letter:uppercase">
        {day.format(new Date(dashboard.today))}
      </time>
      · {profile.name}
    </p>
  </div>
  <div class="flex flex-wrap gap-2 max-sm:w-full max-sm:[&>*]:flex-auto">
    <Button variant="outline" class="max-md:h-11 max-sm:px-2" href={invoices + "?status=draft"}>
      <FilePenLine />Koncepty <Badge variant="secondary">{dashboard.draftCount}</Badge>
    </Button>
    {#if profile.role !== "accountant"}
      <Button
        variant={incomplete ? "outline" : "default"}
        class="max-md:h-11 max-sm:px-2"
        href={invoiceHref(profile.slug, "nova")}
      >
        <Plus />Nová faktura
      </Button>
    {/if}
  </div>
</header>

<div class="grid min-w-0 gap-4">
  {#if stale}
    <div role="alert" class="flex flex-wrap items-center gap-2 text-sm">
      Přehled se nepodařilo obnovit.
      <Button variant="outline" onclick={refresh}>Zkusit znovu</Button>
    </div>
  {/if}
  {#if incomplete || !dashboard.recent.length}
    <GettingStarted {profile} settings={data.settings} year={Number(dashboard.today.slice(0, 4))} />
  {/if}
  <InvoiceSummary
    bind:this={cards}
    overview
    busy={switching}
    {oldestDays}
    filters={{ organizationId: profile.id, period }}
    slug={profile.slug}
    activity={{
      today: dashboard.today,
      count: total.invoiceCount,
      grossHalere: total.invoicedHalere,
      paidHalere: total.receivedHalere,
      paymentCount: total.paymentCount - dashboard.refundCount,
      refundCount: dashboard.refundCount,
    }}
    balances={{
      outstandingHalere: dashboard.outstanding.amountHalere,
      unpaidCount: dashboard.outstanding.count,
      overdueCount: dashboard.overdue.count,
      overdueHalere: dashboard.overdue.amountHalere,
    }}
    unpaidHref={invoices + "?status=unpaid"}
    overdueHref={invoices + "?status=overdue"}
    onperiod={changePeriod}
  />
  {#if data.bankMatching && profile.role === "owner" && (data.bankPending > 0 || bankBalances.length)}
    <BankBalances
      balances={bankBalances}
      pending={data.bankPending}
      today={dashboard.today}
      slug={profile.slug}
    />
  {/if}
  {#if dashboard.recent.length}
    <Activity
      {profile}
      {refresh}
      data={dashboard}
      quarters={report.quarters}
      onquarters={(quarters) => report.update({ quarters })}
    />
  {/if}
</div>
