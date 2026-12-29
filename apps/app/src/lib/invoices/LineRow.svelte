<script lang="ts">
  import { tick } from "svelte";
  import { useSortable } from "@dnd-kit-svelte/svelte/sortable";
  import { TextAlignStart, X } from "@lucide/svelte";
  import type { InvoiceLine } from "@cinkbot/core/invoice";
  import { Button } from "@cinkbot/ui/button";
  import * as Field from "@cinkbot/ui/field";
  import { Input } from "@cinkbot/ui/input";
  import * as InputGroup from "@cinkbot/ui/input-group";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import { Textarea } from "@cinkbot/ui/textarea";
  import { parsePrice, priceText } from "../directory/price.ts";
  import { money, wrapAmount } from "./format.ts";
  import { lineColumns, type checkLine } from "./line.ts";
  import LineHandle from "./LineHandle.svelte";

  let {
    item = $bindable(),
    index,
    count,
    disabled,
    vat,
    vatRates,
    check,
    submitted,
    onmove,
    onremove,
  }: {
    item: InvoiceLine;
    index: number;
    count: number;
    disabled: boolean;
    vat: boolean;
    vatRates: number[];
    check: ReturnType<typeof checkLine>;
    submitted: boolean;
    onmove: (offset: -1 | 1) => void;
    onremove: () => void;
  } = $props();

  const row = $derived(index + 1);
  const { ref, isDragging, handleRef } = useSortable({
    id: () => item.id,
    index: () => index,
    disabled: () => disabled || count < 2,
  });
  const id = $derived("line-" + item.id);
  const errorId = $derived(id + "-error");
  const rates = $derived(vatRates.includes(item.vatRate) ? vatRates : [...vatRates, item.vatRate]);
  let description = $state(false);
  let blurred = $state(false);
  const report = $derived((submitted || blurred) && !!check.message);
  const label = "text-xs font-medium text-muted-foreground @2xl/lines:sr-only";

  // Preserve partial decimal input such as "12," while editing. A replacement from
  // the catalog always takes precedence over text for an older price.
  let typed = $state<{ text: string; value: number }>();
  const price = $derived(
    typed && Object.is(typed.value, item.priceHalere)
      ? typed.text
      : item.priceHalere
        ? priceText(item.priceHalere)
        : ""
  );

  function setPrice(text: string) {
    // Retain a signed value while editing. checkLine limits discounts to historical invoices.
    const trimmed = text.trim();
    const negative = /^[-−]/.test(trimmed);
    const amount = trimmed ? parsePrice(negative ? trimmed.slice(1) : trimmed) : 0;
    const value = amount === null ? NaN : negative && amount ? -amount : amount;
    typed = { text, value };
    item.priceHalere = value;
  }

  async function addDescription() {
    description = true;
    await tick();
    document.getElementById(id + "-description")?.focus();
  }
</script>

<div
  {@attach ref}
  data-dragging={isDragging.current}
  class={[
    "relative grid min-w-0 grid-cols-2 items-end gap-2 p-3 @2xl/lines:items-center @2xl/lines:py-2",
    "data-[dragging=true]:ring-border data-[dragging=true]:z-10 data-[dragging=true]:rounded-lg data-[dragging=true]:bg-background data-[dragging=true]:shadow-lg data-[dragging=true]:ring-1",
    vat
      ? "@2xs/lines:grid-cols-[minmax(10rem,1.35fr)_minmax(0,1fr)] @lg/lines:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(11.5rem,2fr)_minmax(0,1fr)]"
      : "@sm/lines:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(11.5rem,1.6fr)]",
    lineColumns(vat),
  ]}
>
  <Field.Field class="col-span-full min-w-0 gap-1.5 @2xl/lines:col-span-1">
    <Field.Label for={id} class={label}>Popis položky {row}</Field.Label>
    <div class="flex min-w-0 items-center gap-1.5">
      {#if count > 1}
        <LineHandle id={id + "-handle"} {handleRef} {row} {count} {disabled} {onmove} />
      {/if}
      <InputGroup.Root class="min-w-0 flex-1 max-md:h-11">
        <InputGroup.Input
          {id}
          aria-label={"Popis položky " + row}
          aria-invalid={report && check.name}
          aria-describedby={report && check.name ? errorId : undefined}
          placeholder="Název služby nebo zboží"
          maxlength={200}
          bind:value={item.name}
        />
        {#if !item.description && !description}
          <InputGroup.Addon align="inline-end">
            <InputGroup.Button
              size="icon-xs"
              class="max-md:size-9"
              aria-label={"Přidat podrobnosti k položce " + row}
              title="Přidat podrobnosti"
              onclick={addDescription}
            >
              <TextAlignStart />
            </InputGroup.Button>
          </InputGroup.Addon>
        {/if}
      </InputGroup.Root>
    </div>
  </Field.Field>
  <Field.Field class="min-w-0 gap-1.5">
    <Field.Label for={id + "-quantity"} class={label}>Počet</Field.Label>
    <Input
      id={id + "-quantity"}
      inputmode="decimal"
      aria-label={"Počet " + row}
      aria-invalid={report && check.quantity}
      aria-describedby={report && check.quantity ? errorId : undefined}
      class="px-1.5 text-right tabular-nums max-md:h-11"
      bind:value={item.quantity}
      onblur={() => (blurred = true)}
    />
  </Field.Field>
  <Field.Field class="min-w-0 gap-1.5">
    <Field.Label for={id + "-unit"} class={label}>Jednotka</Field.Label>
    <Input
      id={id + "-unit"}
      aria-label={"Jednotka " + row}
      maxlength={40}
      class="max-md:h-11 @max-sm/lines:px-1.5"
      bind:value={item.unit}
    />
  </Field.Field>
  <Field.Field
    class={[
      "min-w-0 gap-1.5",
      vat ? "@max-2xs/lines:col-span-full" : "@max-sm/lines:col-span-full",
    ]}
  >
    <Field.Label for={id + "-price"} class={[label, "gap-1"]}>
      Cena za jednotku<span class="@sm/lines:hidden">(Kč)</span>
    </Field.Label>
    <InputGroup.Root class="max-md:h-11">
      <InputGroup.Input
        id={id + "-price"}
        aria-label={"Cena za jednotku " + row}
        aria-invalid={report && check.price}
        aria-describedby={report && check.price ? errorId : undefined}
        inputmode={check.historical ? "text" : "decimal"}
        class="px-1.5 text-right tabular-nums"
        placeholder="0"
        bind:value={() => price, setPrice}
        onblur={() => (blurred = true)}
      />
      <InputGroup.Addon align="inline-end" class="@max-sm/lines:hidden">
        <InputGroup.Text>Kč</InputGroup.Text>
      </InputGroup.Addon>
    </InputGroup.Root>
  </Field.Field>

  {#if vat}
    <Field.Field class="min-w-0 gap-1.5 @max-2xs/lines:col-span-full">
      <Field.Label for={id + "-tax"} class={label}>DPH</Field.Label>
      <NativeSelect.Root
        id={id + "-tax"}
        class="w-full max-md:[&_select]:h-11"
        aria-label={"DPH " + row}
        aria-invalid={report && check.rate}
        aria-describedby={report && check.rate ? errorId : undefined}
        bind:value={item.vatRate}
      >
        {#each rates as rate (rate)}
          <NativeSelect.Option value={rate}>{rate} %</NativeSelect.Option>
        {/each}
      </NativeSelect.Root>
    </Field.Field>
  {/if}
  <div class="col-span-full ml-auto flex min-w-0 items-center gap-2 @2xl/lines:contents">
    <div class="min-w-0 text-right">
      <span class="block text-xs text-muted-foreground @2xl/lines:sr-only">
        {vat ? "Bez DPH" : "Celkem"}
      </span>
      <span class="block font-semibold text-balance wrap-anywhere tabular-nums">
        {check.net !== null ? wrapAmount(money(check.net)) : "—"}
      </span>
    </div>
    <Button
      variant="ghost"
      size="icon"
      class="hover:text-destructive shrink-0 text-muted-foreground max-md:size-11"
      aria-label={"Odebrat položku " + row}
      title="Odebrat položku"
      onclick={onremove}
    >
      <X />
    </Button>
  </div>
  {#if description || item.description}
    <Textarea
      id={id + "-description"}
      maxlength={1000}
      rows={2}
      class="col-span-full min-h-14"
      aria-label={"Podrobnosti položky " + row}
      placeholder="Doplňující popis na faktuře"
      bind:value={item.description}
      onblur={() => (description = false)}
    />
  {/if}
  {#if report}
    <Field.Error id={errorId} class="col-span-full">{check.message}</Field.Error>
  {/if}
</div>
