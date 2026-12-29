<script lang="ts">
  import ChangedValue from "./ChangedValue.svelte";
  import { ChevronDown } from "@lucide/svelte";
  import { Button } from "@cinkbot/ui/button";
  import { bulkPageSize, type BulkPreview } from "@cinkbot/core/accounting";
  import { date } from "./format.ts";
  import { fieldLabels } from "./source-changes.ts";

  let {
    items,
    bankAccountLabels,
    total,
    offset,
    pending,
    problem,
    single = false,
    review,
    selected = $bindable(),
  }: {
    items: BulkPreview["items"];
    bankAccountLabels?: Record<string, string>;
    total: number;
    offset: number;
    pending: boolean;
    problem: string;
    single?: boolean;
    review: (offset: number) => void;
    selected: string[];
  } = $props();

  const eligible = $derived(items.filter((row) => !row.excluded));
  const omitted = $derived(items.filter((row) => row.excluded));
  // Common values are shown once for the whole selection. Keep exceptions
  // next to the invoice, including different previous values of the same field.
  const shared = $derived(
    eligible.length < 2
      ? []
      : eligible[0].changes.filter(({ field, before, after }) =>
          eligible.every((row) =>
            row.changes.some(
              (change) =>
                change.field === field && change.before === before && change.after === after
            )
          )
        )
  );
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
      {selected.length
        ? "Pro změnu stránky zrušte výběr."
        : "Opravy potvrzujte po jednotlivých stránkách."}
    </p>
  </div>
{/if}

{#snippet differences(changes: BulkPreview["items"][number]["changes"])}
  <dl class="grid min-w-0 gap-2 text-[13px]">
    {#each changes as change (change.field)}
      <div class="grid min-w-0 gap-x-3 gap-y-0.5 sm:grid-cols-[8rem_1fr]">
        <dt class="text-muted-foreground">
          {change.field === "bankAccount" ? "Účet na faktuře" : fieldLabels[change.field]}
        </dt>
        <dd class="min-w-0"><ChangedValue {change} {bankAccountLabels} /></dd>
      </div>
    {/each}
  </dl>
{/snippet}

{#if shared.length}
  <div class="min-w-0 rounded-lg bg-muted/60 px-4 py-3">
    {@render differences(shared)}
  </div>
{/if}

{#if eligible.length}
  <div class="grid min-w-0 text-sm">
    {#if eligible.length > 1}
      <label class="flex min-h-11 cursor-pointer items-center gap-3 font-medium">
        <input
          type="checkbox"
          class="accent-primary size-4"
          disabled={pending || !!problem}
          checked={selected.length === eligible.length}
          indeterminate={!!selected.length && selected.length !== eligible.length}
          onchange={(event) =>
            (selected = event.currentTarget.checked ? eligible.map((row) => row.id) : [])}
        />
        {total > bulkPageSize ? "Vše na stránce" : "Všechny faktury"} ({eligible.length})
      </label>
    {/if}
    <ul class="grid min-w-0 divide-y border-y">
      {#each eligible as row (row.id)}
        {@const changes = row.changes.filter(
          (change) => !shared.some((item) => item.field === change.field)
        )}
        <li class="grid min-w-0 gap-1">
          <label
            class="flex min-h-11 min-w-0 items-center gap-3 py-2"
            class:cursor-pointer={!single}
          >
            <input
              type="checkbox"
              class="accent-primary size-4 shrink-0"
              hidden={single}
              value={row.id}
              disabled={pending || !!problem || single}
              aria-label={"Opravit fakturu " + row.number}
              bind:group={selected}
            />
            <span class="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3">
              <span class="min-w-0">
                <strong class="font-semibold">{row.number}</strong> · {row.customer}
              </span>
              <span class="text-[13px] whitespace-nowrap text-muted-foreground">
                {date(row.issueDate)}<span class="sr-only"> · Verze {row.version}</span>
              </span>
            </span>
          </label>
          {#if changes.length}
            <div class="min-w-0 pb-3" class:ml-7={!single}>{@render differences(changes)}</div>
          {/if}
        </li>
      {/each}
    </ul>
  </div>
{/if}
{#if omitted.length}
  <details
    class="group/omitted min-w-0 text-[13px]"
    open={eligible.length === 0 || omitted.length <= 2}
  >
    <summary
      class="flex min-h-10 cursor-pointer list-none items-center gap-2 font-medium [&::-webkit-details-marker]:hidden"
    >
      <ChevronDown
        class="size-4 transition-transform group-open/omitted:rotate-180 motion-reduce:transition-none"
      />
      Beze změny ({omitted.length})
    </summary>
    <ul class="grid min-w-0 divide-y border-t text-muted-foreground">
      {#each omitted as row (row.id)}
        <li class="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
          <label class="flex min-w-0 items-center gap-3">
            <input
              type="checkbox"
              class="size-4 shrink-0"
              hidden={single}
              disabled
              aria-label={"Opravit fakturu " + row.number}
            />
            <span class="min-w-0">{row.number} · {row.customer} · {date(row.issueDate)}</span>
          </label>
          {#if row.excluded}<span class="ml-auto">{skipped[row.excluded]}</span>{/if}
        </li>
      {/each}
    </ul>
  </details>
{:else if !items.length}
  <p class="text-muted-foreground">Výběru neodpovídá žádný vystavený doklad.</p>
{/if}
