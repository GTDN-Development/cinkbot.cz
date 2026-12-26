<script lang="ts">
  import { creditTitle, invoiceBankAccount, type InvoiceInput } from "@cinkbot/core/invoice";
  import { appearanceColors } from "@cinkbot/core/supplier";
  import { date, money } from "../format.ts";
  import type { TemplateProps } from "../index.ts";
  import Items from "../Items.svelte";
  import PaymentCode from "../PaymentCode.svelte";

  let {
    invoice,
    totals,
    number,
    symbol,
    sample,
    preview,
    logoPng,
    stampPng,
    qr,
    placeholder,
    appearance,
  }: TemplateProps = $props();

  const supplier = $derived(invoice.supplier.fields);
  const payer = $derived(supplier.vatStatus === "payer");
  const credit = $derived(invoice.credit);
  const transfer = $derived(!credit && invoice.paymentMethod === "bank");
  const compact = $derived(appearance.template === "compact-v1");
  const amount = $derived(money(totals.grossHalere));
</script>

{#snippet party(label: string, fields: NonNullable<InvoiceInput["customer"]>["fields"] | undefined)}
  <section class="party">
    <h2>{label}</h2>
    {#if fields}
      <strong>{fields.name}</strong>
      {#if fields === supplier && supplier.subtitle}<div>{supplier.subtitle}</div>{/if}
      {#if fields.street}<div>{fields.street}</div>{/if}
      {#if fields.postalCode || fields.city}<div>{fields.postalCode} {fields.city}</div>{/if}
      <div class="identifiers">
        {#if fields.ico}<span>IČO {fields.ico}</span>{/if}
        {#if fields.dic}<span>DIČ {fields.dic}</span>{/if}
        {#if fields === supplier && !payer}
          <span>
            {supplier.vatStatus === "identified" ? "Identifikovaná osoba" : "Neplátce DPH"}
          </span>
        {/if}
      </div>
    {:else}
      Odběratel není vybraný
    {/if}
  </section>
{/snippet}

{#snippet field(label: string, value: string)}
  <div>
    <dt>{label}</dt>
    <dd><bdi>{value}</bdi></dd>
  </div>
{/snippet}

{#snippet details()}
  <div class="details">
    <dl>
      {#if credit}
        {@render field("Původní faktura", credit.originalNumber)}
      {:else}
        {#if transfer}
          {#if !compact}{@render field("Bankovní účet", invoiceBankAccount(invoice) || "—")}{/if}
          {#if symbol}{@render field("Variabilní symbol", symbol)}{/if}
        {/if}
        {@render field("Způsob úhrady", transfer ? "Převodem" : "Hotově")}
      {/if}
      {#if invoice.orderNumber}{@render field("Objednávka", invoice.orderNumber)}{/if}
    </dl>
    <dl>
      {@render field("Datum vystavení", date(invoice.issueDate))}
      {#if credit}
        {#if invoice.taxDate}{@render field(
            payer ? "Datum opravy (DUZP)" : "Datum opravy",
            date(invoice.taxDate)
          )}{/if}
      {:else}
        {@render field("Datum splatnosti", date(invoice.dueDate))}
        {#if payer}{@render field("DUZP", date(invoice.taxDate))}{/if}
      {/if}
    </dl>
  </div>
{/snippet}

<main class:compact style:--accent={appearanceColors[appearance.color]}>
  {#if !number || preview}<aside>NÁHLED</aside>{/if}
  <header>
    {#if logoPng}
      <img class="logo" src={"data:image/png;base64," + logoPng} alt={supplier.name} />
    {/if}
    <div class="title">
      <h1>
        {#if number}
          {credit ? creditTitle(invoice) : "Faktura"}
          <strong class:long={number.length > 30}>{number}</strong>
        {:else}
          {sample ? "Ukázka faktury" : "Koncept faktury"}
        {/if}
      </h1>
      {#if number && preview}
        <div>Náhled změn · neslouží k úhradě</div>
      {:else if !number}
        <div>{sample ? "Vzorové položky" : "Koncept bez čísla"} · neslouží k úhradě</div>
      {:else if payer}
        <div>{credit ? "Dobropis" : "Daňový doklad"}</div>
      {/if}
    </div>
  </header>

  {#if compact}{@render details()}{/if}
  <div class="parties">
    {@render party("Dodavatel", supplier)}
    {@render party("Odběratel", invoice.customer?.fields)}
  </div>
  {#if !compact}{@render details()}{/if}
  {#if credit}
    <p class="reason"><strong>Důvod opravy</strong> {credit.reason}</p>
  {/if}
  {#if invoice.intro}<p class="intro">{invoice.intro}</p>{/if}
  <Items {invoice} {totals} />

  <div class="settlement">
    {#if compact && transfer}
      <dl class="payment">
        {@render field("Bankovní účet", invoiceBankAccount(invoice) || "—")}
        {#if symbol}{@render field("Variabilní symbol", symbol)}{/if}
        {@render field("Datum splatnosti", date(invoice.dueDate))}
      </dl>
    {/if}
    <div class="balance">
      <PaymentCode {qr} {placeholder} {number} />
      <div class="sum">
        <div class="total" class:large={amount.length > 17}>
          <span>{credit ? "Rozdíl celkem" : "Celkem k úhradě"}</span>
          <strong>{amount}</strong>
        </div>
        {#if stampPng}
          <img class="stamp" src={"data:image/png;base64," + stampPng} alt="Razítko a podpis" />
        {/if}
      </div>
    </div>
  </div>
  {#if invoice.note}<p class="note">{invoice.note}</p>{/if}
  {#if supplier.registry || supplier.email || supplier.phone}
    <footer>
      {#if supplier.registry}<div>{supplier.registry}</div>{/if}
      {[supplier.email, supplier.phone].filter(Boolean).join(" · ")}
    </footer>
  {/if}
</main>
