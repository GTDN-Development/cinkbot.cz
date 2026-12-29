<script lang="ts" module>
  import type { InvoiceRow as Row } from "./list-rows.ts";

  export function canRenumber(row: Row): row is Row & { number: string } {
    return (
      row.status === "issued" &&
      !!row.number &&
      !row.lockedAt &&
      !row.credit &&
      !row.settlement?.creditedHalere
    );
  }
</script>

<script lang="ts">
  import { fitDialog } from "../components/viewport.ts";
  import { tick, untrack } from "svelte";
  import { ArrowRight, LoaderCircle, TriangleAlert } from "@lucide/svelte";
  import {
    originalInvoiceNumber,
    originalVariableSymbol,
    renumberLimit,
    renumberSelection,
    type RenumberPreview,
  } from "@cinkbot/core/invoice";
  import { Button } from "@cinkbot/ui/button";
  import * as Dialog from "@cinkbot/ui/dialog";
  import * as Field from "@cinkbot/ui/field";
  import { Input } from "@cinkbot/ui/input";
  import { Textarea } from "@cinkbot/ui/textarea";
  import { previewRenumbering, applyRenumbering } from "../renumber.remote.ts";
  import { invoices } from "../dashboard/format.ts";
  import { date, money } from "./format.ts";

  let {
    organizationId,
    targets,
    onclose,
    refresh,
  }: {
    organizationId: string;
    targets: Row[];
    onclose: () => void;
    refresh: () => Promise<void>;
  } = $props();

  const reasons = {
    locked: "Doklad je zamčený.",
    credit: "Číslo dobropisu ani storna nelze změnit.",
    credited: "K faktuře už existuje dobropis nebo storno.",
    duplicate: "Číslo faktury už je použité. Zvolte jiné číslo.",
    unchanged: "Beze změny.",
  };
  // Freeze the mapping when the dialog opens, even if a background refresh reorders the list.
  const rows = $state(
    untrack(() =>
      targets.filter(canRenumber).map((row) => ({
        id: row.id,
        original: row.number,
        originalVS: row.variableSymbol,
        number: row.number,
        symbol: row.variableSymbol ?? "",
        issueDate: row.issueDate,
        customer: row.customer?.fields.name,
        total: row.totals.grossHalere,
      }))
    )
  );
  let open = $state(true);
  let pending = $state(false);
  let saved = $state(false);
  let problem = $state("");
  let paste = $state("");
  let pasteError = $state("");
  let expanded = $state(false);
  let panel: HTMLDivElement;
  let preview = $state.raw<RenumberPreview>();

  const changes = $derived(
    rows.flatMap((row) => {
      const number = row.number.trim();
      const variableSymbol = row.symbol.trim() || null;
      if (number === row.original && variableSymbol === row.originalVS) return [];
      return [
        {
          id: row.id,
          ...(number !== row.original && { number }),
          ...(variableSymbol !== row.originalVS && { variableSymbol }),
        },
      ];
    })
  );
  const selection = $derived(renumberSelection.safeParse({ organizationId, changes }).data);
  const stale = $derived(
    preview?.items.some((item) => {
      const row = rows.find((row) => row.id === item.id);
      return !row || row.original !== item.number || row.originalVS !== item.variableSymbol;
    })
  );

  // Map by the current number, not row position. Do not apply a partial paste.
  async function fill() {
    const edits = new Map<string, { number: string; symbol: string }>();
    for (const [index, line] of paste.split(/\r\n?|\n/).entries()) {
      if (!line.trim()) continue;
      const cells = line.split(line.includes("\t") ? "\t" : ";").map((value) => value.trim());
      const [current, number, symbol] = cells;
      const row = rows.find((row) => row.original === current);
      const prefix = "Řádek " + (index + 1) + " · ";
      if (cells.length !== 2 && cells.length !== 3) {
        pasteError = prefix + "Vložte dva nebo tři sloupce.";
        return;
      }
      if (!row || edits.has(current)) {
        pasteError =
          prefix +
          (row ? "Současné číslo se opakuje." : "Současné číslo není mezi upravovanými fakturami.");
        return;
      }
      edits.set(current, { number: number || current, symbol: symbol ?? row.originalVS ?? "" });
    }
    for (const row of rows) {
      const edit = edits.get(row.original);
      if (edit) Object.assign(row, edit);
    }
    expanded = false;
    paste = pasteError = problem = "";
    await tick();
    panel.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }

  async function show(result?: RenumberPreview) {
    preview = result;
    await tick();
    panel.scrollTop = 0;
    panel.focus();
  }

  async function check() {
    if (pending || !selection || paste.trim() || !changes.length) return;
    pending = true;
    problem = "";
    try {
      const response = await previewRenumbering(selection);
      if (response.ok) await show(response.record);
      else problem = "Zkontrolujte vybrané faktury a oprávnění k opravám.";
    } catch {
      problem = "Náhled se nepodařilo načíst. Zkuste to znovu.";
    } finally {
      pending = false;
    }
  }

  async function apply() {
    if (pending || saved || stale || !selection || !preview?.approval) return;
    pending = true;
    problem = "";
    try {
      const response = await applyRenumbering({ ...selection, approval: preview.approval });
      if (!response.ok) {
        await show();
        problem = "Změny se nepodařilo uložit. Zkontrolujte znovu aktuální stav faktur.";
        return;
      }
      saved = true;
      await refresh();
      open = false;
    } catch {
      problem = saved
        ? "Změny jsou uložené. Pro nový seznam faktur obnovte stránku."
        : "Uložení se nepodařilo ověřit. Obnovte stránku a zkontrolujte faktury.";
    } finally {
      pending = false;
    }
  }
</script>

{#snippet difference(title: string, before: string | null, after: string | null)}
  <div class="grid min-w-0 content-start gap-1">
    <span class="text-xs text-muted-foreground">{title}</span>
    <div class="flex flex-wrap items-center gap-1.5 tabular-nums">
      {#if before !== after}
        <span class="text-muted-foreground line-through">{before ?? "Bez VS"}</span>
        <ArrowRight class="size-3.5 shrink-0 text-muted-foreground" />
        <strong>{after ?? "Bez VS"}</strong>
      {:else}
        <span>{after ?? "Bez VS"}</span>
      {/if}
    </div>
  </div>
{/snippet}

<Dialog.Root
  bind:open={
    () => open,
    (value) => {
      if (!pending) open = value;
    }
  }
  onOpenChangeComplete={(visible) => {
    if (!visible) onclose();
  }}
>
  <Dialog.Content
    {@attach fitDialog}
    mobileSheet
    class="max-h-[calc(100dvh-2rem)] grid-rows-[minmax(0,1fr)_auto] gap-0 overflow-hidden p-0 max-sm:gap-0 max-sm:overflow-hidden max-sm:p-0 sm:max-w-3xl"
    showCloseButton={false}
    onInteractOutside={(e) => {
      if (pending || changes.length || paste.trim()) e.preventDefault();
    }}
    onEscapeKeydown={(e) => {
      if (pending) e.preventDefault();
    }}
  >
    <div
      bind:this={panel}
      tabindex="-1"
      class="min-w-0 overflow-y-auto px-4 wrap-anywhere outline-none sm:px-6"
    >
      <Dialog.Header class="border-b py-4 text-left">
        <Dialog.Title class="text-lg tracking-tight">
          {preview ? "Zkontrolujte změny" : "Upravit číslo a VS"}
        </Dialog.Title>
        <Dialog.Description>
          {#if preview}
            {invoices(preview.items.length)} · Úhrady i předchozí verze zůstanou zachované.
          {:else}
            Číslo faktury a variabilní symbol (VS) se mění zvlášť. Pro odstranění VS nechte jeho
            pole prázdné.
            {#if rows.length > renumberLimit}
              Najednou můžete opravit až {renumberLimit} faktur.
            {/if}
          {/if}
        </Dialog.Description>
      </Dialog.Header>
      {#if preview}
        <ul class="divide-y">
          {#each preview.items as item (item.id)}
            <li class="grid gap-2 py-4">
              <span class="text-muted-foreground">{item.customer} · {date(item.issueDate)}</span>
              <div class="grid grid-cols-2 gap-3">
                {@render difference("Číslo faktury", item.number, item.newNumber)}
                {@render difference(
                  "Variabilní symbol",
                  item.variableSymbol,
                  item.newVariableSymbol
                )}
              </div>
              {#if item.excluded}
                <p
                  class={item.excluded === "unchanged"
                    ? "text-muted-foreground"
                    : "text-destructive"}
                >
                  {reasons[item.excluded]}
                </p>
              {:else if item.duplicateSymbol}
                <p class="flex items-start gap-2 rounded-md bg-amber-500/10 p-2 text-[13px]">
                  <TriangleAlert
                    class="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-300"
                  />
                  Stejný VS má nebo měla i jiná faktura. Změnu můžete potvrdit. Při párování úhrad zkontrolujte
                  částku a odběratele.
                </p>
              {/if}
            </li>
          {/each}
        </ul>
      {:else}
        {#if targets.length !== rows.length}
          <p class="pt-3 text-[13px] text-muted-foreground">
            Upravitelné faktury · {rows.length} z {targets.length}. Koncepty, zamčené doklady,
            dobropisy, storna a související faktury jsme vynechali.
          </p>
        {/if}
        {#if rows.length > 1}
          <details bind:open={expanded} class="border-b py-3">
            <summary class="cursor-pointer font-medium max-md:py-2">Vložit z tabulky</summary>
            <div class="mt-2 grid gap-2">
              <Field.Label for="numbers-paste">Současné číslo · nové číslo · VS</Field.Label>
              <p class="text-[13px] text-muted-foreground">
                Vložte data bez záhlaví. Sloupce oddělte tabulátorem nebo středníkem. Prázdné druhé
                pole zachová číslo faktury. Třetí sloupec vynechte pro zachování VS nebo ho ponechte
                prázdný pro smazání VS.
              </p>
              <Textarea
                id="numbers-paste"
                aria-invalid={!!pasteError}
                aria-describedby={pasteError ? "numbers-paste-error" : undefined}
                rows={3}
                class="max-h-44 font-mono"
                bind:value={paste}
                disabled={pending}
                placeholder="2026-001;FB20250001;000001"
                oninput={() => (pasteError = "")}
              />
              {#if pasteError}<Field.Error id="numbers-paste-error" role="alert">
                  {pasteError}
                </Field.Error>{/if}
              <Button
                variant="secondary"
                class="justify-self-start max-md:h-11"
                disabled={pending || !paste.trim()}
                onclick={fill}
              >
                Vyplnit pole
              </Button>
            </div>
          </details>
        {/if}
        <ul class="divide-y">
          {#each rows as row (row.id)}
            {@const invalidNumber =
              row.original !== row.number.trim() &&
              !originalInvoiceNumber.safeParse(row.number).success}
            {@const invalidSymbol = !originalVariableSymbol.safeParse(row.symbol.trim() || null)
              .success}
            <li class="grid grid-cols-2 items-start gap-3 py-4 sm:grid-cols-[1.25fr_1fr_0.85fr]">
              <div class="col-span-2 grid min-w-0 gap-0.5 sm:col-span-1">
                <strong>{row.original}</strong>
                <span>{row.customer}</span>
                <span class="text-[13px] text-muted-foreground">
                  {date(row.issueDate)} · {money(row.total)}
                </span>
              </div>
              <Field.Field class="min-w-0 gap-1.5" data-invalid={invalidNumber}>
                <Field.Label for={"number-" + row.id}>
                  Číslo faktury <span class="sr-only">{row.original}</span>
                </Field.Label>
                <Input
                  id={"number-" + row.id}
                  class="max-md:h-11"
                  disabled={pending}
                  autocomplete="off"
                  spellcheck={false}
                  bind:value={row.number}
                  aria-invalid={invalidNumber}
                  aria-describedby={invalidNumber ? "number-error-" + row.id : undefined}
                />
                {#if invalidNumber}<Field.Error id={"number-error-" + row.id}>
                    Zadejte číslo do 64 znaků. Začněte písmenem nebo číslicí.
                  </Field.Error>{/if}
              </Field.Field>
              <Field.Field class="min-w-0 gap-1.5" data-invalid={invalidSymbol}>
                <Field.Label for={"vs-" + row.id}>
                  Variabilní symbol <span class="sr-only">{row.original}</span>
                </Field.Label>
                <Input
                  id={"vs-" + row.id}
                  class="max-md:h-11"
                  disabled={pending}
                  placeholder="Bez VS"
                  autocomplete="off"
                  inputmode="numeric"
                  bind:value={row.symbol}
                  aria-invalid={invalidSymbol}
                  aria-describedby={invalidSymbol ? "vs-error-" + row.id : undefined}
                />
                {#if invalidSymbol}<Field.Error id={"vs-error-" + row.id}>
                    VS může mít nejvýše 10 číslic.
                  </Field.Error>{/if}
              </Field.Field>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
    <div class="grid gap-2 border-t p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">
      {#if problem}
        <Field.Error role="alert">{problem}</Field.Error>
      {:else if stale}
        <Field.Error role="alert">
          Číslo nebo VS se mezitím změnily. Obnovte seznam faktur.
        </Field.Error>
      {:else if preview && !preview.approval}
        <Field.Error role="alert">
          {#if preview.items.some((item) => item.excluded === "duplicate")}
            Čísla faktur se nesmí opakovat. Opravte označená čísla.
          {:else}
            Žádná změna se neuložila. Zkontrolujte označené faktury.
          {/if}
        </Field.Error>
      {:else if preview && preview.items.length > 2 && preview.items.some((item) => item.duplicateSymbol)}
        <p role="status" class="text-[13px]">
          Některé variabilní symboly se opakují. Před potvrzením je zkontrolujte.
        </p>
      {:else if paste.trim()}
        <p class="text-[13px] text-muted-foreground">
          Nejdřív vyplňte pole z tabulky nebo vložený text vymažte.
        </p>
      {:else if changes.length > renumberLimit}
        <Field.Error role="alert">Upravte nejvýše {renumberLimit} faktur najednou.</Field.Error>
      {:else if changes.length && !selection}
        <Field.Error role="alert">Zkontrolujte zvýrazněná pole.</Field.Error>
      {/if}
      <Dialog.Footer class="flex-row flex-wrap justify-end max-sm:[&>button:last-child]:grow">
        {#if preview && !saved}
          <Button
            variant="outline"
            class="max-md:h-11"
            disabled={pending}
            onclick={() => {
              problem = "";
              void show();
            }}
          >
            Zpět
          </Button>
          <Button
            class="max-md:h-11"
            disabled={pending || stale || !preview.approval}
            onclick={apply}
          >
            {#if pending}<LoaderCircle
                class="animate-spin motion-reduce:animate-none"
              />{/if}Potvrdit změny
          </Button>
        {:else}
          <Button
            variant="outline"
            class="max-md:h-11"
            disabled={pending}
            onclick={() => (open = false)}
          >
            {saved ? "Zavřít" : "Zrušit"}
          </Button>
          {#if !saved}
            <Button
              class="max-md:h-11"
              disabled={pending || !changes.length || !selection || !!paste.trim()}
              onclick={check}
            >
              {#if pending}<LoaderCircle
                  class="animate-spin motion-reduce:animate-none"
                />{/if}Zkontrolovat změny
            </Button>
          {/if}
        {/if}
      </Dialog.Footer>
    </div>
  </Dialog.Content>
</Dialog.Root>
