<script lang="ts">
  import { CircleCheck } from "@lucide/svelte";
  import * as Card from "@cinkbot/ui/card";
  import type { CustomerRankings } from "@cinkbot/core/dashboard";
  import type { ReportPeriod } from "@cinkbot/core/report-period";
  import { reportRange } from "@cinkbot/core/report-period";
  import PeriodSelect from "../dashboard/PeriodSelect.svelte";
  import { today } from "../invoices/format.ts";
  import { Skeleton } from "@cinkbot/ui/skeleton";
  import CustomerBars from "../dashboard/CustomerBars.svelte";

  let {
    data,
    slug,
    period,
    onchange,
  }: {
    data?: CustomerRankings & { today: string };
    slug: string;
    period: ReportPeriod;
    onchange: (period: ReportPeriod) => void;
  } = $props();
  const day = $derived(data?.today ?? today());
  const year = $derived(
    period === "year" || period === "previousYear"
      ? reportRange(period, day).to.slice(0, 4)
      : undefined
  );
</script>

<div class="mt-6 grid min-w-0 gap-4 md:grid-cols-2">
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
        {#if outstanding}
          <p class="flex items-center text-[13px] text-muted-foreground md:h-8">
            K dnešku · všechny roky
          </p>
        {:else}
          <PeriodSelect {period} today={day} {onchange} label="Období fakturace kontaktů" />
        {/if}
        <Card.Title>
          <h2 id={"customers-" + kind} class="text-base font-semibold">
            {outstanding ? "Nejvyšší pohledávky" : "Nejvyšší fakturace"}
          </h2>
        </Card.Title>
        <Card.Description class="text-[13px]">
          {outstanding ? "Včetně faktur po splatnosti" : "Po odečtení dobropisů"}
        </Card.Description>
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
