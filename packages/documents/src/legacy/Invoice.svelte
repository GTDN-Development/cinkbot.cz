<script lang="ts">
  import {
    invoiceBankAccount,
    totalsByVatRate,
    calculateLineTotals,
    type InvoiceInput,
    type DraftTotals,
  } from "@cinkbot/core/invoice";
  import { date, legacyMoney as money } from "../format.ts";
  let {
    invoice,
    totals,
    number,
    preview,
    symbol,
  }: {
    invoice: InvoiceInput;
    totals: DraftTotals;
    number: string | null;
    preview?: boolean;
    symbol: string | null;
  } = $props();
  const supplier = $derived(invoice.supplier.fields);
  const payer = $derived(supplier.vatStatus === "payer");
</script>

{#snippet party(label: string, fields: NonNullable<InvoiceInput["customer"]>["fields"] | undefined)}
  <section>
    <h2>{label}</h2>
    {#if fields}
      <strong>{fields.name}</strong>
      {#if fields === supplier && supplier.subtitle}<p>{supplier.subtitle}</p>{/if}
      <p>{fields.street}<br />{fields.postalCode} {fields.city}</p>
      {#if fields.ico}<div>IČO {fields.ico}</div>{/if}
      {#if fields.dic}<div>DIČ {fields.dic}</div>{/if}
      {#if fields === supplier && !payer}<div>
          {supplier.vatStatus === "identified" ? "Identifikovaná osoba" : "Neplátce DPH"}
        </div>{/if}
    {:else}
      Odběratel není vybraný
    {/if}
  </section>
{/snippet}

{#if !number || preview}<aside>NÁHLED</aside>{/if}
<header>
  <div>
    {#if preview}Náhled změn · neslouží k úhradě{:else if !number}Koncept bez čísla · neslouží k
      úhradě{/if}
  </div>
  <h1>
    {#if number}Faktura <span>{number}</span>{:else}Koncept faktury{/if}
  </h1>
</header>
<div class="columns">
  {@render party("Dodavatel", supplier)}
  {@render party("Odběratel", invoice.customer?.fields)}
</div>
<div class="columns data">
  <section>
    <div><span>Způsob úhrady</span>{invoice.paymentMethod === "bank" ? "Převodem" : "Hotově"}</div>
    {#if invoice.paymentMethod === "bank"}
      <div><span>Číslo účtu</span>{invoiceBankAccount(invoice) || "—"}</div>
      {#if symbol}<div><span>Variabilní symbol</span>{symbol}</div>{/if}
    {/if}
    {#if invoice.orderNumber}<div><span>Objednávka</span>{invoice.orderNumber}</div>{/if}
  </section>
  <section>
    <div><span>Datum vystavení</span>{date(invoice.issueDate)}</div>
    <div><span>Datum splatnosti</span><strong>{date(invoice.dueDate)}</strong></div>
    {#if payer}<div><span>DUZP</span>{date(invoice.taxDate)}</div>{/if}
  </section>
</div>
{#if invoice.intro}<p class="intro">{invoice.intro}</p>{/if}
<table>
  <thead>
    <tr>
      <th>Položka</th><th>Množství</th><th>Cena za j.</th>
      {#if payer}<th>DPH</th>{/if}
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
        <td>{money(item.priceHalere)}</td>
        {#if payer}<td>{item.vatRate} %</td>{/if}
        <td>{money(calculateLineTotals(item).netHalere)}</td>
      </tr>
    {/each}
  </tbody>
</table>
<div class="summary">
  {#if payer}
    {#each totalsByVatRate(invoice.items) as group}
      <div>Základ {group.rate} %<span>{money(group.netHalere)}</span></div>
      <div>DPH {group.rate} %<span>{money(group.vatHalere)}</span></div>
    {/each}
  {/if}
  <div class="total">Celkem k úhradě<strong>{money(totals.grossHalere)}</strong></div>
</div>
{#if invoice.note}<p class="note">{invoice.note}</p>{/if}
<footer>
  <section>
    {supplier.registry}<br />{[supplier.email, supplier.phone].filter(Boolean).join(" · ")}
  </section>
  <div>Vystaveno v aplikaci Cinkbot.cz</div>
</footer>
