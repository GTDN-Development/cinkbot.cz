<script lang="ts">
  import { X, ChevronLeft, ChevronRight } from "@lucide/svelte";
  import { Button } from "@cinkbot/ui/button";
  import { getInvoiceActivityRows } from "../invoices.remote.ts";
  import { invoiceHref } from "../navigation.ts";
  import { refreshOnReuse } from "../refresh.svelte.ts";
  import { amount } from "../dashboard/format.ts";
  import { date } from "./format.ts";
  import { invoiceActivityPageSize, type InvoiceActivityInput } from "@cinkbot/core/invoice";

  let {
    filters,
    kind,
    slug,
    close,
  }: {
    filters: InvoiceActivityInput;
    kind: "invoiced" | "received";
    slug: string;
    close: () => void;
  } = $props();
  const receipts = $derived(kind === "received");
  let offset = $state(0);
  const query = $derived(getInvoiceActivityRows({ ...filters, kind, offset }));
  const rows = $derived(query.error ? undefined : query.current);
  let section: HTMLElement;
  function changePage(step: number) {
    offset += step * invoiceActivityPageSize;
    section.focus({ preventScroll: true });
    section.scrollIntoView({ block: "start" });
  }
  refreshOnReuse(() => query, false);
  export function refresh() {
    return query.refresh().catch(() => undefined);
  }
</script>

<section
  bind:this={section}
  tabindex="-1"
  class="min-w-0 scroll-mt-[calc(var(--header-height)+1rem)] rounded-xl border px-3 py-2 outline-none sm:px-4"
  aria-labelledby="breakdown-label"
  aria-busy={query.loading}
>
  <div
    class="sticky top-(--header-height) z-10 flex items-center justify-between gap-2 bg-background"
  >
    <h2 id="breakdown-label" class="text-sm font-semibold">
      {receipts ? "Přijaté úhrady podle data platby" : "Doklady podle data vystavení"}
    </h2>
    <Button size="sm" variant="ghost" class="max-md:h-11" onclick={close}><X />Zavřít</Button>
  </div>
  {#if query.error}
    <p role="alert">
      Rozpis se nepodařilo načíst. <Button variant="link" onclick={refresh}>Zkusit znovu</Button>
    </p>
  {:else if rows}
    <ul class="divide-y text-sm">
      {#each rows.items as row}
        <li>
          <a
            class="grid min-h-11 scroll-mt-[calc(var(--header-height)+4rem)] grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-0.5 py-2 hover:underline sm:grid-cols-[7rem_minmax(0,1fr)_auto]"
            href={invoiceHref(slug, row.id)}
          >
            <time class="text-[13px] text-muted-foreground tabular-nums" datetime={row.date}>
              {date(row.date)}
            </time>
            <span class="min-w-0 wrap-anywhere max-sm:col-span-full max-sm:row-start-2">
              <strong class="font-semibold">{row.number}</strong> · {row.customerName}
              {#if receipts && row.date !== row.issueDate}
                <span class="text-[13px] text-muted-foreground">
                  · vystaveno {date(row.issueDate)}
                </span>
              {/if}
            </span>
            <span class="text-right font-semibold wrap-anywhere tabular-nums">
              {#if receipts && row.amountHalere.startsWith("-")}Vratka
              {/if}{amount(row.amountHalere)}
            </span>
          </a>
        </li>
      {:else}
        <li class="py-2 text-muted-foreground">Na této stránce už nejsou žádné položky.</li>
      {/each}
    </ul>
  {:else}
    <p role="status" class="py-2 text-muted-foreground">Načítám rozpis…</p>
  {/if}
  {#if offset || rows?.hasMore}
    <nav aria-label="Stránky rozpisu" class="flex items-center justify-end gap-2 py-1">
      <span class="mr-auto text-[13px] text-muted-foreground" aria-live="polite">
        Strana {offset / invoiceActivityPageSize + 1}
      </span>
      <Button
        variant="outline"
        size="icon"
        class="max-md:size-11"
        aria-label="Předchozí strana rozpisu"
        disabled={!offset || query.loading}
        onclick={() => changePage(-1)}
      >
        <ChevronLeft />
      </Button>
      <Button
        variant="outline"
        size="icon"
        class="max-md:size-11"
        aria-label="Další strana rozpisu"
        disabled={!rows?.hasMore || query.loading}
        onclick={() => changePage(1)}
      >
        <ChevronRight />
      </Button>
    </nav>
  {/if}
</section>
