<script lang="ts">
  import type { Dashboard } from "@cinkbot/core/dashboard";
  import { reportRange } from "@cinkbot/core/report-period";
  import { customerHref } from "../navigation.ts";
  import { wrapAmount } from "../invoices/format.ts";
  import { amount, documents, invoices } from "./format.ts";
  import type { PeriodSelection } from "./report.ts";

  let {
    rows,
    slug,
    today,
    period,
    outstanding = false,
  }: {
    rows: Dashboard["topCustomers"];
    slug: string;
    today: string;
    period: PeriodSelection;
    outstanding?: boolean;
  } = $props();
  const query = $derived.by(() => {
    if (outstanding) return "";
    if ("period" in period && (period.period === "year" || period.period === "previousYear"))
      return "?year=" + reportRange(period.period, today).to.slice(0, 4);
    return "?" + new URLSearchParams(period);
  });

  // Only the bar geometry uses floating point. A period can contain more credits than invoices.
  const values = $derived(rows.map((row) => Number(row.amountHalere)));
  const min = $derived(Math.min(0, ...values));
  const range = $derived(Math.max(0, ...values) - min || 1);
</script>

<ol class="@container/ranking grid gap-3 lg:gap-4">
  {#each rows as row (row.id)}
    {@const value = Number(row.amountHalere)}
    {#snippet bar()}
      <span class="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <span class="min-w-0 wrap-anywhere @max-[23rem]/ranking:contents">
          <span
            class={[
              "@max-[23rem]/ranking:basis-full",
              row.id
                ? "font-medium underline-offset-2 group-hover:underline"
                : "text-muted-foreground",
            ]}
          >
            {row.name}
          </span>
          <span class="text-[13px] whitespace-nowrap text-muted-foreground">
            <span class="mx-1 @max-[23rem]/ranking:hidden" aria-hidden="true">·</span>{outstanding
              ? invoices(row.count)
              : documents(row.count)}
          </span>
        </span>
        <span class="ml-auto text-right font-semibold tabular-nums">
          {wrapAmount(amount(row.amountHalere))}
        </span>
      </span>
      <span class="block h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <span
          class={[
            "block h-full",
            value !== 0 && "min-w-px",
            value < 0 ? "rounded-l-full" : "rounded-r-full",
            !row.id ? "bg-foreground/20" : outstanding ? "bg-chart-2" : "bg-chart-1",
          ]}
          style:margin-left={((Math.min(0, value) - min) / range) * 100 + "%"}
          style:width={(Math.abs(value) / range) * 100 + "%"}
        ></span>
      </span>
    {/snippet}
    <li class="grid min-w-0 gap-1.5">
      {#if row.id}
        <a
          class="group focus-visible:outline-ring grid min-w-0 content-center gap-1.5 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 max-md:min-h-11"
          href={customerHref(slug, row.id) + query}
        >
          {@render bar()}
        </a>
      {:else}
        {@render bar()}
      {/if}
    </li>
  {/each}
</ol>
