<script lang="ts">
  import { ArrowRight, Check, CircleAlert, Clock, FileText } from "@lucide/svelte";
  import type { InvoiceList } from "@cinkbot/core/invoice";
  import { Skeleton } from "@cinkbot/ui/skeleton";
  import * as Card from "@cinkbot/ui/card";
  import { amount, count, documents, invoices, payments } from "../dashboard/format.ts";

  let {
    summary,
    unpaidHref,
    overdueHref,
  }: {
    summary?: InvoiceList["issuedSummary"];
    unpaidHref?: string;
    overdueHref?: string;
  } = $props();

  const cards = $derived(
    summary
      ? [
          {
            label: "Fakturováno",
            value: summary.grossHalere,
            detail: documents(summary.count),
            icon: FileText,
          },
          {
            label: "Uhrazeno",
            value: summary.paidHalere,
            detail:
              payments(summary.paymentCount) +
              (summary.refundCount
                ? " · " + count(summary.refundCount, "vratka", "vratky", "vratek")
                : ""),
            icon: Check,
          },
          {
            label: "Zbývá uhradit",
            value: summary.outstandingHalere,
            detail: invoices(summary.unpaidCount),
            icon: Clock,
            href: summary.unpaidCount ? unpaidHref : undefined,
          },
          {
            label: "Po splatnosti",
            value: summary.overdueHalere,
            detail: invoices(summary.overdueCount),
            icon: CircleAlert,
            href: summary.overdueCount ? overdueHref : undefined,
            warning: summary.overdueCount > 0,
          },
        ]
      : []
  );
</script>

<dl
  aria-busy={!summary}
  aria-label="Souhrn vystavených dokladů po filtrování"
  class="mb-4 grid min-w-0 grid-cols-2 gap-2 sm:mb-5 sm:gap-3 min-[54rem]:grid-cols-4"
>
  {#each cards as card (card.label)}
    <Card.Root
      size="sm"
      class={[
        "relative min-w-0 gap-1 px-3 wrap-anywhere max-sm:py-2.5 max-[23rem]:px-2.5 sm:px-4",
        card.href && "group focus-within:ring-ring focus-within:ring-2 hover:bg-muted/40",
      ]}
    >
      <dt
        class={[
          "flex items-center gap-1.5 text-[13px] sm:text-sm",
          card.warning ? "text-destructive" : "text-muted-foreground",
        ]}
      >
        <card.icon
          class={[
            "size-4 shrink-0 max-[24rem]:hidden",
            card.icon === Check && "rounded-full bg-lime p-0.5 text-plum",
          ]}
          strokeWidth={card.icon === Check ? 3 : 2}
        />
        {#if card.href}
          <a
            href={card.href}
            data-sveltekit-reset={false}
            class="after:absolute after:inset-0 hover:underline focus-visible:outline-none"
          >
            {card.label}
          </a>
          <ArrowRight
            class="ml-auto size-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none max-[26rem]:hidden"
            aria-hidden="true"
          />
        {:else}
          {card.label}
        {/if}
      </dt>
      <dd
        class={[
          "font-bold tracking-tight tabular-nums",
          card.value.length > 10
            ? "text-base sm:text-xl"
            : "text-lg max-[23rem]:text-base sm:text-2xl",
        ]}
      >
        {amount(card.value)}
      </dd>
      <dd class="mt-auto text-xs text-muted-foreground sm:text-[13px]">{card.detail}</dd>
    </Card.Root>
  {:else}
    {#each ["Fakturováno", "Uhrazeno", "Zbývá uhradit", "Po splatnosti"] as label}
      <Card.Root size="sm" class="min-w-0 gap-1 px-3 max-sm:py-3 sm:px-4">
        <dt class="text-[13px] text-muted-foreground sm:text-sm">{label}</dt>
        <dd><Skeleton class="my-1 h-5 w-3/4 sm:h-6" /></dd>
        <dd><Skeleton class="my-1 h-2 w-14 sm:h-3" /></dd>
      </Card.Root>
    {/each}
  {/each}
</dl>
