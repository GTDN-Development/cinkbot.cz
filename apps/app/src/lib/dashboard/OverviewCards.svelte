<script lang="ts">
  import { ArrowRight, Check, CircleAlert, FileText } from "@lucide/svelte";
  import type { Dashboard } from "@cinkbot/core/dashboard";
  import * as Card from "@cinkbot/ui/card";
  import { amount, count, documents, invoices, payments } from "./format.ts";

  let { data, href }: { data: Dashboard; href: string } = $props();
  const names = [
    "v lednu",
    "v únoru",
    "v březnu",
    "v dubnu",
    "v květnu",
    "v červnu",
    "v červenci",
    "v srpnu",
    "v září",
    "v říjnu",
    "v listopadu",
    "v prosinci",
  ];
  const index = $derived(Number(data.today.slice(5, 7)) - 1);
  const month = $derived(data.months[index]);
  const days = $derived(
    data.overdue.oldestDueDate
      ? (Date.parse(data.today) - Date.parse(data.overdue.oldestDueDate)) / 86400000
      : 0
  );
  const cards = $derived([
    {
      label: "Čeká na úhradu",
      value: data.outstanding.amountHalere,
      detail: invoices(data.outstanding.count),
      status: "unpaid",
    },
    {
      label: "Po splatnosti",
      value: data.overdue.amountHalere,
      detail:
        invoices(data.overdue.count) +
        (days ? " · nejstarší " + count(days, "den", "dny", "dní") : ""),
      status: "overdue",
      icon: CircleAlert,
    },
    {
      label: "Uhrazeno",
      value: month.receivedHalere,
      detail: payments(month.paymentCount),
      icon: Check,
    },
    {
      label: "Vyfakturováno",
      value: month.invoicedHalere,
      detail: documents(month.invoiceCount),
      icon: FileText,
    },
  ]);
</script>

<section aria-label="Souhrn faktur" class="grid min-w-0 grid-cols-2 gap-2 sm:gap-4 lg:grid-cols-4">
  {#each cards as card}
    <Card.Root
      class="relative min-w-0 gap-1 wrap-anywhere max-sm:[--card-spacing:--spacing(3)] sm:gap-1.5 sm:[--card-spacing:--spacing(5)]"
    >
      <Card.Header class="gap-1 sm:gap-1.5">
        <Card.Description
          class={[
            "flex items-start gap-1.5 text-[13px] leading-5 sm:text-sm",
            card.status === "overdue" && days > 0 && "text-destructive",
          ]}
        >
          {#if card.icon}
            <card.icon
              class={[
                "mt-0.5 size-4 shrink-0",
                card.icon === FileText && "max-sm:hidden",
                card.icon === Check && "rounded-full bg-lime p-0.5 text-plum",
              ]}
              strokeWidth={card.icon === Check ? 3 : 2}
            />
          {/if}
          {#if card.status}
            <a
              class="focus-visible:outline-ring after:absolute after:inset-0 after:rounded-xl hover:underline focus-visible:after:outline-2 focus-visible:after:outline-offset-2"
              href={href + "?status=" + card.status}
            >
              {card.label}
            </a>
            <ArrowRight
              class="mt-0.5 ml-auto size-3.5 shrink-0 text-muted-foreground max-[23rem]:hidden"
              aria-hidden="true"
            />
          {:else}
            <span>{card.label} <span class="max-sm:block">{names[index]}</span></span>
          {/if}
        </Card.Description>
        <Card.Title
          class={[
            "text-lg font-bold tracking-tight tabular-nums max-[23rem]:text-base sm:text-[1.75rem] sm:leading-tight",
            card.value.length > 10 && "text-base! sm:text-xl!",
          ]}
        >
          {amount(card.value)}
        </Card.Title>
      </Card.Header>
      <Card.Content class="mt-auto text-xs text-muted-foreground sm:text-[13px]">
        {card.detail}
      </Card.Content>
    </Card.Root>
  {/each}
</section>
