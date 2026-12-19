<script lang="ts">
  import { onMount } from "svelte";
  import { Check, Landmark } from "@lucide/svelte";
  import { Button } from "@cinkbot/ui/button";
  import * as Field from "@cinkbot/ui/field";
  import * as RadioGroup from "@cinkbot/ui/radio-group";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import * as ToggleGroup from "@cinkbot/ui/toggle-group";
  import { Switch } from "@cinkbot/ui/switch";
  import { Separator } from "@cinkbot/ui/separator";
  import { Input } from "@cinkbot/ui/input";
  import { Textarea } from "@cinkbot/ui/textarea";
  import { formatInvoiceNumber, type SupplierSettings } from "@cinkbot/core/supplier";
  import type { SupplierEditor } from "./editor.svelte.ts";
  import AresLookup from "./AresLookup.svelte";

  let { editor, view, year }: { editor: SupplierEditor; view: "supplier" | "bank"; year: number } =
    $props();
  const draft = $derived(editor.draft);
  const errors = $derived(editor.validation.errors);
  const next = $derived(formatInvoiceNumber(draft, year));
  const vatChoices = [
    { value: "nonpayer", label: "Neplátce DPH", hint: "Faktury bez DPH." },
    { value: "payer", label: "Plátce DPH", hint: "Sazby a rekapitulace DPH." },
    { value: "identified", label: "Identifikovaná osoba", hint: "DIČ pro zahraniční plnění." },
  ] as const;
  const numberChoices = $derived([
    {
      value: "year-dash",
      label: formatInvoiceNumber(
        {
          ...draft,
          numberFormat: "year-dash",
          nextNumber: errors.nextNumber ? 1 : draft.nextNumber,
        },
        year
      ),
      hint: "Rok a pořadí",
    },
    {
      value: "year",
      label: formatInvoiceNumber(
        { ...draft, numberFormat: "year", nextNumber: errors.nextNumber ? 1 : draft.nextNumber },
        year
      ),
      hint: "Bez pomlčky",
    },
    { value: "custom", label: "Vlastní", hint: "Např. FA-" + year + "-001" },
  ] as const);
  const duePresets = [7, 14, 30];
  let ready = $state(false);
  let customDays = $state(false);
  let editingNumber = $state(false);
  onMount(() => {
    customDays = !duePresets.includes(draft.dueDays);
    ready = true;
  });

  type TextField =
    | "ico"
    | "dic"
    | "name"
    | "subtitle"
    | "street"
    | "city"
    | "postalCode"
    | "registry"
    | "email"
    | "phone"
    | "numberPrefix"
    | "bankAccount";
  const max: Record<TextField, number> = {
    ico: 8,
    dic: 12,
    name: 100,
    subtitle: 200,
    street: 200,
    city: 100,
    postalCode: 6,
    registry: 500,
    email: 254,
    phone: 30,
    numberPrefix: 20,
    bankAccount: 22,
  };

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!editor.validation.value) {
      (event.currentTarget as HTMLFormElement)
        .querySelector<HTMLElement>('[aria-invalid="true"]')
        ?.focus();
      return;
    }
    editor.save();
  }

  function discard() {
    editor.discard();
    customDays = !duePresets.includes(editor.draft.dueDays);
    editingNumber = false;
  }
</script>

{#snippet issue(field: keyof SupplierSettings)}
  {#if errors[field]}
    <Field.Error id={field + "-error"}>{errors[field]}</Field.Error>
  {/if}
{/snippet}

{#snippet textField(field: TextField, label: string, placeholder?: string, hint?: string)}
  <Field.Field class="min-w-0 gap-1.5" data-invalid={!!errors[field]}>
    <Field.Label for={field}>{label}</Field.Label>
    <div class="flex flex-wrap gap-2">
      <Input
        id={field}
        name={field}
        type={field === "email" ? "email" : field === "phone" ? "tel" : "text"}
        inputmode={field === "ico" || field === "postalCode" ? "numeric" : undefined}
        required={field === "name" ||
          (field === "dic" && draft.vatStatus !== "nonpayer") ||
          (field === "numberPrefix" && draft.numberFormat === "custom")}
        maxlength={max[field]}
        {placeholder}
        autocomplete="off"
        class={field === "ico" ? "min-w-28 flex-1 max-md:h-11" : "max-md:h-11"}
        aria-invalid={!!errors[field]}
        aria-describedby={errors[field] ? field + "-error" : hint ? field + "-hint" : undefined}
        bind:value={draft[field]}
      />
      {#if field === "ico" && ready}
        <AresLookup
          {draft}
          organizationId={draft.organizationId}
          onapply={(fields) => Object.assign(draft, fields)}
        />
      {/if}
    </div>
    {@render issue(field)}
    {#if hint}<Field.Description class="text-[13px]" id={field + "-hint"}>
        {hint}
      </Field.Description>{/if}
  </Field.Field>
{/snippet}

{#snippet choices(
  field: "vatStatus" | "numberFormat",
  label: string,
  items: typeof vatChoices | typeof numberChoices
)}
  {#if ready}
    <RadioGroup.Root
      name={field}
      aria-label={label}
      class="gap-2.5 @min-[36rem]/panel:grid-cols-3"
      value={draft[field]}
      onValueChange={(value) => {
        if (field === "vatStatus") draft.vatStatus = value as SupplierSettings["vatStatus"];
        else draft.numberFormat = value as SupplierSettings["numberFormat"];
      }}
    >
      {#each items as item (item.value)}
        <Field.Label
          for={item.value}
          class="has-data-checked:border-primary has-data-checked:ring-primary items-stretch has-data-checked:bg-background has-data-checked:ring-1"
        >
          <Field.Field orientation="horizontal" class="gap-2">
            <RadioGroup.Item id={item.value} value={item.value} />
            <Field.Content>
              <Field.Title>{item.label}</Field.Title>
              <Field.Description class="text-[13px]">{item.hint}</Field.Description>
            </Field.Content>
          </Field.Field>
        </Field.Label>
      {/each}
    </RadioGroup.Root>
  {:else}
    <NativeSelect.Root aria-label={label} name={field} class="w-full">
      {#each items as item (item.value)}
        <NativeSelect.Option value={item.value} selected={draft[field] === item.value}>
          {item.label}
        </NativeSelect.Option>
      {/each}
    </NativeSelect.Root>
  {/if}
{/snippet}

{#snippet legend(title: string, details: string)}
  <Field.Legend class="mb-0 font-semibold">{title}</Field.Legend>
  <Field.Description class="mb-4">{details}</Field.Description>
{/snippet}

{#snippet integer(field: "nextNumber" | "dueDays", label: string, min: number, limit: number)}
  <Field.Field class="max-w-56 gap-1.5" data-invalid={!!errors[field]}>
    <Field.Label for={field}>{label}</Field.Label>
    <Input
      class="max-md:h-11"
      type="number"
      inputmode="numeric"
      id={field}
      name={field}
      {min}
      max={limit}
      step={1}
      required
      value={Number.isFinite(draft[field]) ? draft[field] : ""}
      oninput={(event) => (draft[field] = event.currentTarget.valueAsNumber)}
      aria-invalid={!!errors[field]}
      aria-describedby={errors[field] ? field + "-error" : undefined}
    />
    {@render issue(field)}
  </Field.Field>
{/snippet}

<form
  method="POST"
  action={"?/saveSettings&business=" + encodeURIComponent(draft.organizationId) + "&view=" + view}
  onsubmit={submit}
  class="grid min-w-0 gap-6 [&_:is(input,textarea,button)]:scroll-my-24"
  novalidate
>
  <input type="hidden" name="organizationId" value={draft.organizationId} />
  <input type="hidden" name="version" value={draft.version} />
  {#if view === "bank"}
    <div>
      <h2 class="text-lg font-semibold tracking-tight">Banka a platby</h2>
      <p class="text-sm text-muted-foreground">Kam vám mají klienti posílat platby.</p>
    </div>
    <Field.Set class="gap-0">
      {@render legend("Bankovní účet", "Hlavní účet pro platby v českých korunách.")}
      <div class="grid gap-4 rounded-xl border p-4">
        <div class="flex items-center gap-3">
          <div class="bg-secondary grid size-10 shrink-0 place-items-center rounded-lg">
            <Landmark class="size-5" />
          </div>
          <div>
            <h3 class="font-medium">Účet na fakturách</h3>
            <p class="text-[13px] text-muted-foreground">Změna se projeví na nových dokladech.</p>
          </div>
        </div>
        {@render textField(
          "bankAccount",
          "Číslo účtu a kód banky",
          "123456789/0100",
          "Máte-li předčíslí, oddělte ho pomlčkou."
        )}
      </div>
    </Field.Set>
  {:else}
    <div>
      <h2 class="text-lg font-semibold tracking-tight">Fakturační profil</h2>
      <p class="text-sm text-muted-foreground">Údaje dodavatele, DPH a číslování faktur.</p>
    </div>
    <Field.Set class="gap-0">
      {@render legend("Fakturační údaje", "Na faktuře se zobrazí jako údaje dodavatele.")}
      <Field.Group class="gap-4">
        {@render textField("ico", "IČO", "8 číslic")}
        {@render textField("name", "Jméno a příjmení nebo název firmy")}
        {@render textField(
          "subtitle",
          "Podnázev pod jménem",
          undefined,
          "Nepovinný krátký popis vaší činnosti."
        )}
        <div
          class="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 @min-[32rem]/panel:grid-cols-[2fr_1fr_1.4fr]"
        >
          <div class="col-span-full @min-[32rem]/panel:col-span-1">
            {@render textField("street", "Ulice a číslo")}
          </div>
          {@render textField("postalCode", "PSČ")}
          {@render textField("city", "Obec")}
        </div>
        {@render textField("registry", "Zápis v rejstříku", "Např. živnostenský rejstřík")}
        <div class="grid gap-4 @min-[28rem]/panel:grid-cols-2">
          {@render textField("email", "E-mail na faktuře")}
          {@render textField("phone", "Telefon na faktuře")}
        </div>
      </Field.Group>
    </Field.Set>
    <Separator />
    <Field.Set class="gap-0">
      {@render legend("DPH", "Vyberte režim pro nové faktury.")}
      <Field.Group class="gap-4">
        {@render choices("vatStatus", "Režim DPH", vatChoices)}
        <div class="max-w-sm">
          {@render textField(
            "dic",
            draft.vatStatus === "nonpayer" ? "DIČ (nepovinné)" : "DIČ",
            "CZ…"
          )}
        </div>
        <Field.Description class="text-[13px]">
          Změna neovlivní už vystavené faktury.
        </Field.Description>
      </Field.Group>
    </Field.Set>
    <Separator />
    <Field.Set id="numbering" class="scroll-mt-36 gap-0">
      {@render legend(
        "Číslování faktur",
        "Číslo dostane faktura až při vystavení. Koncepty číslo nemají."
      )}
      <Field.Group class="gap-4">
        {@render choices("numberFormat", "Formát čísla faktury", numberChoices)}
        {#if draft.numberFormat === "custom" || !ready}
          {@render textField("numberPrefix", "Předpona vlastní řady", "FA-")}
        {/if}
        <div
          class="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted px-4 py-3"
        >
          <div>
            <p class="text-sm">
              Další faktura dostane číslo <strong class="font-semibold tabular-nums">
                {errors.nextNumber || errors.numberPrefix ? "—" : next}
              </strong>
            </p>
            <p class="text-[13px] text-muted-foreground">Každý nový rok začíná řada od 001.</p>
          </div>
          {#if ready}
            <Button
              variant="outline"
              aria-expanded={editingNumber}
              aria-controls="sequence"
              disabled={!!errors.nextNumber}
              onclick={() => (editingNumber = !editingNumber)}
            >
              {editingNumber ? "Skrýt" : "Pokračovat od jiného čísla"}
            </Button>
          {/if}
        </div>
        <div id="sequence" hidden={ready && !editingNumber}>
          {@render integer("nextNumber", "Další pořadové číslo", 1, 999999)}
        </div>
        <Field.Field orientation="horizontal" class="justify-between">
          <Field.Content>
            <Field.Label for="variableSymbol">Variabilní symbol podle čísla faktury</Field.Label>
            <Field.Description class="text-[13px]">
              {!draft.variableSymbol
                ? "Variabilní symbol se nebude odvozovat z čísla faktury."
                : errors.nextNumber
                  ? "Pro platby použijeme rok a pořadí."
                  : "Pro další fakturu bude variabilní symbol " +
                    year +
                    String(draft.nextNumber).padStart(3, "0") +
                    "."}
            </Field.Description>
          </Field.Content>
          {#if ready}
            <Switch id="variableSymbol" bind:checked={draft.variableSymbol} />
          {:else}
            <NativeSelect.Root id="variableSymbol" name="variableSymbol">
              <NativeSelect.Option value="yes" selected={draft.variableSymbol}>
                Ano
              </NativeSelect.Option>
              <NativeSelect.Option value="no" selected={!draft.variableSymbol}>
                Ne
              </NativeSelect.Option>
            </NativeSelect.Root>
          {/if}
        </Field.Field>
      </Field.Group>
    </Field.Set>
    <Separator />
    <Field.Set class="gap-0">
      <Field.Legend class="mb-4 font-semibold">Výchozí hodnoty</Field.Legend>
      <Field.Group class="gap-4">
        {#if ready}
          <Field.Field class="gap-1.5">
            <Field.Title id="due-label">Splatnost</Field.Title>
            <ToggleGroup.Root
              type="single"
              aria-labelledby="due-label"
              class="bg-secondary w-full max-w-sm rounded-lg p-1"
              spacing={1}
              value={customDays ? "custom" : String(draft.dueDays)}
              onValueChange={(value) => {
                if (!value) return;
                customDays = value === "custom";
                if (!customDays) draft.dueDays = Number(value);
              }}
            >
              {#each duePresets as days}
                <ToggleGroup.Item
                  class="h-8 flex-1 px-1 data-[state=on]:bg-background data-[state=on]:shadow-xs"
                  value={String(days)}
                >
                  {days} dní
                </ToggleGroup.Item>
              {/each}
              <ToggleGroup.Item
                class="h-8 flex-1 px-1 data-[state=on]:bg-background data-[state=on]:shadow-xs"
                value="custom"
              >
                Vlastní
              </ToggleGroup.Item>
            </ToggleGroup.Root>
          </Field.Field>
        {/if}
        {#if !ready || customDays}
          {@render integer("dueDays", "Splatnost ve dnech", 0, 365)}
        {/if}
        <Field.Field class="gap-1.5" data-invalid={!!errors.emailTemplate}>
          <Field.Label for="emailTemplate">Text e-mailu s fakturou</Field.Label>
          <Textarea
            id="emailTemplate"
            name="emailTemplate"
            bind:value={draft.emailTemplate}
            maxlength={5000}
            class="min-h-28"
            aria-describedby="email-hint"
            placeholder={"Dobrý den, v příloze posílám fakturu {číslo} na {částka} se splatností {splatnost}."}
          />
          <Field.Description class="text-[13px]" id="email-hint">
            Do textu můžete vložit proměnné {"{číslo}"}, {"{částka}"} a {"{splatnost}"}.
          </Field.Description>
          {@render issue("emailTemplate")}
        </Field.Field>
      </Field.Group>
    </Field.Set>
  {/if}
  {#if !ready || editor.dirty || editor.pending || editor.savedAt}
    <div
      class="sticky bottom-0 z-5 flex flex-wrap items-center justify-end gap-2 border-t bg-background py-3 pb-[max(.75rem,env(safe-area-inset-bottom))]"
    >
      {#if ready}
        <span
          role="status"
          class={[
            "mr-auto flex items-center gap-1.5 text-sm text-muted-foreground",
            editor.dirty && "@max-[28rem]/panel:sr-only",
          ]}
        >
          {#if editor.pending}
            Ukládám změny…
          {:else if editor.dirty}
            Neuložené změny
          {:else if editor.savedAt}
            <Check class="size-4" /> Uloženo v {editor.savedAt}
          {/if}
        </span>
        {#if editor.dirty}
          <Button
            type="button"
            class="max-md:h-11"
            variant="ghost"
            disabled={!!editor.pending}
            onclick={discard}
          >
            Zrušit změny
          </Button>
        {/if}
      {/if}
      <Button
        type="submit"
        class="max-md:h-11"
        disabled={ready &&
          (!editor.dirty || !!editor.pending || (!!editor.problem && editor.problem !== "network"))}
      >
        {editor.pending
          ? "Ukládám…"
          : editor.problem === "network"
            ? "Zkusit znovu"
            : "Uložit změny"}
      </Button>
    </div>
  {/if}
</form>
