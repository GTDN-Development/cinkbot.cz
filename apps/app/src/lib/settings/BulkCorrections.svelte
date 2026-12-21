<script lang="ts">
  import { tick } from "svelte";
  import { ArrowRight, CheckCircle2, Files, LoaderCircle, X } from "@lucide/svelte";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Dialog from "@cinkbot/ui/dialog";
  import * as Field from "@cinkbot/ui/field";
  import {
    billingField,
    bulkPageSize,
    bulkSelection,
    type BillingField,
    type BulkPreview,
  } from "@cinkbot/core/accounting";
  import type { SupplierSettings } from "@cinkbot/core/supplier";
  import { applyCorrections, previewCorrections } from "../accounting.remote.ts";
  import DatePicker from "../components/DatePicker.svelte";
  import { count, invoices } from "../dashboard/format.ts";
  import { date, today } from "../invoices/format.ts";
  import { fieldLabels } from "../invoices/source-changes.ts";
  import { saveErrors } from "../supplier-form.ts";

  let { settings, disabled }: { settings: SupplierSettings; disabled: boolean } = $props();
  const skipped = {
    credit: "Opravný daňový doklad",
    cancellation: "Storno faktura",
    credited: "K faktuře už existuje opravný doklad.",
    locked: "Doklad je zamčený.",
    unchanged: "Údaje už souhlasí.",
    invalid: "Po změně by doklad neprošel kontrolou údajů.",
  };
  let open = $state(false);
  let pending = $state(false);
  let problem = $state("");
  let from = $state("");
  let fields = $state<BillingField[]>([]);
  let result = $state.raw<BulkPreview>();
  let selected = $state<string[]>([]);
  let offset = $state(0);
  let completed = $state(0);
  let panel = $state<HTMLDivElement>();
  const eligible = $derived(result?.items.filter((row) => !row.excluded) ?? []);
  const total = $derived(result ? result.invoices + result.credits + result.cancellations : 0);
  const validFrom = $derived(bulkSelection.shape.from.safeParse(from).success);
  const selection = $derived({ organizationId: settings.organizationId, from, fields });
  function reset() {
    problem = "";
    result = undefined;
    selected = [];
    completed = 0;
    offset = 0;
    if (panel) panel.scrollTop = 0;
  }
  function toggle(value: boolean) {
    if (pending) return;
    if (value) {
      reset();
      from = today().slice(0, 4) + "-01-01";
      fields = [];
    }
    open = value;
  }
  async function review(start: number) {
    if (pending || !fields.length || !validFrom) return;
    problem = "";
    pending = true;
    try {
      const response = await previewCorrections({ ...selection, offset: start });
      if (!response.ok) problem = saveErrors[response.reason];
      else if (response.record.supplierVersion !== settings.version)
        problem = "Profil se mezitím změnil. Obnovte stránku a zkontrolujte údaje dodavatele.";
      else {
        completed = 0;
        result = response.record;
        offset = start;
        selected = [];
        await tick();
        if (panel) panel.scrollTop = 0;
      }
    } catch {
      problem = "Náhled se nepodařilo načíst. Zkuste to znovu.";
    } finally {
      pending = false;
    }
  }
  async function apply() {
    if (pending || !result || !selected.length) return;
    pending = true;
    problem = "";
    try {
      const response = await applyCorrections({
        ...selection,
        supplierVersion: result.supplierVersion,
        selected: eligible
          .filter((row) => selected.includes(row.id))
          .map(({ id, version, lockVersion }) => ({ id, version, lockVersion })),
      });
      if (response.ok) {
        completed = response.record.updated;
        selected = [];
        if (panel) panel.scrollTop = 0;
      } else {
        problem =
          response.reason === "conflict"
            ? "Některý doklad nebo profil se mezitím změnil. Žádné opravy se neuložily. Načtěte nový náhled."
            : saveErrors[response.reason];
        selected = [];
      }
    } catch {
      problem = "Uložení se nepodařilo ověřit. Před další opravou načtěte nový náhled.";
      selected = [];
    } finally {
      pending = false;
    }
  }
</script>

<section class="grid gap-3 border-t pt-5 noscript:hidden">
  <h3 class="font-medium">Opravy vystavených faktur</h3>
  <p class="text-sm text-muted-foreground">
    Uložení profilu nemění starší doklady. V samostatném náhledu můžete vybrat, které faktury a
    údaje dodavatele chcete opravit.
  </p>
  <Dialog.Root {open} onOpenChange={toggle}>
    <Dialog.Trigger
      {disabled}
      class={buttonVariants({ variant: "outline", class: "w-fit max-w-full max-md:h-11" })}
    >
      <Files />Hromadná oprava faktur
    </Dialog.Trigger>
    <Dialog.Content
      showCloseButton={false}
      class="grid max-h-[calc(100dvh-2rem)] grid-rows-[minmax(0,1fr)_auto] gap-0 overflow-hidden p-0 max-sm:h-dvh max-sm:max-h-dvh max-sm:max-w-full max-sm:rounded-none sm:max-w-2xl"
    >
      <div
        bind:this={panel}
        class="grid min-w-0 content-start gap-5 overflow-y-auto p-4 wrap-anywhere sm:p-6"
      >
        <Dialog.Header class="relative pr-10 text-left">
          <Dialog.Title>Hromadná oprava faktur</Dialog.Title>
          <Dialog.Description>
            {settings.name} · {completed
              ? "Výsledek opravy"
              : result
                ? "Kontrola změn od " + date(from)
                : "Použijeme uložené fakturační údaje tohoto profilu."}
          </Dialog.Description>
          <Dialog.Close
            aria-label="Zavřít"
            disabled={pending}
            class={buttonVariants({
              variant: "ghost",
              size: "icon-sm",
              class: "absolute -top-2 -right-2 max-md:size-11",
            })}
          >
            <X />
          </Dialog.Close>
        </Dialog.Header>
        {#if completed}
          <div class="flex items-start gap-2" role="status">
            <CheckCircle2 class="mt-0.5 size-5 shrink-0" />
            <div class="grid gap-1">
              <strong>Opravené faktury ({completed})</strong>
              <p class="text-sm text-muted-foreground">
                Původní verze najdete v historii každé faktury. Odběratelům jsme nic neposlali.
              </p>
            </div>
          </div>
        {:else if !result}
          <Field.Field class="max-w-60 gap-2">
            <Field.Label for="bulk-from">Vystaveno od (včetně)</Field.Label>
            <DatePicker
              id="bulk-from"
              label="Vystaveno od (včetně)"
              bind:value={from}
              invalid={!validFrom}
              disabled={pending}
            />
            {#if !validFrom}<Field.Error>Zadejte platné datum.</Field.Error>{/if}
          </Field.Field>
          <fieldset class="min-w-0" disabled={pending}>
            <legend class="mb-2 text-sm font-medium">Které údaje chcete převzít?</legend>
            <div class="grid gap-2 sm:grid-cols-2">
              {#each billingField.options as key (key)}
                <label
                  class="has-checked:border-primary flex min-w-0 cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm has-checked:bg-muted"
                >
                  <input
                    type="checkbox"
                    class="accent-primary size-4 shrink-0"
                    value={key}
                    bind:group={fields}
                    aria-label={fieldLabels[key]}
                  />
                  <span class="grid min-w-0 gap-0.5">
                    <span class="font-medium">{fieldLabels[key]}</span>
                    <span class="text-xs text-muted-foreground">
                      {settings[key] || "Vymazat údaj"}
                    </span>
                  </span>
                </label>
              {/each}
            </div>
          </fieldset>
          <p class="text-sm text-muted-foreground">
            Režim DPH, platební údaje, částky a čísla faktur zůstanou beze změny.
          </p>
        {:else}
          <div class="grid gap-1 text-sm">
            <p class="font-medium">
              {invoices(result.invoices)} · {count(
                result.credits,
                "dobropis",
                "dobropisy",
                "dobropisů"
              )} · {count(result.cancellations, "storno", "storna", "storen")}
            </p>
            <p class="text-muted-foreground">
              Vyberte doklady k opravě. Každá oprava vytvoří novou verzi se stejným číslem. E-mail
              se neodešle.
            </p>
          </div>
          {#if total > bulkPageSize}
            <div class="flex flex-wrap items-center justify-between gap-2 text-sm">
              <Button
                variant="outline"
                disabled={pending || offset === 0 || !!selected.length}
                onclick={() => review(offset - bulkPageSize)}
              >
                Předchozí
              </Button>
              <span>{offset + 1}–{offset + result.items.length} z {total}</span>
              <Button
                variant="outline"
                disabled={pending || offset + bulkPageSize >= total || !!selected.length}
                onclick={() => review(offset + bulkPageSize)}
              >
                Další
              </Button>
              <p class="w-full text-xs text-muted-foreground">
                Opravy potvrzujte po jednotlivých stránkách. Pro přechod na jinou stránku zrušte
                výběr.
              </p>
            </div>
          {/if}
          {#if eligible.length}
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
            {#each result.items as row (row.id)}
              <li class="grid min-w-0 gap-2 py-3">
                <label class="flex min-w-0 items-center gap-3" class:cursor-pointer={!row.excluded}>
                  <input
                    type="checkbox"
                    class="accent-primary size-4 shrink-0"
                    value={row.id}
                    disabled={pending || !!problem || !!row.excluded}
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
                  <p class="ml-7 text-[13px] text-muted-foreground">
                    Přeskočeno · {skipped[row.excluded]}
                  </p>
                {:else}
                  {#each row.changes as change (change.field)}
                    <div class="ml-7 grid min-w-0 gap-1 text-[13px] sm:grid-cols-[8rem_1fr]">
                      <span class="text-muted-foreground">{fieldLabels[change.field]}</span>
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
              <li class="py-4 text-muted-foreground">
                Od zvoleného data nemáte žádné vystavené doklady.
              </li>
            {/each}
          </ul>
        {/if}
      </div>
      <div class="grid gap-3 border-t p-4 sm:px-6">
        {#if problem}<p role="alert" class="text-destructive text-sm">{problem}</p>{/if}
        <Dialog.Footer class="flex-row flex-wrap justify-end">
          {#if completed}
            {#if offset + bulkPageSize < total}
              <Button
                variant="outline"
                class="max-md:h-11"
                disabled={pending}
                onclick={() => review(offset + bulkPageSize)}
              >
                Další stránka
              </Button>
            {/if}
            <Button class="max-md:h-11" disabled={pending} onclick={() => toggle(false)}>
              Hotovo
            </Button>
          {:else if result}
            <Button variant="outline" class="max-md:h-11" disabled={pending} onclick={reset}>
              Zpět
            </Button>
            {#if problem}
              <Button disabled={pending} onclick={() => review(offset)}>Nový náhled</Button>
            {:else}
              <Button class="max-md:h-11" disabled={pending || !selected.length} onclick={apply}>
                {#if pending}<LoaderCircle class="animate-spin" />{/if}Potvrdit opravy ({selected.length})
              </Button>
            {/if}
          {:else}
            <Button
              variant="outline"
              class="max-md:h-11"
              disabled={pending}
              onclick={() => toggle(false)}
            >
              Zrušit
            </Button>
            <Button
              class="max-md:h-11"
              disabled={pending || !fields.length || !validFrom}
              onclick={() => review(0)}
            >
              {#if pending}<LoaderCircle class="animate-spin" />{/if}Náhled změn
            </Button>
          {/if}
        </Dialog.Footer>
      </div>
    </Dialog.Content>
  </Dialog.Root>
  {#if disabled}<p class="text-xs text-muted-foreground">
      Nejdřív uložte nebo zrušte změny v profilu.
    </p>{/if}
</section>
