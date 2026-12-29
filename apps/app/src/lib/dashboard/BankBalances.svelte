<script lang="ts">
  import { ChevronRight, CircleAlert, Clock3, Landmark } from "@lucide/svelte";
  import { Badge } from "@cinkbot/ui/badge";
  import { Button } from "@cinkbot/ui/button";
  import * as Card from "@cinkbot/ui/card";
  import { accountLabel } from "../account-label.ts";
  import type { getBankOverview } from "../bank.remote.ts";
  import { date, money } from "../invoices/format.ts";
  import { viewHref } from "../navigation.ts";

  let {
    balances,
    bankAccountLabels,
    pending,
    today,
    slug,
  }: {
    balances: Awaited<ReturnType<typeof getBankOverview>>["balances"];
    bankAccountLabels?: Record<string, string>;
    pending: number;
    today: string;
    slug: string;
  } = $props();

  const hasBalances = $derived(balances.length > 0);
  const names = {
    available: "Disponibilní zůstatek",
    booked: "Účetní zůstatek",
    current: "Zůstatek z avíza",
  };
</script>

{#snippet historyLink()}
  <Button
    href={viewHref(slug, "matching")}
    variant="link"
    size="sm"
    class="h-auto px-0 max-md:min-h-11 max-sm:text-[13px]"
  >
    Historie plateb <ChevronRight />
  </Button>
{/snippet}

<Card.Root
  size="sm"
  role="region"
  aria-labelledby={hasBalances ? "bank-balances" : "bank-pending"}
  class="min-w-0 gap-2 max-sm:[--card-spacing:--spacing(3)]! sm:[--card-spacing:--spacing(5)]!"
>
  {#if hasBalances}
    <Card.Header class="flex flex-wrap items-center justify-between gap-x-2">
      <Card.Title>
        <h2 id="bank-balances" class="flex items-center gap-2 font-semibold sm:text-base">
          <Landmark class="text-primary size-4 shrink-0 max-sm:hidden" /> Zůstatky na účtech
        </h2>
      </Card.Title>
      {@render historyLink()}
    </Card.Header>
  {/if}
  <Card.Content>
    {#if pending > 0}
      <div
        class={[
          "flex flex-wrap items-center justify-between gap-x-4 gap-y-2",
          hasBalances && "bg-accent text-accent-foreground rounded-lg px-3 py-2",
        ]}
      >
        <h2 id="bank-pending" class="flex flex-wrap items-center gap-2 font-semibold">
          <CircleAlert class="size-4 shrink-0" />
          Nespárované platby
          <Badge class="tabular-nums">{pending}</Badge>
        </h2>
        <div class="flex flex-wrap items-center justify-between gap-x-4 max-sm:w-full">
          {#if !hasBalances}
            {@render historyLink()}
          {/if}
          <Button
            href={viewHref(slug, "notifications") + "?filter=payment"}
            aria-describedby="bank-pending"
            size="sm"
            class={["max-md:h-11", hasBalances && "max-sm:w-full"]}
          >
            Vyřešit
          </Button>
        </div>
      </div>
    {/if}
    {#if hasBalances}
      <ul class="divide-y border-t">
        {#each balances as balance (balance.account)}
          {@const day = balance.asOf.slice(0, 10)}
          <li
            class="grid min-w-0 items-center gap-x-4 gap-y-1.5 py-3 wrap-anywhere last:pb-0 sm:grid-cols-2"
          >
            <div
              class="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 sm:flex-col"
            >
              <span class="font-medium tabular-nums">
                {accountLabel(balance.account, bankAccountLabels)}
              </span>
              <span class="text-[13px] text-muted-foreground">{names[balance.kind]}</span>
            </div>
            <div
              class="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1 sm:flex-col sm:items-end sm:text-right"
            >
              {#if balance.conflict || balance.amountHalere === null}
                <span class="flex items-start gap-1.5 font-medium sm:justify-end">
                  <CircleAlert class="text-destructive mt-0.5 size-4 shrink-0" />
                  Banka uvedla pro stejný čas různé zůstatky. Ověřte stav v bankovnictví.
                </span>
              {:else}
                <span class="text-lg font-semibold tracking-tight tabular-nums">
                  {money(balance.amountHalere)}
                </span>
              {/if}
              <div
                class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground sm:justify-end"
              >
                {#if day < today}
                  <Badge variant="secondary"><Clock3 data-icon="inline-start" />Starší údaj</Badge>
                {/if}
                <time datetime={balance.asOf}>
                  Stav k {date(day)} v {balance.asOf.slice(11, 16)}
                </time>
              </div>
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  </Card.Content>
</Card.Root>
