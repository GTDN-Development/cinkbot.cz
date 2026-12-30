<script lang="ts">
  import { onMount } from "svelte";
  import { CalendarDays, LoaderCircle, Pencil } from "@lucide/svelte";
  import { reportDate, reportPeriod, resolveReportWindow } from "@cinkbot/core/report-period";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Dialog from "@cinkbot/ui/dialog";
  import * as Field from "@cinkbot/ui/field";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import DatePicker from "../components/DatePicker.svelte";
  import { rangeLabel, reportLabels, type PeriodSelection } from "./report.ts";
  let {
    period: selected,
    today,
    onchange,
    busy = false,
    label = "Období fakturace a úhrad",
  }: {
    period: PeriodSelection;
    today: string;
    onchange: (next: PeriodSelection) => void;
    busy?: boolean;
    label?: string;
  } = $props();
  let ready = $state(false);
  onMount(() => {
    ready = true;
  });

  const id = $props.id();
  let select = $state<HTMLSelectElement | null>(null);
  const preset = $derived("period" in selected ? selected.period : "custom");
  const range = $derived(resolveReportWindow(selected, today));
  let editing = $state(false);
  let from = $state("");
  let to = $state("");
  const validFrom = $derived(reportDate.safeParse(from).success);
  const validTo = $derived(reportDate.safeParse(to).success);
  const problem = $derived(
    !validFrom || !validTo
      ? "Zadejte platné datum od i do."
      : to > today
        ? "Období může končit nejpozději dnes."
        : from > to
          ? "Konec období nesmí být před začátkem."
          : ""
  );

  function edit() {
    from = range.from ?? today.slice(0, 4) + "-01-01";
    to = range.to;
    editing = true;
  }

  function choose(value: unknown) {
    if (value === "custom") edit();
    else onchange({ period: reportPeriod.parse(value) });
  }
</script>

<div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
  <div class="relative min-w-0 noscript:hidden">
    <NativeSelect.Root
      bind:ref={select}
      aria-label={label}
      size="sm"
      disabled={!ready}
      aria-busy={busy}
      class="max-w-full [&_select]:[field-sizing:content] [&_select]:pl-8 [&_select]:font-medium max-md:[&_select]:h-11!"
      bind:value={() => (editing ? "custom" : preset), choose}
    >
      {#each reportPeriod.options as value}
        <NativeSelect.Option {value}>{reportLabels[value]}</NativeSelect.Option>
      {/each}
      <NativeSelect.Option value="custom">Vlastní období</NativeSelect.Option>
    </NativeSelect.Root>
    <span
      class="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
    >
      {#if busy}<LoaderCircle
          class="size-4 animate-spin motion-reduce:animate-none"
        />{:else}<CalendarDays class="size-4" />{/if}
    </span>
  </div>
  <span class="text-xs text-muted-foreground tabular-nums sm:text-[13px]" aria-live="polite">
    {#if preset === "custom"}
      <button
        type="button"
        class="inline-flex min-h-8 items-center gap-1 underline-offset-4 hover:underline max-md:min-h-11"
        onclick={edit}
      >
        <span class="sr-only">Upravit období</span>
        {rangeLabel(range)}
        <Pencil class="size-3" />
      </button>
    {:else}
      {rangeLabel(range)}
    {/if}
  </span>
</div>

<Dialog.Root bind:open={editing}>
  <Dialog.Content
    class="sm:max-w-md"
    onCloseAutoFocus={(event) => {
      event.preventDefault();
      select?.focus({ preventScroll: true });
    }}
  >
    <Dialog.Header>
      <Dialog.Title>Vlastní období</Dialog.Title>
      <Dialog.Description>
        Do součtů se započítají oba zvolené dny. Zůstatky zůstanou za všechny roky.
      </Dialog.Description>
    </Dialog.Header>
    <form
      class="grid gap-4"
      onsubmit={(event) => {
        event.preventDefault();
        if (problem) return;
        editing = false;
        onchange({ from, to });
      }}
    >
      <div class="grid gap-3 sm:grid-cols-2">
        <Field.Field class="min-w-0 gap-2">
          <Field.Label for={id + "-from"}>Od</Field.Label>
          <DatePicker
            id={id + "-from"}
            label="Datum od"
            bind:value={from}
            max={today}
            invalid={!validFrom || from > today || (validTo && from > to)}
          />
        </Field.Field>
        <Field.Field class="min-w-0 gap-2">
          <Field.Label for={id + "-to"}>Do</Field.Label>
          <DatePicker
            id={id + "-to"}
            label="Datum do"
            bind:value={to}
            max={today}
            invalid={!validTo || to > today}
          />
        </Field.Field>
      </div>
      {#if problem}<p role="alert" class="text-destructive text-sm">{problem}</p>{/if}
      <Dialog.Footer class="flex-row justify-end">
        <Dialog.Close
          type="button"
          class={buttonVariants({ variant: "outline", class: "max-md:h-11" })}
        >
          Zrušit
        </Dialog.Close>
        <Button type="submit" class="max-md:h-11" disabled={!!problem}>Použít</Button>
      </Dialog.Footer>
    </form>
  </Dialog.Content>
</Dialog.Root>
