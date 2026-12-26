<script lang="ts">
  import { documentLineTotals, documentVatTotals } from "./amounts.ts";
  import { money } from "./format.ts";
  import type { InvoiceDocument } from "./index.ts";

  let { invoice, totals }: Pick<InvoiceDocument, "invoice" | "totals"> = $props();
  const credit = $derived(invoice.credit);
  const payer = $derived(invoice.supplier.fields.vatStatus === "payer");
  const groups = $derived(documentVatTotals(invoice));
</script>

{#snippet price(halere: number)}
  <td class="amount" class:wide={Math.abs(halere) >= 100_000_000_000}>{money(halere)}</td>
{/snippet}

<table class:vat={payer}>
  <thead>
    <tr>
      <th>Položka</th>
      <th>Množství</th>
      <th>Cena za j.</th>
      {#if payer}<th class="rate">DPH</th>{/if}
      <th>{payer ? "Bez DPH" : "Celkem"}</th>
    </tr>
  </thead>
  <tbody>
    {#each invoice.items as item (item.id)}
      <tr>
        <td>
          {item.name || "—"}{#if item.description}<small>{item.description}</small>{/if}
        </td>
        <td>{item.quantity.replace(".", ",")} {item.unit}</td>
        {@render price(credit ? -item.priceHalere : item.priceHalere)}
        {#if payer}<td>{item.vatRate} %</td>{/if}
        {@render price(documentLineTotals(item, credit).netHalere)}
      </tr>
    {:else}
      <tr><td colspan={payer ? 5 : 4}>Zatím bez položek</td></tr>
    {/each}
  </tbody>
</table>

{#if payer && invoice.items.length}
  <table class="recap">
    <thead>
      <tr><th>Sazba DPH</th><th>Základ</th><th>DPH</th><th>Včetně DPH</th></tr>
    </thead>
    <tbody>
      {#each groups as group (group.rate)}
        <tr>
          <td>{group.rate} %</td>
          {@render price(group.netHalere)}
          {@render price(group.vatHalere)}
          {@render price(group.grossHalere)}
        </tr>
      {/each}
      {#if credit && groups.length > 1}
        <tr>
          <td>Celkem</td>
          {@render price(totals.netHalere)}
          {@render price(totals.vatHalere)}
          {@render price(totals.grossHalere)}
        </tr>
      {/if}
    </tbody>
  </table>
{/if}
