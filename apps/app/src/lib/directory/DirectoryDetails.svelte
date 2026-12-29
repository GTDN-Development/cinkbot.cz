<script lang="ts">
  import type { CatalogItem, Customer } from "@cinkbot/core/directory";
  import { Mail, Phone } from "@lucide/svelte";
  import { formatPrice } from "./price.ts";
  let { row, compact = false }: { row: Customer | CatalogItem; compact?: boolean } = $props();
</script>

{#if "ico" in row}
  <dl
    class="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1 text-sm empty:hidden [&>dt]:text-[13px] [&>dt]:text-muted-foreground"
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
      <dt class={compact ? "sr-only" : undefined}>E-mail</dt>
      <dd class={compact ? "col-span-full" : undefined}>
        <a
          class="flex min-h-9 w-fit max-w-full items-center gap-2 wrap-anywhere underline-offset-4 hover:underline"
          href={"mailto:" + row.email}
        >
          {#if compact}<Mail class="size-4 shrink-0 text-muted-foreground" />{/if}
          {row.email}
        </a>
      </dd>
    {/if}
    {#if row.phone}
      <dt class={compact ? "sr-only" : undefined}>Telefon</dt>
      <dd class={compact ? "col-span-full" : undefined}>
        <a
          class="flex min-h-9 w-fit max-w-full items-center gap-2 wrap-anywhere underline-offset-4 hover:underline"
          href={"tel:" + row.phone}
        >
          {#if compact}<Phone class="size-4 shrink-0 text-muted-foreground" />{/if}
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
  {#if compact}
    <dl class="flex flex-wrap items-baseline gap-x-1.5">
      <dt class="sr-only">Cena za jednotku</dt>
      <dd class="font-semibold tabular-nums">{formatPrice(row.priceHalere)}</dd>
      <dt class="sr-only">Jednotka</dt>
      <dd class="text-muted-foreground"><span aria-hidden="true">/ </span>{row.unit}</dd>
    </dl>
  {:else}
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
{/if}
