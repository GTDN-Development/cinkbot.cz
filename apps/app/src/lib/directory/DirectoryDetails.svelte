<script lang="ts">
  import type { CatalogItem, Customer } from "@cinkbot/core/directory";
  import { formatPrice } from "./price.ts";
  let { row, compact = false }: { row: Customer | CatalogItem; compact?: boolean } = $props();
</script>

{#if "ico" in row}
  <dl
    class="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-1 text-sm empty:hidden [&>dt]:text-[13px] [&>dt]:text-muted-foreground"
  >
    {#if row.ico}
      <dt>IČO</dt>
      <dd class="tabular-nums">{row.ico}</dd>
    {/if}
    {#if row.dic}
      <dt>DIČ</dt>
      <dd>{row.dic}</dd>
    {/if}
    {#if row.city || row.street || row.postalCode}
      <dt>Adresa</dt>
      <dd>
        {[row.street, [row.postalCode, row.city].filter(Boolean).join(" ")]
          .filter(Boolean)
          .join(", ")}
      </dd>
    {/if}
    {#if row.email}
      <dt>E-mail</dt>
      <dd>
        <a
          class="decoration-border inline-block py-1 underline underline-offset-4 hover:decoration-current"
          href={"mailto:" + row.email}
        >
          {row.email}
        </a>
      </dd>
    {/if}
    {#if row.phone}
      <dt>Telefon</dt>
      <dd>
        <a
          class="decoration-border inline-block py-1 underline underline-offset-4 hover:decoration-current"
          href={"tel:" + row.phone}
        >
          {row.phone}
        </a>
      </dd>
    {/if}

    {#if !compact && row.note}
      <dt>Poznámka</dt>
      <dd class="whitespace-pre-line">{row.note}</dd>
    {/if}
  </dl>
{:else}
  {#if row.description}
    <p
      class={[
        "mb-2 text-sm text-muted-foreground",
        compact ? "line-clamp-2" : "whitespace-pre-line",
      ]}
    >
      {row.description}
    </p>
  {/if}
  <dl class="grid grid-cols-2 gap-3">
    <div>
      <dt class="text-[13px] text-muted-foreground">Jednotka</dt>
      <dd>{row.unit}</dd>
    </div>
    <div>
      <dt class="text-[13px] text-muted-foreground">Cena za jednotku</dt>
      <dd class="font-semibold tabular-nums">{formatPrice(row.priceHalere)}</dd>
    </div>
  </dl>
{/if}
