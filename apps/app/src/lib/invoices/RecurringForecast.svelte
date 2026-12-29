<script lang="ts">
  import ChartTable from "../dashboard/ChartTable.svelte";
  import type { RecurringList } from "@cinkbot/core/recurring";
  import * as Card from "@cinkbot/ui/card";
  import * as Table from "@cinkbot/ui/table";
  import { amount, invoices, months, shortMonths } from "../dashboard/format.ts";
  import { wrapAmount } from "./format.ts";

  let { forecast }: { forecast: RecurringList["forecast"] } = $props();
  const group = $props.id();
  const totals = $derived([
    { label: "Příštích 30 dní", value: forecast.next30 },
    { label: "Do konce roku", value: forecast.thisYear },
    { label: "Zobrazených 12 měsíců", value: forecast.total },
  ]);
  const rows = $derived(
    forecast.months.map((row) => {
      const month = Number(row.month.slice(5)) - 1;
      return {
        ...row,
        label: months[month] + " " + row.month.slice(0, 4),
        short: shortMonths[month],
        number: month + 1,
      };
    })
  );
  // Use approximate values only for the scale. The selected amount keeps every haléř.
  const scale = new Intl.NumberFormat("cs-CZ", {
    notation: "compact",
    maximumSignificantDigits: 3,
  });
  const maximum = $derived(Math.max(...rows.map((row) => Number(row.netHalere))));
  let selected = $state(0);
  let hovered = $state<number>();
  const current = $derived(rows[hovered ?? selected]);
</script>

<Card.Root size="sm" class="min-w-0 sm:[--card-spacing:--spacing(5)]!">
  <Card.Content class="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-8">
    <div class="min-w-0">
      <h2
        id="plan"
        tabindex="-1"
        class="focus-visible:ring-ring flex scroll-mt-[calc(var(--header-height)+2rem)] flex-wrap items-baseline gap-x-2 gap-y-1 rounded-sm text-base font-semibold outline-none focus-visible:ring-2 focus-visible:ring-offset-2"
      >
        Plánovaná fakturace bez DPH
        <span class="text-[13px] font-normal text-muted-foreground">
          {rows[0].label} – {rows[rows.length - 1].label.toLowerCase()}
        </span>
      </h2>
      <p
        class="mt-2 mb-4 flex flex-wrap items-baseline gap-x-2 wrap-anywhere tabular-nums noscript:hidden"
      >
        <span>{current.label}</span>
        <strong class="text-lg font-semibold tracking-tight">
          {wrapAmount(amount(current.netHalere))}
        </strong>
        <span class="text-[13px] text-muted-foreground">{invoices(current.count)}</span>
      </p>
      <fieldset
        class="relative grid min-w-0 grid-cols-12 text-xs text-muted-foreground sm:ml-16 noscript:hidden"
      >
        <legend class="sr-only">Plánované faktury za měsíc bez DPH</legend>
        <div
          aria-hidden="true"
          class="absolute inset-x-0 top-0 flex h-32 flex-col justify-between sm:h-40"
        >
          {#each [0, 1, 2, 3, 4] as line}
            <span class={["relative border-t", line !== 4 && "border-dashed"]}>
              {#if maximum > 0}
                <span
                  class="absolute right-full mr-2 -translate-y-1/2 whitespace-nowrap tabular-nums max-sm:hidden"
                >
                  {scale.format((maximum * (4 - line)) / 400)}
                </span>
              {/if}
            </span>
          {/each}
        </div>
        {#each rows as row, index (row.month)}
          <label class="relative min-w-0 cursor-pointer text-center">
            <input
              type="radio"
              name={group}
              value={index}
              bind:group={selected}
              aria-label={row.label +
                ", " +
                invoices(row.count) +
                ", " +
                amount(row.netHalere) +
                " bez DPH"}
              class="peer absolute inset-0 size-full cursor-pointer opacity-0"
              onpointerenter={() => (hovered = index)}
              onpointerleave={() => (hovered = undefined)}
              onfocus={() => (hovered = undefined)}
            />
            <span
              class="peer-focus-visible:outline-ring flex h-32 items-end justify-center rounded-sm peer-focus-visible:outline-2 sm:h-40"
            >
              <span
                class={[
                  "w-2/3 max-w-10 rounded-t-sm sm:rounded-t-md",
                  row === current ? "bg-chart-1" : "bg-chart-2",
                  row.netHalere !== "0" && "min-h-0.5",
                ]}
                style:height={(maximum ? (Number(row.netHalere) / maximum) * 100 : 0) + "%"}
              ></span>
            </span>
            <span class={["mt-2 block", row === current && "font-semibold text-foreground"]}>
              <span class="sm:hidden">{row.number}</span>
              <span class="max-sm:hidden">{row.short}</span>
            </span>
            {#if !index || row.number === 1}
              <span class="mt-0.5 block text-[11px] max-sm:hidden">{row.month.slice(0, 4)}</span>
            {/if}
          </label>
        {/each}
      </fieldset>
    </div>
    <dl class="grid min-w-0 divide-y border-t tabular-nums lg:border-t-0 lg:border-l lg:pl-6">
      {#each totals as total}
        <div
          class="flex flex-wrap items-baseline justify-between gap-x-3 py-3 last:pb-0 lg:first:pt-0"
        >
          <dt class="text-[13px] text-muted-foreground">{total.label}</dt>
          <dd class="ml-auto text-right wrap-anywhere">
            <strong class="block text-lg font-semibold tracking-tight sm:text-xl">
              {wrapAmount(amount(total.value.netHalere))}
            </strong>
            <span class="text-[13px] text-muted-foreground">{invoices(total.value.count)}</span>
          </dd>
        </div>
      {/each}
    </dl>
  </Card.Content>
  <Card.Content>
    <ChartTable>
      <Table.Root
        aria-label="Plánovaná fakturace po měsících"
        class="mt-3 tabular-nums max-sm:text-xs"
      >
        <Table.Header>
          <Table.Row>
            <Table.Head scope="col" class="pl-0">Měsíc</Table.Head>
            <Table.Head scope="col" class="text-right">Faktury</Table.Head>
            <Table.Head scope="col" class="pr-0 text-right">Bez DPH</Table.Head>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {#each rows as row (row.month)}
            <Table.Row>
              <Table.Cell class="pl-0 font-medium">
                <time datetime={row.month}>
                  <span class="max-sm:sr-only">{row.label}</span>
                  <span aria-hidden="true" class="sm:hidden">
                    {row.number}/{row.month.slice(0, 4)}
                  </span>
                </time>
              </Table.Cell>
              <Table.Cell class="text-right">{row.count}</Table.Cell>
              <Table.Cell class="pr-0 text-right whitespace-normal">
                {wrapAmount(amount(row.netHalere))}
              </Table.Cell>
            </Table.Row>
          {/each}
        </Table.Body>
      </Table.Root>
    </ChartTable>
  </Card.Content>
</Card.Root>
