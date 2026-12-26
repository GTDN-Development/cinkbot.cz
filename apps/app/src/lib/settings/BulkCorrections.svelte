<script lang="ts">
  import { onMount, tick } from "svelte";
  import { replaceState } from "$app/navigation";
  import { page } from "$app/state";
  import { ArrowRight, CheckCircle2, Files, LoaderCircle, X } from "@lucide/svelte";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Dialog from "@cinkbot/ui/dialog";
  import * as Field from "@cinkbot/ui/field";
  import { Input } from "@cinkbot/ui/input";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import * as RadioGroup from "@cinkbot/ui/radio-group";
  import { Textarea } from "@cinkbot/ui/textarea";
  import {
    billingDetails,
    billingField,
    bulkPageSize,
    bulkSelection,
    type BillingField,
    type BulkPreview,
  } from "@cinkbot/core/accounting";
  import { invoiceRecord } from "@cinkbot/core/invoice";
  import type { SupplierSettings } from "@cinkbot/core/supplier";
  import { applyCorrections, previewCorrections } from "../accounting.remote.ts";
  import { getInvoiceTags } from "../invoice-tags.remote.ts";
  import { getInvoice } from "../invoices.remote.ts";
  import { invoiceHref } from "../navigation.ts";
  import DatePicker from "../components/DatePicker.svelte";
  import { count, invoices } from "../dashboard/format.ts";
  import { date } from "../invoices/format.ts";
  import { fieldLabels } from "../invoices/source-changes.ts";
  import { saveErrors } from "../supplier-form.ts";

  let {
    settings,
    slug,
    disabled,
  }: { settings: SupplierSettings; slug: string; disabled: boolean } = $props();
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
  let to = $state("");
  let number = $state("");
  let target = $state("");
  let tag = $state("");
  let source = $state("profile");
  let custom = $state<Partial<Record<BillingField, string>>>({});
  let fields = $state<BillingField[]>([]);
  let result = $state.raw<BulkPreview>();
  let selected = $state<string[]>([]);
  let offset = $state(0);
  let completed = $state(0);
  let panel = $state<HTMLDivElement>();
  const eligible = $derived(result?.items.filter((row) => !row.excluded) ?? []);
  const total = $derived(result ? result.invoices + result.credits + result.cancellations : 0);
  const tags = $derived(
    open && !target ? getInvoiceTags({ organizationId: settings.organizationId }) : undefined
  );
  const validFrom = $derived(!from || bulkSelection.shape.from.safeParse(from).success);
  const validTo = $derived(!to || bulkSelection.shape.to.safeParse(to).success);
  const backwards = $derived(validFrom && validTo && !!to && from > to);
  const selection = $derived({
    organizationId: settings.organizationId,
    from: from || null,
    to: to || undefined,
    number: number.trim() || undefined,
    tag: tag || undefined,
    fields,
    overrides:
      source === "custom" ? Object.fromEntries(fields.map((key) => [key, custom[key]])) : undefined,
  });
  const valid = $derived(bulkSelection.safeParse(selection).success);
  const summary = $derived(
    [
      number.trim() && "Číslo " + number.trim(),
      tag && "Štítek „" + tag + "“",
      from && validFrom && "Od " + date(from),
      to && validTo && "Do " + date(to),
    ]
      .filter(Boolean)
      .join(" · ")
  );
  const errors: Partial<Record<BillingField, string>> = {
    ico: "IČO musí mít 8 číslic.",
    dic: "Zadejte CZ a 8 až 10 číslic.",
    postalCode: "Zadejte pětimístné PSČ.",
    email: "Zadejte platný e-mail.",
    phone: "Zkontrolujte formát telefonu.",
  };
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
      from = to = number = tag = target = "";
      source = "profile";
      custom = Object.fromEntries(billingField.options.map((key) => [key, settings[key]]));
      fields = [];
    }
    open = value;
  }
  onMount(() => {
    const id = invoiceRecord.shape.id.safeParse(
      new URLSearchParams(page.url.hash.slice(1)).get("opravit")
    );
    if (!disabled && id.success) {
      replaceState(page.url.pathname + page.url.search, page.state);
      void openSingle(id.data);
    }
  });
  async function openSingle(id: string) {
    toggle(true);
    target = id;
    pending = true;
    source = "custom";
    try {
      const request = getInvoice({ organizationId: settings.organizationId, id });
      if (request.ready || request.error) await request.refresh();
      const { invoice } = await request;
      if (!invoice.number) throw new Error("Missing invoice number");
      number = invoice.number;
      custom = Object.fromEntries(
        billingField.options.map((key) => [key, invoice.supplier.fields[key]])
      );
    } catch {
      problem = "Vystavenou fakturu se nepodařilo načíst. Otevřete ji znovu.";
    } finally {
      pending = false;
    }
  }
  async function review(start: number) {
    if (pending || !valid) return;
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
        selected = target && eligible.some((row) => row.id === target) ? [target] : [];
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
    Uložení profilu nemění starší doklady. Údaje dodavatele můžete opravit na jedné i více
    fakturách. Pro jednu fakturu zadejte její číslo nebo ji vyberte v náhledu.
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
          <Dialog.Title>
            {target ? "Opravit údaje dodavatele" : "Hromadná oprava faktur"}
          </Dialog.Title>
          <Dialog.Description>
            {settings.name} · {completed
              ? "Výsledek opravy"
              : target
                ? (number && "Faktura " + number) || "Načtení faktury"
                : result
                  ? summary || "Všechny vystavené doklady"
                  : "Nejdřív si změny prohlédnete a vyberete doklady k opravě."}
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
              <strong>
                {target ? "Údaje dodavatele jsou opravené" : "Opravené faktury (" + completed + ")"}
              </strong>
              <p class="text-sm text-muted-foreground">
                Původní verze najdete v historii faktur. Odběratelům jsme nic neposlali.
              </p>
            </div>
          </div>
        {:else if target && !number}
          {#if pending}<LoaderCircle class="animate-spin" />{/if}
        {:else if !result}
          {#if !target}
            <fieldset class="grid min-w-0 gap-3 sm:grid-cols-2" disabled={pending}>
              <legend class="mb-2 text-sm font-medium">Výběr faktur (nepovinné)</legend>
              <Field.Field class="min-w-0 gap-2">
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
              <Field.Field class="min-w-0 gap-2">
                <Field.Label for="bulk-to">Vystaveno do (včetně)</Field.Label>
                <DatePicker
                  id="bulk-to"
                  label="Vystaveno do (včetně)"
                  bind:value={to}
                  invalid={!validTo || backwards}
                  disabled={pending}
                />
                {#if !validTo}
                  <Field.Error>Zadejte platné datum.</Field.Error>
                {:else if backwards}
                  <Field.Error>Konec období nesmí předcházet začátku.</Field.Error>
                {/if}
              </Field.Field>
              <Field.Field class="min-w-0 gap-2">
                <Field.Label for="bulk-number">Číslo faktury</Field.Label>
                <Input
                  id="bulk-number"
                  autocomplete="off"
                  class="max-md:h-11"
                  placeholder="Např. FB20250001"
                  bind:value={number}
                  maxlength={200}
                />
              </Field.Field>
              {#if tags?.error}
                <p class="self-end text-sm text-muted-foreground">Štítky se nepodařilo načíst.</p>
              {:else if tags?.current?.tags.length}
                <Field.Field class="min-w-0 gap-2">
                  <Field.Label for="bulk-tag">Štítek</Field.Label>
                  <NativeSelect.Root
                    id="bulk-tag"
                    bind:value={tag}
                    class="w-full max-md:[&_select]:h-11"
                  >
                    <NativeSelect.Option value="">Všechny faktury</NativeSelect.Option>
                    {#each tags.current.tags as option (option.name)}
                      <NativeSelect.Option value={option.name}>{option.name}</NativeSelect.Option>
                    {/each}
                  </NativeSelect.Root>
                </Field.Field>
              {/if}
            </fieldset>
          {/if}
          <div class="grid min-w-0 gap-2">
            <RadioGroup.Root
              aria-label="Údaje dodavatele"
              bind:value={source}
              class="grid-cols-2 gap-2"
              disabled={pending}
            >
              {#each [{ id: "profile", label: "Z profilu" }, { id: "custom", label: "Vlastní údaje" }] as choice}
                <label
                  class="has-data-checked:border-primary flex cursor-pointer items-center gap-2 rounded-lg border p-3 text-sm font-medium has-data-checked:bg-muted"
                >
                  <RadioGroup.Item value={choice.id} />
                  {choice.label}
                </label>
              {/each}
            </RadioGroup.Root>
            <p class="text-sm text-muted-foreground">
              {target && source === "custom"
                ? "Zaškrtněte údaje a upravte je přímo na této faktuře. Fakturační profil zůstane beze změny."
                : source === "custom"
                  ? "Zaškrtněte údaje a upravte je podle původních faktur. Fakturační profil zůstane beze změny."
                  : "Zaškrtnuté údaje převezmeme z uloženého profilu."}
            </p>
          </div>
          <fieldset class="min-w-0" disabled={pending}>
            <legend class="mb-2 text-sm font-medium">Které údaje dodavatele chcete opravit?</legend>
            <div class="grid items-start gap-2 sm:grid-cols-2">
              {#each billingField.options as key (key)}
                {@const editing = source === "custom" && fields.includes(key)}
                <div
                  class="has-checked:border-primary grid min-w-0 rounded-lg border text-sm has-checked:bg-muted"
                >
                  <label class="flex min-w-0 cursor-pointer items-center gap-3 p-3">
                    <input
                      type="checkbox"
                      class="accent-primary size-4 shrink-0"
                      value={key}
                      bind:group={fields}
                      aria-label={fieldLabels[key]}
                    />
                    <span class="grid min-w-0 gap-0.5">
                      <span class="font-medium">{fieldLabels[key]}</span>
                      {#if source === "profile"}
                        <span class="text-xs text-muted-foreground">
                          {settings[key] || "Vymazat údaj"}
                        </span>
                      {/if}
                    </span>
                  </label>
                  {#if editing}
                    {@const invalid = !billingDetails.shape[key].safeParse(custom[key]).success}
                    <div class="grid min-w-0 gap-1 px-3 pb-3">
                      {#if key === "registry"}
                        <Textarea
                          aria-label={fieldLabels[key]}
                          bind:value={custom[key]}
                          aria-invalid={invalid}
                        />
                      {:else}
                        <Input
                          aria-label={fieldLabels[key]}
                          aria-invalid={invalid}
                          autocomplete="off"
                          inputmode={key === "ico" || key === "postalCode" ? "numeric" : undefined}
                          class="bg-background max-md:h-11"
                          bind:value={custom[key]}
                        />
                      {/if}
                      {#if invalid}
                        <Field.Error>
                          {errors[key] ??
                            (custom[key]?.trim() ? "Zkontrolujte hodnotu." : "Vyplňte tento údaj.")}
                        </Field.Error>
                      {:else if !custom[key]?.trim()}
                        <p class="text-xs text-muted-foreground">Tento údaj se vymaže.</p>
                      {/if}
                    </div>
                  {/if}
                </div>
              {/each}
            </div>
          </fieldset>
          <p class="text-sm text-muted-foreground">
            Režim DPH, platební údaje, částky a čísla faktur zůstanou beze změny.
          </p>
        {:else}
          <div class="grid gap-1 text-sm">
            {#if !target}<p class="font-medium">
                {invoices(result.invoices)} · {count(
                  result.credits,
                  "dobropis",
                  "dobropisy",
                  "dobropisů"
                )} · {count(result.cancellations, "storno", "storna", "storen")}
              </p>{/if}
            <p class="text-muted-foreground">
              {target ? "Zkontrolujte změny." : "Vyberte doklady k opravě."} Každá oprava vytvoří novou
              verzi se stejným číslem. E-mail se neodešle.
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
          {#if eligible.length && !target}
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
                <label
                  class="flex min-w-0 items-center gap-3"
                  class:cursor-pointer={!target && !row.excluded}
                >
                  <input
                    type="checkbox"
                    class="accent-primary size-4 shrink-0"
                    hidden={!!target}
                    value={row.id}
                    disabled={pending || !!problem || !!row.excluded || !!target}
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
                  <p class="text-[13px] text-muted-foreground" class:ml-7={!target}>
                    Přeskočeno · {skipped[row.excluded]}
                  </p>
                {:else}
                  {#each row.changes as change (change.field)}
                    <div
                      class="grid min-w-0 gap-1 text-[13px] sm:grid-cols-[8rem_1fr]"
                      class:ml-7={!target}
                    >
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
              <li class="py-4 text-muted-foreground">Výběru neodpovídá žádný vystavený doklad.</li>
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
            {#if target}
              <Button href={invoiceHref(slug, target)} class="max-md:h-11">Zpět na fakturu</Button>
            {:else}
              <Button class="max-md:h-11" disabled={pending} onclick={() => toggle(false)}>
                Hotovo
              </Button>
            {/if}
          {:else if result}
            <Button variant="outline" class="max-md:h-11" disabled={pending} onclick={reset}>
              Zpět
            </Button>
            {#if problem}
              <Button disabled={pending} onclick={() => review(offset)}>Nový náhled</Button>
            {:else}
              <Button class="max-md:h-11" disabled={pending || !selected.length} onclick={apply}>
                {#if pending}<LoaderCircle class="animate-spin" />{/if}{target
                  ? "Potvrdit opravu"
                  : "Potvrdit opravy (" + selected.length + ")"}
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
            <Button class="max-md:h-11" disabled={pending || !valid} onclick={() => review(0)}>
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
