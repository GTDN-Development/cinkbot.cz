<script lang="ts">
  import { fitDialog } from "../components/viewport.ts";
  import { onDestroy, untrack } from "svelte";
  import { Download, LoaderCircle, RefreshCw, X } from "@lucide/svelte";
  import { invoiceExportInput, type InvoiceListInput } from "@cinkbot/core/invoice";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Dialog from "@cinkbot/ui/dialog";
  import * as Field from "@cinkbot/ui/field";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import DatePicker from "../components/DatePicker.svelte";
  import { amount, invoices } from "../dashboard/format.ts";
  import { getExportSummary } from "../invoices.remote.ts";
  import { viewHref } from "../navigation.ts";
  import type { WorkspaceData } from "../workspace.ts";
  import {
    formats,
    exportLimits,
    exportName,
    periods,
    periodDates,
    type ExportFormat,
    type Period,
  } from "./export.ts";
  import { date, today, wrapAmount } from "./format.ts";
  import InvoiceSelection from "./InvoiceSelection.svelte";
  import type { InvoiceRow } from "./list-rows.ts";

  let {
    profile,
    targets,
    onclose,
    search = "",
    tag,
    status = "issued",
    disabled = false,
  }: {
    profile: WorkspaceData["profile"];
    targets?: InvoiceRow[];
    onclose?: () => void;
    search?: string;
    tag?: string;
    status?: NonNullable<InvoiceListInput["status"]>;
    disabled?: boolean;
  } = $props();

  const states = {
    issued: "Všechny vystavené",
    unpaid: "Neuhrazené",
    overdue: "Po splatnosti",
    paid: "Uhrazené",
  };
  let open = $state(untrack(() => !!targets));
  let period = $state<Period>("month");
  // A selection spans the dates on the chosen invoices. Pin the revisions too,
  // so another document issued on the same day can never enter this export.
  let range = $state(
    untrack(() => {
      const dates = targets?.map((row) => row.issueDate).sort();
      return dates?.length
        ? { from: dates[0], to: dates[dates.length - 1] }
        : periodDates("month", today());
    })
  );
  let dateBy = $state<"issue" | "tax">("issue");
  let invoiceStatus = $state<keyof typeof states>("issued");
  let term = $state("");
  let label = $state<string>();
  let selectedFormat = $state<ExportFormat>();
  let request = $state.raw<AbortController>();
  const pending = $derived(!!request);
  onDestroy(() => request?.abort());

  const validFrom = $derived(invoiceExportInput.shape.from.safeParse(range.from).success);
  const validTo = $derived(invoiceExportInput.shape.to.safeParse(range.to).success);
  const backwards = $derived(validFrom && validTo && range.from > range.to);
  const selection = $derived({
    ...range,
    dateBy,
    status: invoiceStatus,
    search: term,
    tag: label,
    selected: targets?.map(({ id, version }) => ({ id, version })),
  });
  let problem = $state("");
  const preview = $derived(
    open && validFrom && validTo && !backwards
      ? getExportSummary({ organizationId: profile.id, ...selection })
      : undefined
  );
  const summary = $derived(
    preview && !preview.error && !preview.loading ? preview.current : undefined
  );
  const format = $derived(selectedFormat ?? summary?.format ?? "bundle");
  // Keep the chosen format stable while a new period or filter loads.
  $effect(() => {
    if (open && summary && !selectedFormat) selectedFormat = summary.format;
  });
  const comparison = $derived(summary?.comparison);
  const tooMany = $derived(!!summary && summary.total > exportLimits[format]);
  // Keep the summary and reuse its first page when navigating back.
  let page = $state<{ snapshot: string; exportedAt: string; offset: number }>();
  const activePage = $derived(
    page && page.snapshot === summary?.snapshot && page.exportedAt === comparison?.exportedAt
      ? page
      : undefined
  );
  const later = $derived(
    activePage
      ? getExportSummary({ organizationId: profile.id, ...selection, ...activePage })
      : undefined
  );
  const offset = $derived(activePage?.offset ?? 0);
  const changes = $derived(later ? later.current?.comparison?.changes : comparison?.changes);

  function showChanges(offset: number) {
    page =
      offset && summary && comparison
        ? { snapshot: summary.snapshot, exportedAt: comparison.exportedAt, offset }
        : undefined;
  }

  function changePeriod(next: Period) {
    period = next;
    if (period !== "custom") range = periodDates(period, today());
  }

  function toggle(value: boolean) {
    page = undefined;
    if (!value) {
      request?.abort();
      request = undefined;
    } else {
      problem = "";
      selectedFormat = undefined;
      invoiceStatus = status === "all" || status === "draft" ? "issued" : status;
      term = search;
      label = tag;
      changePeriod(period);
    }
    open = value;
    if (value && (preview?.ready || preview?.error)) void refresh();
  }

  async function refresh() {
    page = undefined;
    try {
      await preview?.refresh();
    } catch {
      // The query exposes its error and the dialog offers an explicit retry.
    }
  }

  async function download() {
    if (!summary?.total || tooMany || pending) return;
    const controller = new AbortController();
    request = controller;
    problem = "";
    try {
      const response = await fetch(
        viewHref(profile.slug, "invoices") + "/export?format=" + format,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...selection, snapshot: summary.snapshot }),
          signal: controller.signal,
          redirect: "error",
        }
      );
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (response.status === 409) {
          problem =
            "Faktury nebo úhrady se změnily. Zkontrolujte nový souhrn a spusťte export znovu.";
          await refresh();
          if (targets && preview?.error) problem = "";
        } else if (response.status === 413) {
          problem = "Soubor by byl příliš velký. Vyberte méně faktur nebo jiný formát.";
        } else if (data?.error?.code === "invalid_isdoc") {
          problem =
            "Doklad " +
            data.error.number +
            " nelze převést do ISDOC. Zkontrolujte údaje nebo zvolte PDF či CSV.";
        } else if ([401, 403, 404].includes(response.status)) {
          problem = "K fakturám už nemáte přístup. Obnovte stránku a zkontrolujte přihlášení.";
        } else {
          problem =
            "Nepodařilo se připravit všechny doklady. Zkuste to znovu nebo vyberte méně faktur.";
        }
        return;
      }
      const file = await response.blob();
      if (controller.signal.aborted) return;
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file);
      link.download = exportName(format, range.from, range.to, profile.slug, !!targets);
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      open = false;
    } catch {
      if (!controller.signal.aborted)
        problem = "Soubor se nepodařilo stáhnout. Zkontrolujte připojení.";
    } finally {
      if (request === controller) request = undefined;
    }
  }
</script>

<Dialog.Root
  {open}
  onOpenChange={toggle}
  onOpenChangeComplete={(visible) => {
    if (!visible) onclose?.();
  }}
>
  {#if !targets}
    <Dialog.Trigger
      class={buttonVariants({
        variant: "outline",
        class: "max-md:h-11 max-[33rem]:w-11 max-[33rem]:px-0 noscript:hidden",
      })}
      {disabled}
      aria-label="Exportovat faktury"
      title="Exportovat faktury"
    >
      <Download /><span class="max-[33rem]:hidden">Exportovat</span>
    </Dialog.Trigger>
  {/if}
  <Dialog.Content
    {@attach fitDialog}
    mobileSheet
    showCloseButton={false}
    class="max-h-[calc(100dvh-2rem)] grid-rows-[minmax(0,1fr)_auto] gap-0 overflow-hidden p-0 max-sm:gap-0 max-sm:overflow-hidden max-sm:p-0"
  >
    <div
      class="grid min-w-0 content-start gap-4 overflow-y-auto p-4 max-[22rem]:gap-3 sm:p-6"
      onchange={() => (problem = "")}
    >
      <Dialog.Header class="relative pr-10 text-left">
        <Dialog.Title class="text-lg tracking-tight">
          {targets ? "Export výběru" : "Export faktur"}
        </Dialog.Title>
        <Dialog.Description class="wrap-anywhere">
          {profile.name} · {targets ? "Jen označené doklady" : "Včetně dobropisů a storen"}
        </Dialog.Description>
        <Dialog.Close
          aria-label="Zavřít"
          class={buttonVariants({
            variant: "ghost",
            size: "icon-sm",
            class: "absolute -top-2 -right-2 max-md:size-11",
          })}
        >
          <X />
        </Dialog.Close>
      </Dialog.Header>
      {#if targets}
        <InvoiceSelection {targets} />
      {/if}
      <Field.Field class="min-w-0 gap-2">
        <Field.Label for="export-format">Formát</Field.Label>
        <NativeSelect.Root
          id="export-format"
          class="w-full max-md:[&_select]:h-11"
          bind:value={() => format, (value) => (selectedFormat = value)}
          disabled={pending}
          aria-describedby="format-help"
        >
          {#each Object.entries(formats) as [key, option] (key)}
            <NativeSelect.Option value={key}>{option[0]}</NativeSelect.Option>
          {/each}
        </NativeSelect.Root>
        <Field.Description id="format-help" class="text-[13px]">
          {formats[format][1]}
        </Field.Description>
      </Field.Field>
      {#if !targets}
        <div class="grid min-w-0 grid-cols-2 gap-3 max-[19rem]:grid-cols-1">
          <Field.Field class="min-w-0 gap-2">
            <Field.Label for="export-period">Období</Field.Label>
            <NativeSelect.Root
              id="export-period"
              class="w-full max-md:[&_select]:h-11"
              bind:value={() => period, changePeriod}
              disabled={pending}
            >
              {#each Object.entries(periods) as [key, label] (key)}
                <NativeSelect.Option value={key}>{label}</NativeSelect.Option>
              {/each}
            </NativeSelect.Root>
          </Field.Field>
          <Field.Field class="min-w-0 gap-2">
            <Field.Label for="export-basis">Podle data</Field.Label>
            <NativeSelect.Root
              id="export-basis"
              class="w-full max-md:[&_select]:h-11"
              bind:value={dateBy}
              disabled={pending}
            >
              <NativeSelect.Option value="issue">Vystavení</NativeSelect.Option>
              <NativeSelect.Option value="tax">DUZP</NativeSelect.Option>
            </NativeSelect.Root>
          </Field.Field>
          {#if period === "custom" || !validFrom || !validTo || backwards}
            <Field.Field class="min-w-0 gap-2" data-invalid={!validFrom}>
              <Field.Label for="export-from">Od</Field.Label>
              <DatePicker
                id="export-from"
                label="Datum od"
                disabled={pending}
                invalid={!validFrom}
                bind:value={range.from}
              />
            </Field.Field>
            <Field.Field class="min-w-0 gap-2" data-invalid={!validTo || backwards}>
              <Field.Label for="export-to">Do</Field.Label>
              <DatePicker
                id="export-to"
                label="Datum do"
                disabled={pending}
                invalid={!validTo || backwards}
                bind:value={range.to}
              />
            </Field.Field>
          {:else}
            <p class="col-span-full text-[13px] text-muted-foreground tabular-nums">
              {date(range.from)} – {date(range.to)}
            </p>
          {/if}
          {#if !validFrom || !validTo || backwards}
            <Field.Error role="alert" class="col-span-full">
              {backwards
                ? "Konec období nesmí být před začátkem."
                : "Zadejte platné datum od i do."}
            </Field.Error>
          {/if}
          {#if dateBy === "tax"}
            <p class="col-span-full text-[13px] text-muted-foreground">
              U faktur bez DUZP použijeme datum vystavení.
            </p>
          {/if}
        </div>
        <Field.Field class="min-w-0 gap-2">
          <Field.Label for="export-status">Stav faktur</Field.Label>
          <NativeSelect.Root
            id="export-status"
            class="w-full max-md:[&_select]:h-11"
            bind:value={invoiceStatus}
            disabled={pending}
          >
            {#each Object.entries(states) as [key, label] (key)}
              <NativeSelect.Option value={key}>{label}</NativeSelect.Option>
            {/each}
          </NativeSelect.Root>
          {#if label}
            <div class="flex items-center justify-between gap-2 text-[13px]">
              <span class="wrap-anywhere">Štítek „{label}“</span>
              <Button
                variant="ghost"
                size="icon-sm"
                class="max-md:size-11"
                aria-label="Zrušit filtr štítku"
                disabled={pending}
                onclick={() => {
                  label = undefined;
                  problem = "";
                }}
              >
                <X />
              </Button>
            </div>
          {/if}
          {#if term}
            <div class="flex items-center justify-between gap-2 text-[13px]">
              <span class="wrap-anywhere">Hledaný výraz „{term}“</span>
              <Button
                variant="ghost"
                size="icon-sm"
                class="max-md:size-11"
                aria-label="Zrušit filtr hledání"
                disabled={pending}
                onclick={() => {
                  term = "";
                  problem = "";
                }}
              >
                <X />
              </Button>
            </div>
          {/if}
          {#if format === "bundle" || format === "csv" || format === "excel" || invoiceStatus !== "issued"}
            <Field.Description class="text-[13px]">
              Úhrady odpovídají stavu v okamžiku exportu.
            </Field.Description>
          {/if}
          {#if term || label || invoiceStatus !== "issued"}
            <Button
              variant="link"
              class="h-auto w-fit max-w-full justify-start px-0 text-left text-[13px] whitespace-normal max-md:min-h-11"
              disabled={pending}
              onclick={() => {
                invoiceStatus = "issued";
                term = "";
                label = undefined;
                changePeriod("previousMonth");
                problem = "";
              }}
            >
              Všechny faktury za minulý měsíc
            </Button>
          {/if}
        </Field.Field>
      {/if}
      {#if comparison}
        <div class="grid min-w-0 gap-2 rounded-lg bg-muted p-3 text-sm">
          <div class="font-medium">Změny od posledního úplného exportu</div>
          <div class="text-xs text-muted-foreground">
            {new Date(comparison.exportedAt).toLocaleString("cs-CZ", {
              dateStyle: "medium",
              timeStyle: "short",
              timeZone: "Europe/Prague",
            })} · Stejné období a typ data
          </div>
          {#if comparison.total}
            {@const size = comparison.changes.length}
            <details open={comparison.total <= 6}>
              <summary class="cursor-pointer">
                Změněné doklady ({comparison.total})
              </summary>
              {#if comparison.total > size}
                <div class="mt-2 flex flex-wrap items-center justify-between gap-1">
                  <Button
                    variant="outline"
                    size="sm"
                    class="max-md:h-11"
                    disabled={!offset || pending}
                    onclick={() => showChanges(offset - size)}
                  >
                    Předchozí
                  </Button>
                  <span role="status">
                    {offset + 1}–{Math.min(offset + size, comparison.total)} z {comparison.total}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    class="max-md:h-11"
                    disabled={offset + size >= comparison.total ||
                      pending ||
                      !!later?.loading ||
                      !!later?.error}
                    onclick={() => showChanges(offset + size)}
                  >
                    Další
                  </Button>
                </div>
              {/if}
              {#if later?.error}
                <p class="mt-2" role="alert">Změny se nepodařilo načíst. Obnovte souhrn.</p>
                <Button variant="outline" size="sm" class="mt-2 max-md:h-11" onclick={refresh}>
                  Obnovit souhrn
                </Button>
              {:else if later?.loading}
                <p class="mt-2" role="status">Načítám změny…</p>
              {:else}
                {#key offset}
                  <ul class="mt-2 grid max-h-56 gap-2 overflow-auto">
                    {#each changes ?? [] as doc (doc.id)}
                      <li class="flex flex-wrap justify-between gap-1 border-t pt-2">
                        <span class="font-medium wrap-anywhere">
                          {doc.previousNumber
                            ? doc.previousNumber + " → " + doc.number
                            : doc.number}
                        </span>
                        <span>
                          {doc.kind === "moved"
                            ? "Mimo období"
                            : doc.kind === "added"
                              ? "Nově v období"
                              : "Verze " + doc.previousVersion + " → " + doc.version}
                        </span>
                      </li>
                    {/each}
                  </ul>
                {/key}
              {/if}
            </details>
          {:else}
            <div>Doklady se od exportu nezměnily.</div>
          {/if}
          <div class="text-xs text-muted-foreground">
            Porovnáváme verze dokladů. Změny úhrad se zde nezobrazují. Export přes API toto srovnání
            nemění.
          </div>
        </div>
      {/if}
    </div>
    <div class="grid min-w-0 gap-3 border-t p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">
      <div
        role="status"
        aria-live="polite"
        class="flex min-h-5 flex-wrap items-baseline justify-between gap-x-3 text-sm tabular-nums"
      >
        {#if summary?.total}
          <span>{invoices(summary.total)}</span>
          <strong class="min-w-0 wrap-anywhere">{wrapAmount(amount(summary.grossHalere))}</strong>
        {:else if summary}
          <span>Výběru neodpovídá žádná vystavená faktura.</span>
        {:else if preview?.error}
          <span>
            {targets
              ? "Výběr se nepodařilo ověřit. Pokud se doklady změnily, obnovte seznam a vyberte je znovu."
              : "Souhrn se nepodařilo načíst."}
          </span>
          <Button variant="link" class="h-auto p-0 underline" onclick={refresh}>
            <RefreshCw />Zkusit znovu
          </Button>
        {:else if preview}
          <span class="flex items-center gap-2 text-muted-foreground">
            <LoaderCircle class="size-4 animate-spin motion-reduce:animate-none" />Načítám souhrn…
          </span>
        {/if}
      </div>
      {#if tooMany}
        <p role="alert" class="text-destructive text-sm">
          Pro tento formát lze stáhnout nejvýše {invoices(exportLimits[format])} najednou. Vyberte méně
          faktur nebo změňte formát.
        </p>
      {:else if problem}
        <p role="alert" class="text-destructive text-sm">{problem}</p>
      {/if}
      <Dialog.Footer class="flex-row flex-wrap justify-end max-sm:[&>button:last-child]:grow">
        <Dialog.Close class={buttonVariants({ variant: "outline", class: "max-md:h-11" })}>
          Zrušit
        </Dialog.Close>
        <Button
          class="max-md:h-11"
          onclick={download}
          disabled={pending || !summary?.total || tooMany}
        >
          {#if pending}<LoaderCircle
              class="animate-spin motion-reduce:animate-none"
            />Připravuji…{:else}<Download />Stáhnout {format === "excel" || format === "csv"
              ? "CSV"
              : "ZIP"}{/if}
        </Button>
      </Dialog.Footer>
    </div>
  </Dialog.Content>
</Dialog.Root>
