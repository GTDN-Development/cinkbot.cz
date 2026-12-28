<script lang="ts">
  import { reportPreferences } from "../dashboard/preferences.svelte.ts";
  import { today } from "../invoices/format.ts";
  import { goto } from "$app/navigation";
  import { page, navigating } from "$app/state";
  import { CircleAlert, LoaderCircle } from "@lucide/svelte";
  import type { CustomerBilling } from "@cinkbot/core/invoice";
  import { Button } from "@cinkbot/ui/button";
  import * as Card from "@cinkbot/ui/card";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import BillingChart from "../dashboard/BillingChart.svelte";
  import { amount, count, documents, invoices, months } from "../dashboard/format.ts";

  let { data }: { data: CustomerBilling } = $props();
  const report = reportPreferences();
  const hasChart = $derived(
    data.issued.count > 1 && data.months.some((month) => month.grossHalere !== "0")
  );
  const years = $derived([...new Set([...data.years, data.year])].sort((a, b) => b - a));
  const rows = $derived(
    data.months.map((row) => ({ period: months[row.month - 1], invoicedHalere: row.grossHalere }))
  );
  const timing = $derived(data.paymentTiming);
  const average = $derived(timing.averageDays);
  const balances = $derived([
    { title: "Neuhrazeno", value: data.outstanding, status: "unpaid" },
    { title: "Po splatnosti", value: data.overdue, status: "overdue" },
  ]);
  const url = $derived(page.shallow?.url ?? page.url);
  const switching = $derived(
    navigating.to?.url.pathname === url.pathname &&
      navigating.to.url.searchParams.get("year") !== url.searchParams.get("year")
  );

  function changeYear(year: string) {
    if (year === String(data.year)) return;
    report.update({ year: year === today().slice(0, 4) ? undefined : Number(year) });
    const target = new URL(url.href);
    target.searchParams.set("year", year);
    target.hash = "";
    void goto(target, { reset: false, replace: true });
  }

  function showInvoices(status: string) {
    const target = new URL(url.pathname, url.href);
    if (url.searchParams.has("year")) target.searchParams.set("year", String(data.year));
    if (url.searchParams.has("limit"))
      target.searchParams.set("limit", url.searchParams.get("limit")!);
    target.searchParams.set("status", status);
    target.hash = "faktury";
    return target.pathname + target.search + target.hash;
  }
</script>

<section
  aria-label="Fakturace kontaktu"
  class={[
    "grid min-w-0 grid-cols-2 items-start gap-3 sm:gap-4",
    hasChart ? "lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]" : "lg:grid-cols-4",
  ]}
>
  <Card.Root
    class={[
      "col-span-2 min-w-0 gap-4 self-stretch wrap-anywhere max-sm:[--card-spacing:--spacing(4)] sm:[--card-spacing:--spacing(5)] lg:col-span-1",
      hasChart && "lg:row-span-3",
    ]}
  >
    <Card.Header class="gap-1" aria-busy={switching}>
      <Card.Description class="flex items-center gap-1.5">
        {years.length === 1 ? "Vyfakturováno v roce " + data.year : "Vyfakturováno"}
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
              disabled={switching}
              bind:value={() => String(data.year), changeYear}
            >
              {#each years as year}
                <NativeSelect.Option value={String(year)}>
                  {year}{year === Number(today().slice(0, 4)) ? " · letos" : ""}
                </NativeSelect.Option>
              {/each}
            </NativeSelect.Root>
            <noscript>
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
      <Card.Title
        class={[
          "col-span-full text-2xl font-bold tracking-tight tabular-nums sm:text-[1.75rem] sm:leading-tight",
          data.issued.grossHalere.length > 10 && "text-xl!",
        ]}
      >
        {amount(data.issued.grossHalere)}
      </Card.Title>
      <p class="col-span-full text-[13px] text-muted-foreground">{documents(data.issued.count)}</p>
    </Card.Header>
    {#if hasChart}
      <Card.Content class="grid min-w-0 gap-3">
        <BillingChart {rows} invoicedOnly label={"Vyfakturováno v roce " + data.year} />
      </Card.Content>
    {/if}
  </Card.Root>

  {#each balances as balance}
    <Card.Root
      class="relative min-w-0 self-stretch wrap-anywhere max-sm:[--card-spacing:--spacing(3)] sm:[--card-spacing:--spacing(5)]"
    >
      <Card.Header class="gap-1">
        <Card.Description
          class={[
            "flex items-center gap-1.5",
            balance.status === "overdue" && balance.value.count && "text-destructive",
          ]}
        >
          {#if balance.status === "overdue" && balance.value.count}<CircleAlert
              class="size-4 shrink-0 max-sm:hidden"
            />{/if}
          <a
            class="focus-visible:outline-ring after:absolute after:inset-0 after:rounded-xl hover:underline focus-visible:after:outline-2"
            href={showInvoices(balance.status)}
          >
            {balance.title}
          </a>
        </Card.Description>
        <Card.Title
          class={[
            "text-xl font-bold tracking-tight tabular-nums sm:text-[1.75rem] sm:leading-tight",
            balance.value.amountHalere.length > 10 && "text-base! sm:text-xl!",
            "max-[23rem]:text-base",
          ]}
        >
          {amount(balance.value.amountHalere)}
        </Card.Title>
        <p class="text-xs text-muted-foreground sm:text-[13px]">
          {invoices(balance.value.count) + " za všechny roky"}
        </p>
      </Card.Header>
    </Card.Root>
  {/each}
  <Card.Root
    class="col-span-2 min-w-0 self-stretch wrap-anywhere max-sm:[--card-spacing:--spacing(4)] sm:[--card-spacing:--spacing(5)] lg:col-span-1"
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
