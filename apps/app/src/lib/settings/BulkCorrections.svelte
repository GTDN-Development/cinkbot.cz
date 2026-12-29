<script lang="ts">
  import { onMount, tick } from "svelte";
  import { replaceState } from "$app/navigation";
  import { page } from "$app/state";
  import { CheckCircle2, Files, LoaderCircle, X } from "@lucide/svelte";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Dialog from "@cinkbot/ui/dialog";
  import * as Field from "@cinkbot/ui/field";
  import { Input } from "@cinkbot/ui/input";
  import * as RadioGroup from "@cinkbot/ui/radio-group";
  import { Textarea } from "@cinkbot/ui/textarea";
  import {
    billingDetails,
    billingField,
    bulkPageSize,
    bulkSelection,
    historicalAccount,
    type BillingField,
    type BulkPreview,
  } from "@cinkbot/core/accounting";
  import { invoiceRecord } from "@cinkbot/core/invoice";
  import type { SupplierSettings } from "@cinkbot/core/supplier";
  import { applyCorrections, previewCorrections } from "../accounting.remote.ts";
  import InvoiceTagPicker from "../invoices/InvoiceTagPicker.svelte";
  import { getInvoice } from "../invoices.remote.ts";
  import { invoiceHref } from "../navigation.ts";
  import BillingCorrectionRows from "../invoices/BillingCorrectionRows.svelte";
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
  let open = $state(false);
  let pending = $state(false);
  let problem = $state("");
  let from = $state("");
  let to = $state("");
  let number = $state("");
  let target = $state("");
  let tag = $state("");
  let source = $state("profile");
  let account = $state("");
  let custom = $state<Partial<Record<BillingField, string>>>({});
  let fields = $state<BillingField[]>([]);
  let result = $state.raw<BulkPreview>();
  let selected = $state<string[]>([]);
  let offset = $state(0);
  let completed = $state(0);
  let panel = $state<HTMLDivElement>();
  const eligible = $derived(result?.items.filter((row) => !row.excluded) ?? []);
  const total = $derived(result ? result.invoices + result.credits + result.cancellations : 0);
  const validFrom = $derived(!from || bulkSelection.shape.from.safeParse(from).success);
  const validTo = $derived(!to || bulkSelection.shape.to.safeParse(to).success);
  const backwards = $derived(validFrom && validTo && !!to && from > to);
  const correctingAccount = $derived(source === "account");
  const selection = $derived({
    organizationId: settings.organizationId,
    from: from || null,
    to: to || undefined,
    number: number.trim() || undefined,
    tag: tag || undefined,
    fields: correctingAccount ? ["bankAccount" as const] : fields,
    overrides: correctingAccount
      ? { bankAccount: account }
      : source === "custom"
        ? Object.fromEntries(fields.map((key) => [key, custom[key]]))
        : undefined,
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
      account = "";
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
      toggle(true);
      target = id.data;
      source = "custom";
      void loadSingle();
    }
  });
  async function loadSingle() {
    if (pending || !target) return;
    pending = true;
    problem = "";
    try {
      const request = getInvoice({ organizationId: settings.organizationId, id: target });
      if (request.ready || request.error) await request.refresh();
      const { invoice } = await request;
      if (!invoice.number || invoice.id !== target) throw new Error("Expected the issued invoice");
      number = invoice.number;
      custom = Object.fromEntries(
        billingField.options.map((key) => [
          key,
          fields.includes(key) ? custom[key] : invoice.supplier.fields[key],
        ])
      );
    } catch {
      problem = "Vystavenou fakturu se nepodařilo načíst. Zkuste to znovu.";
    } finally {
      pending = false;
    }
  }
  async function review(start: number) {
    if (pending || !valid || (target && !number)) return;
    problem = "";
    pending = true;
    try {
      const response = await previewCorrections({ ...selection, offset: start });
      if (!response.ok) problem = saveErrors[response.reason];
      else if (
        target &&
        (response.record.items.length !== 1 || response.record.items[0].id !== target)
      ) {
        // A renumbering can give the same number to a different invoice. Never
        // present its details as the one that the user started correcting.
        reset();
        number = "";
        problem =
          "Číslo faktury se mezitím změnilo. Načtěte fakturu znovu a zkontrolujte své úpravy.";
      } else if (response.record.supplierVersion !== settings.version)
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
    if (pending || problem || !result || !selected.length) return;
    pending = true;
    problem = "";
    try {
      const response = await applyCorrections({
        ...selection,
        supplierVersion: result.supplierVersion,
        selected: eligible
          .filter((row) => selected.includes(row.id))
          .map(({ id, version, lockVersion, accountApproval }) => ({
            id,
            version,
            lockVersion,
            accountApproval,
          })),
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

<section
  id="opravy"
  tabindex="-1"
  data-settings-section
  class="flex flex-wrap items-center justify-between gap-4 border-t pt-7 noscript:hidden"
>
  <div class="min-w-52 flex-1">
    <h2 class="text-base font-semibold">Opravy vystavených faktur</h2>
    <p class="mt-1 text-[13px] text-muted-foreground">
      {disabled
        ? "Nejdřív uložte nebo zrušte změny profilu."
        : "Údaje dodavatele na starších fakturách se nezmění automaticky."}
    </p>
  </div>
  <Dialog.Root {open} onOpenChange={toggle}>
    <Dialog.Trigger
      {disabled}
      class={buttonVariants({
        variant: "outline",
        class: "w-fit max-w-full max-md:h-11 @max-[28rem]/panel:w-full",
      })}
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
                  : "V náhledu si vyberete jednu nebo více faktur k opravě."}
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
          {#if pending}<LoaderCircle class="animate-spin motion-reduce:animate-none" />{/if}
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
              <Field.Field class="min-w-0 gap-2">
                <Field.Label for="bulk-tag">Štítek</Field.Label>
                <InvoiceTagPicker
                  triggerId="bulk-tag"
                  organizationId={settings.organizationId}
                  filter={tag}
                  onfilter={(name) => (tag = name)}
                  refresh={async (previous, next) => {
                    if (previous?.name === tag) tag = next?.name ?? "";
                  }}
                />
              </Field.Field>
            </fieldset>
          {/if}
          <div class="grid min-w-0 gap-2">
            <RadioGroup.Root
              aria-label="Údaje dodavatele"
              bind:value={source}
              class="grid-cols-1 gap-2 sm:grid-cols-3"
              disabled={pending}
            >
              {#each [{ id: "profile", label: "Z profilu" }, { id: "custom", label: "Vlastní údaje" }, { id: "account", label: "Původní účet" }] as choice}
                <label
                  class="has-data-checked:border-primary flex cursor-pointer items-center gap-2 rounded-lg border p-3 text-sm font-medium has-data-checked:bg-muted"
                >
                  <RadioGroup.Item value={choice.id} />
                  {choice.label}
                </label>
              {/each}
            </RadioGroup.Root>
            <p class="text-sm text-muted-foreground">
              {correctingAccount
                ? "Účet lze opravit jen na plně uhrazených fakturách s platbou převodem a bez přeplatku. Účet v profilu i záznamy úhrad zůstanou beze změny."
                : target && source === "custom"
                  ? "Zaškrtněte údaje a upravte je přímo na této faktuře. Fakturační profil zůstane beze změny."
                  : source === "custom"
                    ? "Zaškrtněte údaje a upravte je podle původních faktur. Fakturační profil zůstane beze změny."
                    : "Zaškrtnuté údaje převezmeme z uloženého profilu."}
            </p>
          </div>
          {#if correctingAccount}
            {@const invalid = !!account && !historicalAccount.safeParse(account).success}
            <Field.Field class="min-w-0 gap-2">
              <Field.Label for="bulk-account">Číslo účtu na původní faktuře</Field.Label>
              <Input
                id="bulk-account"
                bind:value={account}
                disabled={pending}
                autocomplete="off"
                placeholder="Např. 19-2000145399/0800"
                aria-invalid={invalid}
                aria-describedby={invalid ? "bulk-account-error" : "bulk-account-help"}
                class="max-md:h-11"
              />
              {#if invalid}
                <Field.Error id="bulk-account-error">
                  Zkontrolujte číslo českého účtu včetně předčíslí a kódu banky.
                </Field.Error>
              {/if}
              <p id="bulk-account-help" class="text-sm text-muted-foreground">
                Zadejte účet podle původního dokladu. Nahradí i účet zvolený přímo na faktuře.
              </p>
            </Field.Field>
          {:else}
            <fieldset class="min-w-0" disabled={pending}>
              <legend class="mb-2 text-sm font-medium">
                Které údaje dodavatele chcete opravit?
              </legend>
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
                        aria-describedby={source === "profile"
                          ? "supplier-value-" + key
                          : undefined}
                      />
                      <span class="grid min-w-0 gap-0.5">
                        <span class="font-medium">{fieldLabels[key]}</span>
                        {#if source === "profile"}
                          <span id={"supplier-value-" + key} class="text-xs text-muted-foreground">
                            {settings[key] || "Vymazat údaj"}
                          </span>
                        {/if}
                      </span>
                    </label>
                    {#if editing}
                      {@const invalid = !billingDetails.shape[key].safeParse(custom[key]).success}
                      {@const hint =
                        invalid || !custom[key]?.trim() ? "supplier-hint-" + key : undefined}
                      <div class="grid min-w-0 gap-1 px-3 pb-3">
                        {#if key === "registry"}
                          <Textarea
                            aria-label={fieldLabels[key]}
                            bind:value={custom[key]}
                            aria-invalid={invalid}
                            aria-describedby={hint}
                          />
                        {:else}
                          <Input
                            aria-label={fieldLabels[key]}
                            aria-invalid={invalid}
                            aria-describedby={hint}
                            autocomplete="off"
                            inputmode={key === "ico" || key === "postalCode"
                              ? "numeric"
                              : undefined}
                            class="bg-background max-md:h-11"
                            bind:value={custom[key]}
                          />
                        {/if}
                        {#if invalid}
                          <Field.Error id={hint}>
                            {errors[key] ??
                              (custom[key]?.trim()
                                ? "Zkontrolujte hodnotu."
                                : "Vyplňte tento údaj.")}
                          </Field.Error>
                        {:else if !custom[key]?.trim()}
                          <p id={hint} class="text-xs text-muted-foreground">
                            Tento údaj se vymaže.
                          </p>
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
          {/if}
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
              {correctingAccount
                ? "Ověřte účet podle původní faktury. Nové PDF i případný platební QR kód budou používat opravený účet. Pokud úhradu později zrušíte, účet na faktuře se tím nezmění."
                : target
                  ? "Zkontrolujte změny."
                  : "Vyberte doklady k opravě."} Každá oprava vytvoří novou verzi se stejným číslem. E-mail
              se neodešle.
            </p>
          </div>
          <BillingCorrectionRows
            items={result.items}
            {total}
            {offset}
            {pending}
            {problem}
            {review}
            single={!!target}
            bind:selected
          />
        {/if}
      </div>
      <div class="grid gap-3 border-t p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">
        {#if problem}<p role="alert" class="text-destructive text-sm">{problem}</p>{/if}
        <Dialog.Footer class="flex-row flex-wrap justify-end max-sm:[&>button:last-child]:grow">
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
              <Button class="max-md:h-11" disabled={pending} onclick={() => review(offset)}>
                Nový náhled
              </Button>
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
            {#if target && !number}
              <Button class="max-md:h-11" disabled={pending} onclick={loadSingle}>
                {pending ? "Načítám…" : "Načíst fakturu znovu"}
              </Button>
            {:else}
              <Button class="max-md:h-11" disabled={pending || !valid} onclick={() => review(0)}>
                {#if pending}<LoaderCircle class="animate-spin" />{/if}Náhled změn
              </Button>
            {/if}
          {/if}
        </Dialog.Footer>
      </div>
    </Dialog.Content>
  </Dialog.Root>
  {#if disabled}<p class="text-xs text-muted-foreground">
      Nejdřív uložte nebo zrušte změny v profilu.
    </p>{/if}
</section>
