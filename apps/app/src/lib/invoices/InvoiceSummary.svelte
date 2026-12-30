<script lang="ts">
  import { onMount } from "svelte";
  import { selection, type PeriodSelection } from "../dashboard/report.ts";
  import { ArrowRight, Check, ChevronDown, CircleAlert, Clock, FileText } from "@lucide/svelte";
  import type { InvoiceActivity, InvoiceActivityInput, InvoiceList } from "@cinkbot/core/invoice";
  import { Skeleton } from "@cinkbot/ui/skeleton";
  import * as Card from "@cinkbot/ui/card";
  import { count, documents, invoices, payments } from "../dashboard/format.ts";
  import SummaryAmount from "../dashboard/SummaryAmount.svelte";
  import PeriodSelect from "../dashboard/PeriodSelect.svelte";
  import InvoiceActivityList from "./InvoiceActivityList.svelte";
  import { today } from "./format.ts";
  type Kind = "invoiced" | "received";
  let {
    filters,
    slug,
    activity,
    balances,
    unpaidHref,
    overdueHref,
    onperiod,
    overview = false,
    busy = false,
  }: {
    filters: InvoiceActivityInput;
    slug: string;
    activity?: InvoiceActivity;
    balances?: Pick<
      InvoiceList["issuedSummary"],
      "outstandingHalere" | "unpaidCount" | "overdueHalere" | "overdueCount"
    >;
    unpaidHref?: string;
    overdueHref?: string;
    onperiod: (period: PeriodSelection) => void;
    overview?: boolean;
    busy?: boolean;
  } = $props();
  let selected = $state<Kind>();
  let list = $state<InvoiceActivityList>();
  const breakdown = $props.id();
  const triggers: Partial<Record<Kind, HTMLButtonElement>> = {};

  const cards = $derived([
    [
      {
        label: "Vyfakturováno",
        icon: FileText,
        value: activity?.grossHalere,
        detail: activity && documents(activity.count),
        kind: activity?.count ? "invoiced" : undefined,
      },
      {
        label: "Přijaté úhrady",
        icon: Check,
        value: activity?.paidHalere,
        detail:
          activity &&
          payments(activity.paymentCount) +
            (activity.refundCount
              ? " · " + count(activity.refundCount, "vratka", "vratky", "vratek")
              : ""),
        kind: activity && (activity.paymentCount || activity.refundCount) ? "received" : undefined,
      },
    ],
    [
      {
        label: "Zbývá uhradit",
        icon: Clock,
        value: balances?.outstandingHalere,
        detail: balances && invoices(balances.unpaidCount),
        href: balances?.unpaidCount || overview ? unpaidHref : undefined,
      },
      {
        label: "Z toho po splatnosti",
        icon: CircleAlert,
        value: balances?.overdueHalere,
        detail: balances && invoices(balances.overdueCount),
        href: balances?.overdueCount || overview ? overdueHref : undefined,
        warning: !!balances?.overdueCount,
      },
    ],
  ] as const);
  const expanded = $derived(
    selected && cards[0].some((card) => card.kind === selected) ? selected : undefined
  );
  // Keep the breakdown across periods with data, but do not reopen it
  // after switching away from a period with no documents or payments.
  $effect(() => {
    if (activity && selected && !expanded) selected = undefined;
  });
  export function refreshRows() {
    return list?.refresh();
  }
  function close() {
    const trigger = expanded && triggers[expanded];
    selected = undefined;
    trigger?.focus({ preventScroll: true });
    trigger?.closest('[data-slot="card"]')?.scrollIntoView({ block: "nearest" });
  }
  let ready = $state(false);
  onMount(() => {
    ready = true;
  });
</script>

<section
  aria-label={overview ? "Souhrn faktur" : "Souhrn vystavených dokladů po filtrování"}
  class="min-w-0"
  aria-busy={!activity || !balances || busy}
>
  <div class="grid min-w-0 gap-3 min-[54rem]:grid-cols-2">
    {#each cards as group, i}
      <div
        class="flex min-w-0 flex-col gap-2 min-[54rem]:row-span-2 min-[54rem]:grid min-[54rem]:grid-rows-subgrid"
      >
        {#if i === 0}
          <PeriodSelect
            period={selection(filters)}
            today={activity?.today ?? today()}
            {busy}
            onchange={onperiod}
          />
        {:else}
          <div class="flex items-center text-[13px] font-medium min-[54rem]:min-h-8">
            Celkem k dnešku<span class="sr-only"> za všechny roky</span>
          </div>
        {/if}
        <dl class="grid min-w-0 flex-1 grid-cols-2 gap-2 sm:gap-3" aria-live="polite">
          {#each group as card (card.label)}
            {@const kind = "kind" in card ? card.kind : undefined}
            {@const href = "href" in card ? card.href : undefined}
            {@const red = "warning" in card && card.warning}
            <Card.Root
              size="sm"
              class={[
                "@container/total relative min-w-0 scroll-mt-[calc(var(--header-height)+1rem)] gap-1.5 px-3 wrap-anywhere max-sm:py-2.5 max-[23rem]:px-2.5 sm:px-4",
                (href || kind) &&
                  "has-focus-visible:ring-ring hover:bg-muted/50 has-focus-visible:ring-2",
                kind && expanded === kind && "ring-primary bg-muted/60",
              ]}
            >
              <dt
                class={[
                  "flex items-center gap-1.5 text-[13px] @min-[12rem]/total:text-sm",
                  red ? "text-destructive" : "text-muted-foreground",
                ]}
              >
                <card.icon
                  class={[
                    "size-4 shrink-0 @max-[12rem]/total:hidden",
                    card.icon === Check && "rounded-full bg-lime p-0.5 text-plum",
                  ]}
                  strokeWidth={card.icon === Check ? 3 : 2}
                />
                {#if href}
                  <a
                    {href}
                    data-sveltekit-reset={href.includes("#")}
                    class="after:absolute after:inset-0 hover:underline focus-visible:outline-none"
                  >
                    {card.label}
                  </a>
                  <ArrowRight class="ml-auto size-3.5 shrink-0 @max-[9rem]/total:hidden" />
                {:else if kind}
                  <button
                    type="button"
                    disabled={!ready}
                    aria-expanded={expanded === kind}
                    aria-controls={breakdown}
                    class="flex flex-1 items-center justify-between gap-1 text-left after:absolute after:inset-0 hover:underline focus-visible:outline-none"
                    bind:this={triggers[kind]}
                    onclick={() => (selected = selected === kind ? undefined : kind)}
                  >
                    {card.label}<ChevronDown
                      class={[
                        "size-3.5 shrink-0 noscript:hidden",
                        expanded === kind && "rotate-180",
                      ]}
                    />
                  </button>
                {:else}{card.label}{/if}
              </dt>
              <dd data-slot="card-title">
                {#if card.value !== undefined}<SummaryAmount halere={card.value} />{:else}<Skeleton
                    class="my-1 h-5 w-3/4 sm:h-6"
                  />{/if}
              </dd>
              <dd class="mt-auto text-xs text-muted-foreground sm:text-[13px]">
                {#if card.detail}{card.detail}{:else}<Skeleton class="my-1 h-2 w-14" />{/if}
              </dd>
            </Card.Root>
          {/each}
        </dl>
      </div>
      {#if i === 0}
        <div
          id={breakdown}
          class="min-w-0 min-[54rem]:col-span-full min-[54rem]:row-start-3"
          hidden={!expanded}
        >
          {#if expanded}
            {#key JSON.stringify([filters, expanded, activity?.today])}
              <InvoiceActivityList bind:this={list} {filters} {slug} kind={expanded} {close} />
            {/key}
          {/if}
        </div>
      {/if}
    {/each}
  </div>
</section>
