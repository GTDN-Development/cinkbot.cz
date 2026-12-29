<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { goto } from "$app/navigation";
  import {
    Check,
    ChevronDown,
    CircleAlert,
    ExternalLink,
    History,
    Landmark,
    LoaderCircle,
    Plus,
    Star,
    Trash2,
  } from "@lucide/svelte";
  import { Button } from "@cinkbot/ui/button";
  import * as Field from "@cinkbot/ui/field";
  import * as RadioGroup from "@cinkbot/ui/radio-group";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import * as ToggleGroup from "@cinkbot/ui/toggle-group";
  import { Switch } from "@cinkbot/ui/switch";
  import { Separator } from "@cinkbot/ui/separator";
  import { Input } from "@cinkbot/ui/input";
  import { Textarea } from "@cinkbot/ui/textarea";
  import {
    continueInvoiceSeries,
    formatInvoiceNumber,
    formatVariableSymbol,
    type SupplierSettings,
  } from "@cinkbot/core/supplier";
  import EmailTemplates from "./EmailTemplates.svelte";
  import Appearance from "../invoices/Appearance.svelte";
  import { showPdf } from "../invoices/print.ts";
  import { setAccountLabel, setDefaultBankAccount } from "../supplier-form.ts";
  import { accountLabel } from "../account-label.ts";
  import type { SupplierEditor } from "./editor.svelte.ts";
  import { viewHref, type SupplierView } from "../navigation.ts";
  import InvoiceImageField from "./InvoiceImageField.svelte";
  import BusinessProfile from "./BusinessProfile.svelte";
  import VatImpact from "./VatImpact.svelte";
  import SupplierField, { fieldLengths, type TextField } from "./SupplierField.svelte";

  let {
    editor,
    view,
    fromAddress,
    slug,
    bankMatching,
    connectedAccounts,
    savedLabels,
    onAccountsSaved,
  }: {
    editor: SupplierEditor;
    view: SupplierView;
    bankMatching: boolean;
    connectedAccounts?: string[];
    savedLabels?: Record<string, string>;
    onAccountsSaved?: () => void;
    fromAddress: string;
    slug: string;
  } = $props();
  const draft = $derived(editor.draft);
  const savedAccounts = $derived.by(() => {
    const value = editor.validation.value;
    return value && [value.bankAccount, ...value.additionalBankAccounts];
  });
  const removedConnections = $derived.by(() => {
    const accounts = savedAccounts;
    if (!connectedAccounts?.length || !editor.dirty || !accounts) return [];
    return connectedAccounts
      .filter((account) => !accounts.includes(account))
      .map((account) => accountLabel(account, savedLabels));
  });
  const year = $derived(draft.seriesYear);
  function imagePreview(change: string | null | undefined, path: string, id?: string | null) {
    if (change !== undefined) return change;
    return id ? viewHref(slug, "appearance") + "/" + path + "/" + id : null;
  }
  const logo = $derived(imagePreview(editor.images.logo, "logo", draft.appearance.logoId));
  const stamp = $derived(imagePreview(editor.images.stamp, "razitko", draft.appearance.stampId));
  const errors = $derived(editor.validation.errors);
  const next = $derived(formatInvoiceNumber(draft, year));
  const invalidNumber = $derived(
    !!(errors.nextNumber || errors.numberPrefix || errors.numberSeparator || errors.numberDigits)
  );
  // The saved counter is capped at the last number even after it has been issued.
  const atSeriesLimit = $derived(!invalidNumber && draft.nextNumber === 999999);
  let lastNumber = $state("");
  let continuing = $state(false);
  const continuation = $derived(continueInvoiceSeries(lastNumber, year));
  const seriesError = $derived(
    !lastNumber.trim()
      ? ""
      : !continuation
        ? `Zadejte číslo s rokem ${year} a pořadím 1 až 999 998, nebo nastavte řadu ručně.`
        : continuation.nextNumber < editor.minimumNumber
          ? `V Cinkbotu už řada pokračuje od ${editor.minimumNumber}. Číslo nelze snížit.`
          : ""
  );
  async function applySeries() {
    if (!continuation || seriesError) return;
    Object.assign(draft, continuation);
    editingNumber = true;
    lastNumber = "";
    continuing = false;
    await tick();
    document.getElementById("nextNumber")?.focus();
  }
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
  // The server marks the selected options. Leave selects unbound on the
  // first render so Svelte picks up changes made while scripts were loading.
  let ready = $state(false);
  let customDays = $state(untrack(() => !duePresets.includes(draft.dueDays)));
  let editingNumber = $state(false);
  let submitted = $state(false);
  let previewing = $state(false);
  let previewError = $state("");
  const previewInput = $derived({ appearance: draft.appearance, ...editor.imageChanges });
  onMount(() => {
    ready = true;
  });

  // The save bar appears on the first edit and can cover a field near the bottom edge.
  $effect(() => {
    if (!editor.dirty) return;
    const active = document.activeElement;
    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
      active.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  });

  async function preview() {
    if (previewing || !!editor.readingImage || editor.pending) return;
    const input = previewInput;
    previewing = true;
    previewError = "";
    try {
      const error = await showPdf(slug, input);
      if (previewInput === input) previewError = error ?? "";
    } catch {
      if (previewInput === input)
        previewError = "Náhled PDF se nepodařilo otevřít. Zkuste to znovu.";
    } finally {
      previewing = false;
    }
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (editor.aresPending) return;
    const form = event.currentTarget as HTMLFormElement;
    if (!editor.validation.value || editor.addressProblem) {
      submitted = true;
      await tick();
      form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    submitted = false;
    editor.save();
    if (!editor.pending) return;
    await editor.pending;
    await tick();
    if (!form.isConnected) return;
    if (editor.problem) document.querySelector<HTMLElement>("[data-save-error]")?.focus();
    else if (editor.addressProblem)
      form.querySelector<HTMLInputElement>("#profile-address")?.focus();
    else if (view === "supplier" && editor.savedAddress !== slug) {
      await goto(viewHref(editor.savedAddress, "supplier"), { replace: true, refreshAll: true });
    } else if (view === "bank") onAccountsSaved?.();
    else if (editor.vatChanged && !editor.dirty)
      form.querySelector("#dopad-dph")?.scrollIntoView({ block: "nearest" });
  }

  async function addAccount() {
    let index = draft.additionalBankAccounts.findIndex((account) => !account.trim());
    if (index === -1) {
      submitted = false;
      index = draft.additionalBankAccounts.push("") - 1;
    }
    await tick();
    document.getElementById("account-" + index)?.focus();
  }

  async function removeAccount(index: number) {
    draft.additionalBankAccounts.splice(index, 1);
    await tick();
    (
      document.getElementById("account-" + index) ?? document.getElementById("add-account")
    )?.focus();
  }

  async function changeDefault(index: number) {
    setDefaultBankAccount(draft, index);
    await tick();
    document.getElementById("bankAccount")?.focus();
  }

  function discard() {
    editor.discard();
    previewError = "";
    submitted = false;
    customDays = !duePresets.includes(editor.draft.dueDays);
    editingNumber = false;
    continuing = false;
    lastNumber = "";
  }
</script>

{#snippet issue(field: keyof SupplierSettings)}
  {#if errors[field]}
    <Field.Error id={field + "-error"}>{errors[field]}</Field.Error>
  {/if}
{/snippet}

{#snippet textField(field: TextField, label: string, placeholder?: string, hint?: string)}
  <SupplierField {editor} {field} {label} {placeholder} {hint} error={errors[field]} />
{/snippet}

{#snippet accountName(id: string, label: string, index: number, disabled = false)}
  {@const account = editor.validation.labelKeys[index] ?? ""}
  {@const error = editor.validation.labelErrors[account]}
  <Field.Field class="min-w-0 gap-1.5" data-invalid={!!error}>
    <Field.Label for={id}>{label} (nepovinné)</Field.Label>
    <Input
      {id}
      name="bankAccountLabels"
      maxlength={40}
      autocomplete="off"
      placeholder={index ? "Např. E-shop" : "Např. Hlavní účet"}
      class="max-md:h-11"
      disabled={ready && (!account || disabled)}
      value={draft.bankAccountLabels?.[account] ?? ""}
      oninput={(event) => setAccountLabel(draft, account, event.currentTarget.value)}
      aria-invalid={!!error}
      aria-describedby={error ? id + "-error" : "account-name-hint"}
    />
    {#if error}<Field.Error id={id + "-error"}>{error}</Field.Error>{/if}
    {#if index === 0}
      <Field.Description id="account-name-hint" class="text-[13px]">
        Název uvidí jen váš tým v aplikaci.
      </Field.Description>
    {/if}
  </Field.Field>
{/snippet}

{#snippet choices(
  field: "vatStatus" | "numberFormat",
  label: string,
  items: typeof vatChoices | typeof numberChoices
)}
  <RadioGroup.Root
    name={ready ? field : undefined}
    disabled={!ready}
    aria-label={label}
    class="gap-2.5 @min-[36rem]/panel:grid-cols-3 noscript:hidden"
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
          <RadioGroup.Item
            id={item.value}
            value={item.value}
            aria-labelledby={item.value + "-label"}
            aria-describedby={item.value + "-hint"}
          />
          <Field.Content>
            <Field.Title id={item.value + "-label"}>{item.label}</Field.Title>
            <Field.Description id={item.value + "-hint"} class="text-[13px]">
              {item.hint}
            </Field.Description>
          </Field.Content>
        </Field.Field>
      </Field.Label>
    {/each}
  </RadioGroup.Root>
  {#if !ready}
    <NativeSelect.Root aria-label={label} name={field} class="hidden w-full noscript:block">
      {#each items as item (item.value)}
        <NativeSelect.Option value={item.value} selected={draft[field] === item.value}>
          {item.label}
        </NativeSelect.Option>
      {/each}
    </NativeSelect.Root>
  {/if}
{/snippet}

{#snippet integer(field: "nextNumber" | "dueDays", label: string, min: number, limit: number)}
  <Field.Field class="gap-1.5 @min-[28rem]/panel:max-w-56" data-invalid={!!errors[field]}>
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
  action="?/saveSettings"
  enctype={view === "appearance" || view === "supplier" ? "multipart/form-data" : undefined}
  onsubmit={submit}
  inert={!!editor.pending && editor.addressChanged}
  aria-busy={!!editor.pending}
  class="grid min-w-0 gap-5 @min-[32rem]/panel:gap-6"
  novalidate
>
  <input type="hidden" name="organizationId" value={draft.organizationId} />
  <input type="hidden" name="version" value={draft.version} />
  <input type="hidden" name="seriesYear" value={year} />
  {#if view === "appearance"}
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-52 flex-1">
        <h2 class="text-lg font-semibold tracking-tight @max-[48rem]/section:sr-only">
          Vzhled faktur
        </h2>
        <p class="text-sm text-muted-foreground">Vzhled se změní jen u nových faktur.</p>
      </div>
      <Button
        type="button"
        variant="outline"
        class="max-md:h-11 @max-[28rem]/panel:w-full noscript:hidden"
        aria-busy={previewing}
        disabled={!ready || previewing || !!editor.readingImage || !!editor.pending}
        onclick={preview}
      >
        {#if previewing}
          Připravuji PDF…<LoaderCircle
            aria-hidden="true"
            class="animate-spin motion-reduce:animate-none"
          />
        {:else}
          Náhled PDF<ExternalLink />
        {/if}
      </Button>
      {#if previewError}<Field.Error class="w-full">{previewError}</Field.Error>{/if}
    </div>
    <Appearance
      {logo}
      {stamp}
      {ready}
      value={draft.appearance}
      savedAppearance={editor.savedAppearance}
      account={draft.bankAccount}
      bankAccountLabels={draft.bankAccountLabels}
      bankHref={viewHref(slug, "bank")}
      onchange={(appearance) => {
        previewError = "";
        draft.appearance = appearance;
      }}
    />
    {#key draft}
      <div class="grid min-w-0 items-start gap-5 @min-[34rem]/panel:grid-cols-2">
        <InvoiceImageField
          kind="logo"
          {editor}
          preview={logo}
          {ready}
          onchange={() => (previewError = "")}
        />
        <InvoiceImageField
          kind="stamp"
          {editor}
          preview={stamp}
          {ready}
          onchange={() => (previewError = "")}
        />
        <p id="image-format" class="col-span-full -mt-2 text-[13px] text-muted-foreground">
          PNG, JPG, WebP nebo SVG do 2 MB. Doporučený rozměr 840 × 280 px.
        </p>
      </div>
    {/key}
  {:else if view === "bank"}
    <div
      class={[
        "flex flex-wrap items-center justify-between gap-3",
        !bankMatching && "@max-[48rem]/section:sr-only",
      ]}
    >
      <h2 class="text-lg font-semibold tracking-tight @max-[48rem]/section:sr-only">
        Banka a platby
      </h2>
      {#if bankMatching}
        <Button
          variant="outline"
          class="max-md:h-11 @max-[28rem]/panel:w-full"
          href={viewHref(slug, "matching")}
        >
          <History />Historie plateb
        </Button>
      {/if}
    </div>
    <Field.Set class="min-w-0 gap-4">
      <Field.Legend class="sr-only">Bankovní účty v českých korunách</Field.Legend>
      <div class="grid min-w-0 gap-4 rounded-xl border p-4">
        <div class="flex items-center gap-3">
          <div class="bg-secondary grid size-10 shrink-0 place-items-center rounded-lg">
            <Landmark class="size-5" />
          </div>
          <div>
            <h3 class="font-medium">Výchozí účet v Kč</h3>
            <p class="text-[13px] text-muted-foreground">Předvyplní se na nových fakturách.</p>
          </div>
        </div>
        <div class="grid min-w-0 items-start gap-3 @min-[32rem]/panel:grid-cols-2">
          {@render textField(
            "bankAccount",
            "Číslo účtu a kód banky",
            "123456796/0100",
            "Máte-li předčíslí, oddělte ho pomlčkou."
          )}
          {@render accountName("bankAccount-label", "Název účtu", 0, !!errors.bankAccount)}
        </div>
      </div>
      {#each draft.additionalBankAccounts as account, index (index)}
        {@const id = "account-" + index}
        {@const error =
          submitted || account.trim() || !ready
            ? editor.validation.accountErrors[index]
            : undefined}
        <div
          class="grid min-w-0 items-start gap-3 rounded-xl border p-4 @min-[32rem]/panel:grid-cols-2"
        >
          <Field.Field class="min-w-0 gap-1.5" data-invalid={!!error}>
            <Field.Label for={id}>Další účet {index + 1}</Field.Label>
            <Input
              {id}
              name="additionalBankAccounts"
              maxlength={fieldLengths.bankAccount}
              autocomplete="off"
              placeholder="123456796/0100"
              class="tabular-nums max-md:h-11"
              bind:value={draft.additionalBankAccounts[index]}
              aria-invalid={!!error}
              aria-describedby={error ? id + "-error" : undefined}
            />
            {#if error}<Field.Error id={id + "-error"}>{error}</Field.Error>{/if}
          </Field.Field>
          {@render accountName(id + "-label", "Název účtu " + (index + 1), index + 1, !!error)}
          <div
            class="col-span-full flex min-w-0 flex-wrap items-center justify-between gap-2 noscript:hidden"
          >
            <Button
              type="button"
              variant="outline"
              class="h-auto min-h-9 whitespace-normal text-foreground max-md:h-11 max-sm:flex-1"
              disabled={!ready || !account.trim() || !!error}
              onclick={() => changeDefault(index)}
            >
              <Star />Nastavit jako výchozí
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              class="hover:text-destructive text-muted-foreground max-md:size-11 noscript:hidden"
              disabled={!ready}
              aria-label={"Odebrat účet " + (index + 1)}
              title="Odebrat účet"
              onclick={() => removeAccount(index)}
            >
              <Trash2 />
            </Button>
          </div>
        </div>
      {/each}
      <Button
        id="add-account"
        variant="outline"
        type="button"
        class="w-fit max-md:h-11 @max-[28rem]/panel:w-full noscript:hidden"
        disabled={!ready}
        onclick={addAccount}
      >
        <Plus /> Přidat účet
      </Button>
      {#if !ready}
        <div class="hidden min-w-0 items-start gap-3 @min-[32rem]/panel:grid-cols-2 noscript:grid">
          <Field.Field class="gap-1.5">
            <Field.Label for="newBankAccount">Přidat účet (nepovinné)</Field.Label>
            <Input
              id="newBankAccount"
              name="newBankAccount"
              maxlength={fieldLengths.bankAccount}
              placeholder="123456796/0100"
              autocomplete="off"
            />
            <Field.Description>
              Další účet odeberete vymazáním jeho čísla a uložením změn.
            </Field.Description>
          </Field.Field>
          {@render accountName(
            "newBankAccount-label",
            "Název nového účtu",
            draft.additionalBankAccounts.length + 1
          )}
        </div>
        <Field.Field class="hidden gap-1.5 noscript:flex">
          <Field.Label for="defaultBankAccount">Výchozí účet po uložení</Field.Label>
          <NativeSelect.Root
            id="defaultBankAccount"
            name="defaultBankAccount"
            class="w-full max-md:[&_select]:h-11"
          >
            <NativeSelect.Option value="">Ponechat výchozí účet</NativeSelect.Option>
            {#each draft.additionalBankAccounts as number, index (index)}
              <NativeSelect.Option value={String(index)}>
                {accountLabel(number, draft.bankAccountLabels) || "Další účet " + (index + 1)}
              </NativeSelect.Option>
            {/each}
            <NativeSelect.Option value={String(draft.additionalBankAccounts.length)}>
              Nově přidaný účet
            </NativeSelect.Option>
          </NativeSelect.Root>
        </Field.Field>
      {/if}
    </Field.Set>
    {#if savedAccounts?.some((account, index) => account !== (index ? draft.additionalBankAccounts[index - 1] : draft.bankAccount).trim())}
      <p class="text-sm text-muted-foreground" role="status">
        Úvodní nuly číslo účtu nemění. Ponecháme původní zápis.
      </p>
    {/if}
    {#if removedConnections.length}
      <div
        role="alert"
        class="flex gap-2 rounded-lg border p-3 text-sm text-amber-800 dark:text-amber-200"
      >
        <CircleAlert class="mt-0.5 size-4 shrink-0" />
        <p class="min-w-0 wrap-anywhere">
          Uložením změn vypnete příjem avíz pro <strong>{removedConnections.join(", ")}</strong>
          a smažete uložený zůstatek. Historie plateb zůstane zachovaná.
        </p>
      </div>
    {/if}
  {:else if view === "supplier"}
    <div id="dodavatel" tabindex="-1" data-settings-section>
      <h2 class="text-lg font-semibold tracking-tight">Fakturační údaje</h2>
    </div>
    <Field.Set class="gap-0">
      <Field.Legend class="sr-only">Údaje dodavatele</Field.Legend>
      <Field.Group class="grid items-start gap-5 @min-[34rem]/panel:grid-cols-2">
        {@render textField("ico", "IČO", "8 číslic")}
        {@render textField("name", "Jméno a příjmení nebo název firmy")}
        {@render textField("subtitle", "Podnázev (nepovinné)", "Krátký popis činnosti")}
        {@render textField("registry", "Zápis v rejstříku", "Např. živnostenský rejstřík")}
        {@render textField("street", "Ulice a číslo")}
        <div class="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3">
          {@render textField("postalCode", "PSČ")}
          {@render textField("city", "Obec")}
        </div>
        {@render textField("email", "E-mail na faktuře")}
        {@render textField("phone", "Telefon na faktuře")}
      </Field.Group>
    </Field.Set>
    <Separator class="my-1" />
    <Field.Set id="dph" tabindex={-1} data-settings-section class="gap-0">
      <Field.Legend class="mb-4 font-semibold tracking-tight data-[variant=legend]:text-lg">
        Režim DPH
      </Field.Legend>
      <Field.Group class="gap-5">
        {@render choices("vatStatus", "Režim DPH", vatChoices)}
        {#if draft.vatStatus !== editor.savedVatStatus || editor.vatChanged}
          <VatImpact
            organizationId={draft.organizationId}
            vatStatus={draft.vatStatus}
            {slug}
            saved={draft.vatStatus === editor.savedVatStatus}
          />
        {:else}
          <Field.Description class="text-[13px]">
            Změna platí jen pro nové faktury.
            <span class="hidden noscript:inline">
              Při změně plátcovství zkontrolujte i pravidelné faktury.
            </span>
          </Field.Description>
        {/if}
        <div
          class="@min-[34rem]/panel:grid @min-[34rem]/panel:grid-cols-2 @min-[34rem]/panel:gap-5"
        >
          {@render textField(
            "dic",
            draft.vatStatus === "nonpayer" ? "DIČ (nepovinné)" : "DIČ",
            "CZ…"
          )}
        </div>
      </Field.Group>
    </Field.Set>
    {#if editor.profile}
      <Separator class="my-1" />
      <BusinessProfile {editor} profile={editor.profile()} />
    {/if}
  {:else if view === "defaults"}
    <div id="vychozi" tabindex="-1" data-settings-section>
      <h2 class="text-lg font-semibold tracking-tight">Výchozí hodnoty</h2>
      <p class="text-sm text-muted-foreground">Na každé nové faktuře je můžete změnit.</p>
    </div>
    <Field.Set class="gap-0">
      <Field.Legend class="sr-only">Výchozí hodnoty pro nové faktury</Field.Legend>
      <Field.Group class="gap-5">
        <Field.Field class="gap-1.5 noscript:hidden">
          <Field.Title id="due-label">Splatnost</Field.Title>
          <ToggleGroup.Root
            type="single"
            disabled={!ready}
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
                class="h-8 flex-1 px-1 data-[state=on]:bg-background data-[state=on]:shadow-xs max-md:h-11"
                value={String(days)}
              >
                {days} dní
              </ToggleGroup.Item>
            {/each}
            <ToggleGroup.Item
              class="h-8 flex-1 px-1 data-[state=on]:bg-background data-[state=on]:shadow-xs max-md:h-11"
              value="custom"
            >
              Vlastní
            </ToggleGroup.Item>
          </ToggleGroup.Root>
        </Field.Field>
        {#if customDays}
          {@render integer("dueDays", "Splatnost ve dnech", 0, 365)}
        {:else if !ready}
          <div class="hidden noscript:block">
            {@render integer("dueDays", "Splatnost ve dnech", 0, 365)}
          </div>
        {/if}
        <div class="grid min-w-0 items-start gap-4 @min-[28rem]/panel:grid-cols-2">
          <Field.Field class="min-w-0 gap-1.5">
            <Field.Label for="defaultPaymentMethod">Způsob úhrady</Field.Label>
            <NativeSelect.Root
              id="defaultPaymentMethod"
              name="defaultPaymentMethod"
              class="w-full max-md:[&_select]:h-11"
              bind:value={
                () => (ready ? draft.defaultPaymentMethod : undefined),
                (value) => (draft.defaultPaymentMethod = value === "cash" ? "cash" : "bank")
              }
            >
              <NativeSelect.Option value="bank" selected={draft.defaultPaymentMethod === "bank"}>
                Převodem na účet
              </NativeSelect.Option>
              <NativeSelect.Option value="cash" selected={draft.defaultPaymentMethod === "cash"}>
                Hotově
              </NativeSelect.Option>
            </NativeSelect.Root>
            {@render issue("defaultPaymentMethod")}
          </Field.Field>
          {@render textField(
            "defaultUnit",
            "Výchozí jednotka",
            "např. hod",
            "Položky z ceníku si ponechají vlastní jednotku."
          )}
        </div>
        <Field.Field class="min-w-0 gap-1.5" data-invalid={!!errors.defaultIntro}>
          <Field.Label for="defaultIntro">Úvodní text nad položkami</Field.Label>
          <Textarea
            id="defaultIntro"
            name="defaultIntro"
            bind:value={draft.defaultIntro}
            maxlength={1000}
            class="min-h-16"
            placeholder="Fakturujeme vám za poskytnuté služby."
            aria-invalid={!!errors.defaultIntro}
          />
          {@render issue("defaultIntro")}
        </Field.Field>
      </Field.Group>
    </Field.Set>
    <Separator class="my-1" />
    <div id="cislovani" tabindex="-1" data-settings-section>
      <h2 class="text-lg font-semibold tracking-tight">Číslování faktur</h2>
      <p class="text-sm text-muted-foreground">Číslo přidělíme až při vystavení faktury.</p>
    </div>
    <Field.Set id="numbering" class="gap-0">
      <Field.Legend class="sr-only">Číselná řada a variabilní symbol</Field.Legend>
      <Field.Group class="gap-5">
        <details class="group/series noscript:hidden" bind:open={continuing}>
          <summary
            class="flex w-fit cursor-pointer list-none items-center gap-1.5 text-sm font-medium hover:underline max-md:min-h-11 [&::-webkit-details-marker]:hidden"
          >
            Navázat na poslední fakturu
            <ChevronDown class="size-4 group-open/series:rotate-180" />
          </summary>
          <Field.Field class="mt-3 min-w-0 gap-1.5">
            <Field.Label for="lastNumber">Číslo poslední vystavené faktury</Field.Label>
            <div class="flex min-w-0 flex-wrap gap-2">
              <Input
                id="lastNumber"
                class="min-w-40 flex-1 max-md:h-11"
                maxlength={128}
                autocomplete="off"
                placeholder={"FB" + year + "0042"}
                bind:value={lastNumber}
                aria-invalid={!!seriesError}
                aria-describedby="series-help"
                onkeydown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void applySeries();
                  }
                }}
              />
              <Button
                type="button"
                class="max-md:h-11"
                variant="outline"
                onclick={applySeries}
                disabled={!continuation || !!seriesError}
              >
                Převzít řadu
              </Button>
            </div>
            {#if seriesError}
              <Field.Error id="series-help">{seriesError}</Field.Error>
            {:else}
              <Field.Description
                class="text-[13px] wrap-anywhere"
                id="series-help"
                aria-live="polite"
              >
                {#if continuation}
                  Další číslo bude <strong>{formatInvoiceNumber(continuation, year)}</strong>. Po
                  převzetí můžete řadu ještě upravit.
                {:else}
                  Zkopírujte číslo z původního programu včetně předpony, roku a nul.
                {/if}
              </Field.Description>
            {/if}
          </Field.Field>
        </details>
        {@render choices("numberFormat", "Formát čísla faktury", numberChoices)}
        <div
          class={[
            "grid min-w-0 items-start gap-4",
            draft.numberFormat === "custom"
              ? "@min-[32rem]/panel:grid-cols-3"
              : "@min-[28rem]/panel:max-w-56",
          ]}
        >
          {#if draft.numberFormat === "custom" || !ready}
            <div class={draft.numberFormat !== "custom" ? "hidden noscript:block" : "min-w-0"}>
              {@render textField("numberPrefix", "Předpona vlastní řady", "FA-")}
            </div>
            <Field.Field
              class={["min-w-0 gap-1.5", draft.numberFormat !== "custom" && "hidden noscript:flex"]}
            >
              <Field.Label for="numberSeparator">Za rokem</Field.Label>
              <NativeSelect.Root
                id="numberSeparator"
                name="numberSeparator"
                class="w-full max-md:[&_select]:h-11"
                bind:value={
                  () => (ready ? draft.numberSeparator : undefined),
                  (value) => {
                    if (value === "-" || value === "" || value === "/" || value === ".")
                      draft.numberSeparator = value;
                  }
                }
              >
                <NativeSelect.Option value="-" selected={draft.numberSeparator === "-"}>
                  Pomlčka
                </NativeSelect.Option>
                <NativeSelect.Option value="" selected={draft.numberSeparator === ""}>
                  Bez oddělovače
                </NativeSelect.Option>
                <NativeSelect.Option value="/" selected={draft.numberSeparator === "/"}>
                  Lomítko
                </NativeSelect.Option>
                <NativeSelect.Option value="." selected={draft.numberSeparator === "."}>
                  Tečka
                </NativeSelect.Option>
              </NativeSelect.Root>
              {@render issue("numberSeparator")}
            </Field.Field>
          {/if}
          <Field.Field class="min-w-0 gap-1.5">
            <Field.Label for="numberDigits">Počet číslic pořadí</Field.Label>
            <NativeSelect.Root
              id="numberDigits"
              name="numberDigits"
              class="w-full max-md:[&_select]:h-11"
              bind:value={
                () => (ready ? String(draft.numberDigits) : undefined),
                (value) => (draft.numberDigits = Number(value))
              }
            >
              {#each [1, 2, 3, 4, 5, 6] as width (width)}
                <NativeSelect.Option value={String(width)} selected={draft.numberDigits === width}>
                  {width} · {"1".padStart(width, "0")}
                </NativeSelect.Option>
              {/each}
            </NativeSelect.Root>
            {@render issue("numberDigits")}
          </Field.Field>
        </div>
        <div
          class="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted px-4 py-3"
        >
          <div class="min-w-0 wrap-anywhere" aria-live="polite">
            {#if atSeriesLimit}
              <p class="text-sm">
                Poslední číslo řady pro rok {year} je
                <strong class="font-semibold tabular-nums">{next}</strong>. Pokud už bylo přidělené,
                řada je vyčerpaná.
              </p>
            {:else}
              <p class="text-sm">
                Další faktura dostane číslo <strong class="font-semibold tabular-nums">
                  {invalidNumber ? "—" : next}
                </strong>
              </p>
            {/if}
            <p class="text-[13px] text-muted-foreground">
              První číslo v roce {year + 1} bude {invalidNumber
                ? "—"
                : formatInvoiceNumber({ ...draft, nextNumber: 1 }, year + 1)}.
            </p>
          </div>
          <Button
            variant="outline"
            class="max-md:h-11 @max-[28rem]/panel:w-full noscript:hidden"
            aria-expanded={editingNumber}
            aria-controls="sequence"
            disabled={!ready || !!errors.nextNumber}
            onclick={() => (editingNumber = !editingNumber)}
          >
            {editingNumber ? "Skrýt" : "Pokračovat od jiného čísla"}
          </Button>
        </div>
        <div
          id="sequence"
          class:hidden={!editingNumber && !errors.nextNumber}
          class="noscript:block"
        >
          {@render integer("nextNumber", "Další pořadové číslo", editor.minimumNumber, 999999)}
        </div>
        <Field.Field orientation="horizontal" class="justify-between">
          <Field.Content>
            <Field.Label for="variableSymbol">Variabilní symbol podle čísla faktury</Field.Label>
            <Field.Description class="text-[13px]">
              {!draft.variableSymbol
                ? "Variabilní symbol se nebude odvozovat z čísla faktury."
                : invalidNumber || atSeriesLimit
                  ? "Pro platby použijeme rok a pořadí."
                  : "Pro další fakturu bude variabilní symbol " +
                    formatVariableSymbol(draft, year) +
                    "."}
            </Field.Description>
          </Field.Content>
          <Switch
            id={ready ? "variableSymbol" : undefined}
            disabled={!ready}
            class="noscript:hidden"
            bind:checked={draft.variableSymbol}
          />
          {#if !ready}
            <NativeSelect.Root
              id="variableSymbol"
              name="variableSymbol"
              class="hidden noscript:block"
            >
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
    <Separator class="my-1" />
    <EmailTemplates {editor} {fromAddress} {ready} />
  {/if}
  {#if !ready || editor.dirty || editor.pending || editor.savedAt}
    <div
      data-settings-actions
      class={[
        "sticky bottom-0 z-5 flex-wrap items-center justify-end gap-2 border-t bg-background py-3 pb-[max(.75rem,env(safe-area-inset-bottom))]",
        ready ? "flex" : "hidden noscript:flex",
      ]}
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
            class="max-md:h-11 @max-[22rem]/panel:px-1.5"
            variant="ghost"
            disabled={!!editor.pending || !!editor.readingImage}
            onclick={discard}
          >
            Zrušit změny
          </Button>
        {/if}
      {/if}
      <Button
        type="submit"
        class={[
          "max-md:h-11 @max-[28rem]/panel:grow @max-[22rem]/panel:px-1.5",
          ready && !editor.dirty && !editor.pending && "@max-[28rem]/panel:hidden",
        ]}
        disabled={ready && !editor.canSave}
      >
        {#if editor.pending}
          <LoaderCircle
            aria-hidden="true"
            class="animate-spin motion-reduce:animate-none"
          />Ukládám…
        {:else}
          {editor.retryable
            ? "Zkusit znovu"
            : view === "supplier"
              ? "Uložit fakturační profil"
              : "Uložit změny"}
        {/if}
      </Button>
    </div>
  {/if}
</form>
