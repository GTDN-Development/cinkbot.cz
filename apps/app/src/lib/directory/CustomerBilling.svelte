<script lang="ts">
  import { reportPreferences } from "../dashboard/preferences.svelte.ts";
  import { linkPeriod, selection, setPeriod, type PeriodSelection } from "../dashboard/report.ts";
  import { today } from "../invoices/format.ts";
  import InvoiceSummary from "../invoices/InvoiceSummary.svelte";
  import { goto } from "$app/navigation";
  import { page, navigating } from "$app/state";
  import { LoaderCircle } from "@lucide/svelte";
  import type {
    CustomerBilling,
    InvoiceActivity,
    InvoiceActivityInput,
  } from "@cinkbot/core/invoice";
  import { Button } from "@cinkbot/ui/button";
  import * as Card from "@cinkbot/ui/card";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import BillingChart from "../dashboard/BillingChart.svelte";
  import { count, documents, months } from "../dashboard/format.ts";
  import SummaryAmount from "../dashboard/SummaryAmount.svelte";

  let {
    data,
    slug,
    activity,
    filters,
  }: {
    data: CustomerBilling;
    slug: string;
    activity: InvoiceActivity;
    filters: InvoiceActivityInput;
  } = $props();
  const report = reportPreferences();
  let summary = $state<InvoiceSummary>();
  export function refreshRows() {
    return summary?.refreshRows();
  }
  const hasChart = $derived(
    data.issued.count > 1 && data.months.some((month) => month.grossHalere !== "0")
  );
  const years = $derived([...new Set([...data.years, data.year])].sort((a, b) => b - a));
  const rows = $derived(
    data.months.map((row) => ({ period: months[row.month - 1], invoicedHalere: row.grossHalere }))
  );
  const timing = $derived(data.paymentTiming);
  const average = $derived(timing.averageDays);
  const url = $derived(page.shallow?.url ?? page.url);
  const changingPeriod = $derived(
    navigating.to?.url.pathname === url.pathname &&
      ["period", "from", "to"].some(
        (key) => navigating.to?.url.searchParams.get(key) !== url.searchParams.get(key)
      )
  );
  const switching = $derived(
    navigating.to?.url.pathname === url.pathname &&
      navigating.to.url.searchParams.get("year") !== url.searchParams.get("year")
  );

  function changePeriod(period: PeriodSelection) {
    const target = new URL(url.href);
    setPeriod(target.searchParams, period);
    target.hash = "";
    report.update({ period });
    void goto(target, { reset: false, replace: true });
  }

  function changeYear(year: string) {
    if (!switching && year === String(data.year)) return;
    report.update({ year: year === today().slice(0, 4) ? undefined : Number(year) });
    const target = new URL(url.href);
    target.searchParams.set("year", year);
    // Keep the summary independent of the annual chart's year.
    setPeriod(target.searchParams, selection(filters));
    target.hash = "";
    void goto(target, { reset: false, replace: true });
  }

  function showInvoices(status: string) {
    const target = new URL(url.pathname, url.href);
    if (url.searchParams.has("year")) target.searchParams.set("year", String(data.year));
    if (linkPeriod(url.searchParams)) setPeriod(target.searchParams, selection(filters));
    if (url.searchParams.has("limit"))
      target.searchParams.set("limit", url.searchParams.get("limit")!);
    target.searchParams.set("status", status);
    target.hash = "faktury";
    return target.pathname + target.search + target.hash;
  }
</script>

<section
  aria-label="Fakturace kontaktu"
  class="grid min-w-0 gap-3 sm:gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"
>
  <div class="col-span-full min-w-0">
    <InvoiceSummary
      bind:this={summary}
      overview
      busy={changingPeriod}
      {activity}
      {filters}
      {slug}
      balances={{
        outstandingHalere: data.outstanding.amountHalere,
        unpaidCount: data.outstanding.count,
        overdueHalere: data.overdue.amountHalere,
        overdueCount: data.overdue.count,
      }}
      unpaidHref={showInvoices("unpaid")}
      overdueHref={showInvoices("overdue")}
      onperiod={changePeriod}
    />
  </div>
  <Card.Root
    class="min-w-0 gap-4 wrap-anywhere max-sm:[--card-spacing:--spacing(4)] sm:[--card-spacing:--spacing(5)]"
  >
    <Card.Header class="gap-1" aria-busy={switching}>
      <Card.Description class="flex items-center gap-1.5">
        {years.length === 1 ? "Fakturace v roce " + data.year : "Roční fakturace"}
        {#if switching}<LoaderCircle class="size-4 animate-spin motion-reduce:animate-none" />{/if}
      </Card.Description>
      {#if years.length > 1}
        <Card.Action class="md:-my-1.5">
          <form method="get">
            <NativeSelect.Root
              name="year"
              aria-label="Rok fakturace"
              size="sm"
              class="max-md:[&_select]:h-11!"
              aria-busy={switching}
              bind:value={() => String(data.year), changeYear}
            >
              {#each years as year}
                <NativeSelect.Option value={String(year)}>
                  {year}{year === Number(today().slice(0, 4)) ? " · letos" : ""}
                </NativeSelect.Option>
              {/each}
            </NativeSelect.Root>
            <noscript>
              {#each Object.entries(selection(filters)) as [key, value]}
                <input type="hidden" name={key} {value} />
              {/each}
              {#each ["status", "offset", "limit", "search", "tag", "sort", "direction"] as key}
                {#if url.searchParams.has(key)}
                  <input type="hidden" name={key} value={url.searchParams.get(key)} />
                {/if}
              {/each}
              <Button class="mt-1" size="sm" type="submit" variant="outline">Zobrazit</Button>
            </noscript>
          </form>
        </Card.Action>
      {/if}
      <Card.Title class="col-span-full">
        <SummaryAmount halere={data.issued.grossHalere} />
      </Card.Title>
      <p class="col-span-full text-[13px] text-muted-foreground">{documents(data.issued.count)}</p>
    </Card.Header>
    {#if hasChart}
      <Card.Content class="grid min-w-0 gap-3">
        <BillingChart {rows} invoicedOnly label={"Vyfakturováno v roce " + data.year} />
      </Card.Content>
    {/if}
  </Card.Root>

  <Card.Root
    class="min-w-0 self-start wrap-anywhere max-sm:[--card-spacing:--spacing(4)] sm:[--card-spacing:--spacing(5)]"
  >
    <Card.Header class="gap-1">
      <Card.Description>{timing.count === 1 ? "Zaplaceno" : "Průměrně platí"}</Card.Description>
      <Card.Title class="text-xl font-semibold tracking-tight tabular-nums">
        {#if average === null}—
        {:else if average === 0}V den splatnosti
        {:else}{count(Math.abs(average), "den", "dny", "dní")}
          {average < 0 ? "před splatností" : "po splatnosti"}{/if}
      </Card.Title>
      <p class="text-[13px] text-muted-foreground">
        {#if timing.count}Podle {count(
            timing.count,
            "uhrazené faktury",
            "uhrazených faktur",
            "uhrazených faktur"
          )} · za celou dobu
        {:else}Zatím bez plně uhrazených faktur{/if}
      </p>
    </Card.Header>
  </Card.Root>
</section>
