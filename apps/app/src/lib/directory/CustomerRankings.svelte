<script lang="ts">
  import { CircleCheck } from "@lucide/svelte";
  import * as Card from "@cinkbot/ui/card";
  import type { CustomerRankings } from "@cinkbot/core/dashboard";
  import type { PeriodSelection } from "../dashboard/report.ts";
  import { reportRange } from "@cinkbot/core/report-period";
  import PeriodSelect from "../dashboard/PeriodSelect.svelte";
  import { today } from "../invoices/format.ts";
  import { Skeleton } from "@cinkbot/ui/skeleton";
  import CustomerBars from "../dashboard/CustomerBars.svelte";

  let {
    data,
    slug,
    period: selected,
    onchange,
  }: {
    data?: CustomerRankings & { today: string };
    slug: string;
    period: PeriodSelection;
    onchange: (period: PeriodSelection) => void;
  } = $props();
  const day = $derived(data?.today ?? today());
  const year = $derived(
    "period" in selected && (selected.period === "year" || selected.period === "previousYear")
      ? reportRange(selected.period, day).to.slice(0, 4)
      : undefined
  );
</script>

<div class="mt-2 grid min-w-0 gap-4 md:grid-cols-2">
  {#each ["invoiced", "outstanding"] as kind}
    {@const outstanding = kind === "outstanding"}
    {@const rows = outstanding ? data?.outstanding : data?.invoiced}
    <Card.Root
      size="sm"
      role="region"
      aria-labelledby={"customers-" + kind}
      class="min-w-0 gap-4 sm:[--card-spacing:--spacing(5)]!"
    >
      <Card.Header class="gap-2">
        <Card.Title class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <h2 id={"customers-" + kind} class="text-base font-semibold">
            {outstanding ? "Nejvyšší pohledávky" : "Nejvyšší fakturace"}
          </h2>
          {#if !outstanding}
            <span class="text-[13px] font-normal text-muted-foreground">po odečtení dobropisů</span>
          {/if}
        </Card.Title>
        {#if outstanding}
          <Card.Description class="flex items-center text-[13px] md:min-h-8">
            Neuhrazené částky za všechny roky
          </Card.Description>
        {:else}
          <PeriodSelect
            period={selected}
            today={day}
            {onchange}
            label="Období fakturace kontaktů"
          />
        {/if}
      </Card.Header>
      <Card.Content aria-busy={!rows} aria-live="polite">
        {#if !rows}<Skeleton class="h-16 w-full" />{:else if rows.length}
          <CustomerBars {rows} {slug} {outstanding} year={outstanding ? undefined : year} />
        {:else if outstanding}
          <p class="flex items-center gap-2 text-muted-foreground">
            <CircleCheck class="size-4 shrink-0" />
            U těchto kontaktů je vše uhrazeno.
          </p>
        {:else}
          <p class="text-muted-foreground">
            Ve zvoleném období nemá žádný z těchto kontaktů kladnou fakturaci.
          </p>
        {/if}
      </Card.Content>
    </Card.Root>
  {/each}
</div>
