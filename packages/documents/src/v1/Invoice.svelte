<script lang="ts">
  import { creditTitle, invoiceBankAccount, type InvoiceInput } from "@cinkbot/core/invoice";
  import { invoiceAccent } from "@cinkbot/core/supplier";
  import Items from "../Items.svelte";
  import PaymentCode from "../PaymentCode.svelte";
  import { date, money } from "../format.ts";
  import type { TemplateProps } from "../index.ts";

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
  const bold = $derived(appearance.template === "bold-v1");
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
    {:else}
      Odběratel není vybraný
    {/if}
  </section>
{/snippet}

{#snippet identifiers(fields: NonNullable<InvoiceInput["customer"]>["fields"] | undefined)}
  <section>
    {#if fields?.ico}<div class="pair"><span>IČO</span>{fields.ico}</div>{/if}
    {#if fields?.dic}<div class="pair"><span>DIČ</span>{fields.dic}</div>{/if}
    {#if fields === supplier && !payer}
      <div>{supplier.vatStatus === "identified" ? "Identifikovaná osoba" : "Neplátce DPH"}</div>
    {/if}
  </section>
{/snippet}

{#snippet total()}
  <div class="total" class:large={amount.length > 17}>
    <span>{credit ? "Rozdíl celkem" : "Celkem k úhradě"}</span><strong>{amount}</strong>
  </div>
{/snippet}

<main class:bold style:--accent={invoiceAccent(appearance.template, appearance.color)}>
  {#if !number || preview}<aside>NÁHLED</aside>{/if}
  <header class:branded={!!logoPng}>
    {#if logoPng}
      <img class="logo" src={"data:image/png;base64," + logoPng} alt={supplier.name} />
    {/if}
    <div class="title">
      <h1>
        {#if number}
          {credit ? creditTitle(invoice) : "Faktura"} <span>{number}</span>
        {:else}
          {sample ? "Ukázka faktury" : "Koncept faktury"}
        {/if}
      </h1>
      {#if number && preview}
        <div class="warning">Náhled změn · neslouží k úhradě</div>
      {:else if !number}
        <div class="warning">
          {sample ? "Vzorové položky" : "Koncept bez čísla"} · neslouží k úhradě
        </div>
      {:else if payer}
        <div class="tax">{credit ? "Dobropis" : "Daňový doklad"}</div>
      {/if}
      {#if bold}
        {@render total()}
        {#if !credit}
          <div class="deadline">Splatnost <strong>{date(invoice.dueDate)}</strong></div>
        {/if}
      {/if}
    </div>
    {#if bold}<PaymentCode {qr} {placeholder} {number} />{/if}
  </header>

  <div class="parties">
    {@render party("Dodavatel", supplier)}
    {@render party("Odběratel", invoice.customer?.fields)}
    {@render identifiers(supplier)}
    {@render identifiers(invoice.customer?.fields)}
  </div>
  <div class="details">
    <section>
      {#if credit}
        <div class="pair">
          <span>Původní faktura</span><strong>{credit.originalNumber}</strong>
        </div>
      {:else}
        {#if invoice.paymentMethod === "bank"}
          <div class="pair">
            <span>Bankovní účet</span><strong>{invoiceBankAccount(invoice) || "—"}</strong>
          </div>
          {#if symbol}<div class="pair">
              <span>Variabilní symbol</span><strong>{symbol}</strong>
            </div>{/if}
        {/if}
        <div class="pair">
          <span>Způsob úhrady</span>{invoice.paymentMethod === "bank" ? "Převodem" : "Hotově"}
        </div>
      {/if}
      {#if invoice.orderNumber}<div class="pair">
          <span>Objednávka</span><bdi>{invoice.orderNumber}</bdi>
        </div>{/if}
    </section>
    <section>
      <div class="pair"><span>Datum vystavení</span>{date(invoice.issueDate)}</div>
      {#if credit}
        {#if invoice.taxDate}
          <div class="pair">
            <span>{payer ? "Datum opravy (DUZP)" : "Datum opravy"}</span>{date(invoice.taxDate)}
          </div>
        {/if}
      {:else}
        <div class="pair">
          <span>Datum splatnosti</span><strong>{date(invoice.dueDate)}</strong>
        </div>
        {#if payer}<div class="pair"><span>DUZP</span>{date(invoice.taxDate)}</div>{/if}
      {/if}
    </section>
    {#if credit}
      <div class="reason"><strong>Důvod opravy</strong> {credit.reason}</div>
    {/if}
  </div>

  {#if invoice.intro}<p class="intro">{invoice.intro}</p>{/if}
  <Items {invoice} {totals} />
  <div class="settlement">
    <div>
      {#if !bold}<PaymentCode {qr} {placeholder} {number} />{/if}
    </div>
    {#if stampPng}
      <div>
        {@render total()}
        <img class="stamp" src={"data:image/png;base64," + stampPng} alt="Razítko a podpis" />
      </div>
    {:else}
      {@render total()}
    {/if}
  </div>
  {#if invoice.note}<p class="note">{invoice.note}</p>{/if}
  {#if supplier.registry || supplier.email || supplier.phone}
    <div class="registration">
      {#if supplier.registry}<div>{supplier.registry}</div>{/if}
      {[supplier.email, supplier.phone].filter(Boolean).join(" · ")}
    </div>
  {/if}
</main>
