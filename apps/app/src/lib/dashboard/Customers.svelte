<script lang="ts">
  import { ChevronRight, Users } from "@lucide/svelte";
  import { sum, customers } from "./format.ts";
  import { rangeLabel } from "./report.ts";
  import { reportRange } from "@cinkbot/core/report-period";
  import type { Overview } from "@cinkbot/core/dashboard";
  import * as Card from "@cinkbot/ui/card";
  import * as Empty from "@cinkbot/ui/empty";
  import { Button } from "@cinkbot/ui/button";
  import CustomerBars from "./CustomerBars.svelte";
  import { viewHref } from "../navigation.ts";

  let { data, slug }: { data: Overview; slug: string } = $props();
  const href = $derived(viewHref(slug, "customers"));
  const selectedYear = $derived(
    data.period === "year" || data.period === "previousYear"
      ? reportRange(data.period, data.today).to.slice(0, 4)
      : undefined
  );
  const rows = $derived.by(() => {
    const listed = data.topCustomers;
    if (listed.length === data.customerCount) return listed;
    const total = sum(data.rows);
    const rest = {
      id: "",
      name: "Ostatní · " + customers(data.customerCount - listed.length),
      count: total.invoiceCount - listed.reduce((sum, c) => sum + c.count, 0),
      amountHalere: String(
        BigInt(total.invoicedHalere) - listed.reduce((sum, c) => sum + BigInt(c.amountHalere), 0n)
      ),
    };
    return [...listed, rest];
  });
</script>

<Card.Root
  size="sm"
  role="region"
  aria-labelledby="top-customers"
  class="min-w-0 gap-4 sm:[--card-spacing:--spacing(5)]!"
>
  <Card.Header class="flex flex-wrap items-baseline justify-between gap-2">
    <Card.Title>
      <h2 id="top-customers" class="text-base font-semibold">Kontakty podle obratu</h2>
    </Card.Title>
    <Card.Description class="text-[13px]">{rangeLabel(data.period, data.today)}</Card.Description>
  </Card.Header>
  {#if rows.length}
    <Card.Content>
      <CustomerBars {rows} {slug} year={selectedYear} />
    </Card.Content>
  {:else}
    <Empty.Root class="min-h-32 px-4 py-5">
      <Empty.Header>
        <Empty.Media variant="icon"><Users /></Empty.Media>
        <Empty.Title>Ve zvoleném období bez faktur</Empty.Title>
        <Empty.Description>Zkuste zvolit delší období v horním souhrnu.</Empty.Description>
      </Empty.Header>
    </Empty.Root>
  {/if}
  <Card.Footer class="mt-auto">
    <Button {href} variant="link" size="sm" class="h-auto px-0 max-md:min-h-11">
      Všechny kontakty <ChevronRight />
    </Button>
  </Card.Footer>
</Card.Root>
