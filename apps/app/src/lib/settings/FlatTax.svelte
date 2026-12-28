<script lang="ts">
  import { ExternalLink } from "@lucide/svelte";
  import { flatTaxAdvances, flatTaxInformation } from "@cinkbot/core/accounting";
  import { money } from "../invoices/format.ts";

  let {
    band,
    payer,
    month,
  }: {
    band: number | null;
    payer: boolean;
    month: string;
  } = $props();
  const advances = $derived(band && !payer ? flatTaxAdvances(month, band) : []);
  const sources = $derived([...new Set(advances.map((row) => row.source))]);
  const monthLabel = new Intl.DateTimeFormat("cs-CZ", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
</script>

<section
  aria-labelledby="advance-title"
  class="grid gap-3 rounded-xl border bg-muted/40 p-4 text-sm"
>
  <h3 id="advance-title" class="font-semibold">
    Měsíční záloha{band ? " · " + band + ". pásmo" : ""}
  </h3>
  {#if payer}
    <p>V profilu máte nastaveno plátcovství DPH. Ověřte si, zda pro vás paušální režim platí.</p>
  {:else if !band}
    <p>Vyberte své pásmo a uvidíte výši běžné zálohy. Z příjmů na fakturách pásmo neurčujeme.</p>
  {:else if advances.length}
    <div class="grid gap-3">
      {#each advances as advance (advance.month)}
        <dl class="grid gap-1">
          <div class="flex flex-wrap items-baseline justify-between gap-x-3">
            <dt class="first-letter:uppercase">
              <time datetime={advance.month}>
                {monthLabel.format(new Date(advance.month + "-01T00:00:00Z"))}
              </time>
            </dt>
            <dd class="text-xl font-semibold tracking-tight tabular-nums">
              {money(advance.amountCzk * 100)}
            </dd>
          </div>
          {#if advance.withEetOffCzk}
            <div
              class="flex flex-wrap items-baseline justify-between gap-x-3 text-muted-foreground"
            >
              <dt>Celkem s EET OFF</dt>
              <dd class="font-medium tabular-nums">{money(advance.withEetOffCzk * 100)}</dd>
            </div>
          {/if}
        </dl>
      {/each}
    </div>
    <p class="text-muted-foreground">
      Jde o běžnou zálohu pro zvolené pásmo. Případné přeplatky a nedoplatky nejsou započtené.
    </p>
  {:else}
    <p>Pro tento měsíc zatím nemáme ověřenou částku. Zkontrolujte ji u Finanční správy.</p>
  {/if}
  {#each sources.length ? sources : [flatTaxInformation] as href, index (href)}
    <a
      class="inline-flex w-fit items-center gap-1.5 font-medium underline underline-offset-4 max-md:-my-2 max-md:min-h-11"
      {href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {advances.length
        ? "Zálohy podle Finanční správy"
        : "Paušální režim u Finanční správy"}{sources.length > 1 ? " (" + (index + 1) + ")" : ""}
      <ExternalLink class="size-3.5" /><span class="sr-only">v nové kartě</span>
    </a>
  {/each}
</section>
