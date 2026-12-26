<script lang="ts">
  import { ChevronRight, Users } from "@lucide/svelte";
  import type { Dashboard } from "@cinkbot/core/dashboard";
  import * as Card from "@cinkbot/ui/card";
  import * as Empty from "@cinkbot/ui/empty";
  import { Button } from "@cinkbot/ui/button";
  import { customers } from "./format.ts";
  import CustomerBars from "./CustomerBars.svelte";
  import { viewHref } from "../navigation.ts";

  let { data, slug }: { data: Dashboard; slug: string } = $props();
  const href = $derived(viewHref(slug, "customers"));
  const rows = $derived.by(() => {
    const listed = data.topCustomers;
    if (listed.length === data.customerCount) return listed;
    const year = data.years.at(-1)!;
    const rest = {
      id: "",
      name: "Ostatní · " + customers(data.customerCount - listed.length),
      count: year.invoiceCount - listed.reduce((sum, c) => sum + c.count, 0),
      amountHalere: String(
        BigInt(year.invoicedHalere) - listed.reduce((sum, c) => sum + BigInt(c.amountHalere), 0n)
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
    <Card.Description class="text-[13px]">letos</Card.Description>
  </Card.Header>
  {#if rows.length}
    <Card.Content>
      <CustomerBars {rows} {slug} />
    </Card.Content>
  {:else}
    <Empty.Root class="min-h-32 px-4 py-5">
      <Empty.Header>
        <Empty.Media variant="icon"><Users /></Empty.Media>
        <Empty.Title>Letos zatím bez faktur</Empty.Title>
        <Empty.Description>
          Po vystavení první faktury tu uvidíte kontakty podle vyfakturované částky.
        </Empty.Description>
      </Empty.Header>
    </Empty.Root>
  {/if}
  <Card.Footer class="mt-auto">
    <Button {href} variant="link" size="sm" class="h-auto px-0 max-md:min-h-11">
      Všechny kontakty <ChevronRight />
    </Button>
  </Card.Footer>
</Card.Root>
