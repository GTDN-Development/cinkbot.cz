<script lang="ts">
  import { ArrowRight } from "@lucide/svelte";
  import { Button } from "@cinkbot/ui/button";
  import { bulkPageSize, type BulkPreview } from "@cinkbot/core/accounting";
  import { date } from "./format.ts";
  import { fieldLabels } from "./source-changes.ts";

  let {
    items,
    total,
    offset,
    pending,
    problem,
    single = false,
    review,
    selected = $bindable(),
  }: {
    items: BulkPreview["items"];
    total: number;
    offset: number;
    pending: boolean;
    problem: string;
    single?: boolean;
    review: (offset: number) => void;
    selected: string[];
  } = $props();

  const eligible = $derived(items.filter((row) => !row.excluded));
  const skipped = {
    credit: "Opravný daňový doklad",
    cancellation: "Storno faktura",
    credited: "K faktuře už existuje opravný doklad.",
    locked: "Doklad je zamčený.",
    unchanged: "Údaje už souhlasí.",
    invalid: "Po změně by doklad neprošel kontrolou údajů.",
    not_bank: "Na faktuře není zvolen bankovní převod.",
    not_paid: "Účet lze opravit jen po úplné úhradě bez přeplatku.",
  };
</script>

{#if total > bulkPageSize}
  <div class="flex flex-wrap items-center justify-between gap-2 text-sm">
    <Button
      variant="outline"
      disabled={pending || offset === 0 || !!selected.length}
      onclick={() => review(offset - bulkPageSize)}
    >
      Předchozí
    </Button>
    <span>{offset + 1}–{offset + items.length} z {total}</span>
    <Button
      variant="outline"
      disabled={pending || offset + bulkPageSize >= total || !!selected.length}
      onclick={() => review(offset + bulkPageSize)}
    >
      Další
    </Button>
    <p class="w-full text-xs text-muted-foreground">
      Opravy potvrzujte po jednotlivých stránkách. Pro přechod na jinou stránku zrušte výběr.
    </p>
  </div>
{/if}
{#if eligible.length && !single}
  <label class="flex min-h-10 cursor-pointer items-center gap-3 text-sm font-medium">
    <input
      type="checkbox"
      class="accent-primary size-4"
      disabled={pending || !!problem}
      checked={selected.length === eligible.length}
      indeterminate={!!selected.length && selected.length !== eligible.length}
      onchange={(event) =>
        (selected = event.currentTarget.checked ? eligible.map((row) => row.id) : [])}
    />
    Vybrat všechny opravitelné na stránce ({eligible.length})
  </label>
{/if}
<ul class="grid min-w-0 divide-y border-y text-sm">
  {#each items as row (row.id)}
    <li class="grid min-w-0 gap-2 py-3">
      <label
        class="flex min-w-0 items-center gap-3"
        class:cursor-pointer={!single && !row.excluded}
      >
        <input
          type="checkbox"
          class="accent-primary size-4 shrink-0"
          hidden={single}
          value={row.id}
          disabled={pending || !!problem || !!row.excluded || single}
          aria-label={"Opravit fakturu " + row.number}
          bind:group={selected}
        />
        <span>
          <strong>{row.number}</strong> · {row.customer}<span
            class="block text-xs text-muted-foreground"
          >
            {date(row.issueDate)} · Verze {row.version}
          </span>
        </span>
      </label>
      {#if row.excluded}
        <p class="text-[13px] text-muted-foreground" class:ml-7={!single}>
          Přeskočeno · {skipped[row.excluded]}
        </p>
      {:else}
        {#each row.changes as change (change.field)}
          <div class="grid min-w-0 gap-1 text-[13px] sm:grid-cols-[8rem_1fr]" class:ml-7={!single}>
            <span class="text-muted-foreground">
              {change.field === "bankAccount" ? "Účet na faktuře" : fieldLabels[change.field]}
            </span>
            <span class="flex min-w-0 flex-wrap items-center gap-2">
              <span class="text-muted-foreground line-through">
                {change.before || "Nevyplněno"}
              </span>
              <ArrowRight class="size-3.5" /><span class="sr-only">Nově</span><strong>
                {change.after || "Vymazat údaj"}
              </strong>
            </span>
          </div>
        {/each}
      {/if}
    </li>
  {:else}
    <li class="py-4 text-muted-foreground">Výběru neodpovídá žádný vystavený doklad.</li>
  {/each}
</ul>
