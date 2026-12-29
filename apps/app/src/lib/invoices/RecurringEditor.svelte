<script lang="ts">
  import { tick, untrack } from "svelte";
  import { goto } from "$app/navigation";
  import {
    ArrowLeft,
    CalendarDays,
    ChevronDown,
    CircleAlert,
    Eye,
    LoaderCircle,
    Repeat2,
  } from "@lucide/svelte";
  import {
    calculateDraftTotals,
    copyCustomer,
    totalsByVatRate,
    type InvoiceInput,
  } from "@cinkbot/core/invoice";
  import {
    expandRecurring,
    firstOnOrAfter,
    followingDate,
    offsetDate,
    previousMonthEnd,
    recurringInterval,
    recurringWrite,
    scheduleDate,
    type Interval,
  } from "@cinkbot/core/recurring";
  import * as Alert from "@cinkbot/ui/alert";
  import UnsavedChanges from "../components/UnsavedChanges.svelte";
  import { Button } from "@cinkbot/ui/button";
  import * as Card from "@cinkbot/ui/card";
  import * as Field from "@cinkbot/ui/field";
  import { Input } from "@cinkbot/ui/input";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import { Separator } from "@cinkbot/ui/separator";
  import { Switch } from "@cinkbot/ui/switch";
  import DatePicker from "../components/DatePicker.svelte";
  import { getInvoiceBankAccounts, getInvoiceDefaults } from "../invoices.remote.ts";
  import { recurringHref, viewHref } from "../navigation.ts";
  import { onResume } from "../refresh.svelte.ts";
  import type { RecurringEditorData } from "../recurring.ts";
  import { saveRecurring } from "../recurring.remote.ts";
  import { getWorkspace, type WorkspaceData } from "../workspace.ts";
  import AddRecipientEmail from "./AddRecipientEmail.svelte";
  import ConfirmRecurringEmail from "./ConfirmRecurringEmail.svelte";
  import DueTerm from "./DueTerm.svelte";
  import Fields from "./Fields.svelte";
  import SupplierNotice from "./SupplierNotice.svelte";
  import { date, money, wrapAmount } from "./format.ts";
  import { emptyLine, isBlankLine } from "./line.ts";
  import { editorPanel, reserveFooter } from "./footer.ts";
  import { showPdf } from "./print.ts";
  import { deliveryProblem, recurringClock } from "./recurring.ts";

  let {
    profile,
    editor,
  }: {
    profile: WorkspaceData["profile"];
    editor: RecurringEditorData;
  } = $props();

  const workspace = getWorkspace();
  const {
    id,
    version,
    template,
    copy,
    today,
    defaultUnit,
    mailAvailable,
    draft: initial,
  } = untrack(() => editor);
  const editing = copy ? null : template;
  const paused = editing?.status === "paused";
  const title = editing
    ? "Upravit pravidelnou fakturu"
    : copy
      ? "Kopie pravidelné faktury"
      : "Nová pravidelná faktura";
  const detail = $derived(recurringHref(profile.slug, id));
  const accounts = $derived(getInvoiceBankAccounts({ organizationId: profile.id }));
  const payer = initial.supplier.fields.vatStatus === "payer";
  const data = structuredClone(initial);
  if (!data.items.length) data.items.push(emptyLine(payer, defaultUnit, id));
  if (!payer) for (const item of data.items) item.vatRate = 0;
  let draft = $state<InvoiceInput>(data);
  const clock = $derived(recurringClock());
  const recipient = $derived(draft.customer?.fields.email ?? "");
  let replyTo = $state(initial.supplier.fields.email);
  // Only new templates suggest delivery. Never enable it on a copy or when
  // editing a saved issue-only template, even if a contact later gets email.
  let choice = $state<boolean | undefined>(template ? !!editing?.sendTime : undefined);
  let sendTime = $state(editing?.sendTime ?? "08:00");
  const missingEmail = $derived(!mailAvailable || !replyTo || (!!draft.customer && !recipient));
  const sending = $derived(choice ?? !missingEmail);
  const timeError = $derived(sending && !recurringWrite.shape.sendTime.safeParse(sendTime).success);
  let confirming = $state(false);

  onResume(async () => {
    if (replyTo || !mailAvailable || profile.role !== "owner") return;
    try {
      const request = getInvoiceDefaults({ organizationId: profile.id });
      if (request.ready || request.error) await request.refresh();
      replyTo = (await request).draft.supplier.fields.email;
    } catch {
      // Keep issue-only mode available if the profile could not be refreshed.
    }
  });
  let name = $state(
    copy && template ? ("Kopie – " + template.name).slice(0, 120) : (template?.name ?? "")
  );

  const periods = [
    { label: "7 dní", unit: "days", every: 7 },
    { label: "14 dní", unit: "days", every: 14 },
    { label: "Měsíčně", unit: "months", every: 1 },
    { label: "Čtvrtletně", unit: "months", every: 3 },
    { label: "Pololetně", unit: "months", every: 6 },
    { label: "Ročně", unit: "months", every: 12 },
  ] as const;
  const defaults = template?.interval ?? periods[2];
  const preset = periods.find((p) => p.unit === defaults.unit && p.every === defaults.every);
  let period = $state<string>(preset?.label ?? "custom");
  let customUnit = $state<Interval["unit"]>(defaults.unit);
  let customEvery = $state<number>(defaults.every);
  const selected = $derived(periods.find((p) => p.label === period));
  const unit = $derived(selected?.unit ?? customUnit);
  const every = $derived(selected?.every ?? customEvery);
  const maximum = $derived(unit === "days" ? 3650 : 120);
  let monthEnd = $state(template?.interval.monthEnd ?? false);
  let previousMonthTax = $state(payer && !!template?.previousMonthTax);
  let dueDays = $state<number | undefined>(
    template?.dueDays ?? (Date.parse(initial.dueDate) - Date.parse(initial.issueDate)) / 86_400_000
  );

  const minimum =
    editing?.lastDate && editing.lastDate >= today ? offsetDate(editing.lastDate, 1) : today;
  const dateLabel = editing ? "Další vystavení" : "Kdy začít";
  let nextDate = $state(
    editing && paused
      ? firstOnOrAfter(editing.nextDate, editing.interval, minimum)
      : editing && editing.nextDate >= minimum
        ? editing.nextDate
        : minimum
  );
  let endDate = $state(editing?.endDate ?? "");
  const interval = $derived(
    recurringInterval(nextDate, unit, every, unit === "months" && monthEnd, editing)
  );

  const nameError = $derived(!name.trim());
  const periodError = $derived(!Number.isInteger(every) || every < 1 || every > maximum);
  const dateError = $derived(
    !recurringWrite.shape.nextDate.safeParse(nextDate).success
      ? "Zadejte platné datum."
      : nextDate < minimum || nextDate < clock.day
        ? "Zvolte datum od " + date(minimum > clock.day ? minimum : clock.day) + "."
        : ""
  );
  const first = $derived(dateError || periodError ? "" : scheduleDate(nextDate, interval));
  const immediate = $derived(
    !paused && first === clock.day && (!sending || sendTime <= clock.time)
  );
  const endError = $derived(
    endDate && !recurringWrite.shape.endDate.safeParse(endDate).success
      ? "Zadejte platné datum nebo pole nechte prázdné."
      : endDate && first && endDate < first
        ? "Konec nesmí předcházet vystavení " + date(first) + "."
        : ""
  );
  const dueError = $derived(
    dueDays === undefined || !recurringWrite.shape.dueDays.safeParse(dueDays).success
      ? "Zadejte celý počet dní od 0 do 365."
      : first && Date.parse(first) + dueDays * 86_400_000 > Date.parse("9999-12-31")
        ? "Zadejte kratší splatnost."
        : ""
  );
  const dates = $derived.by(() => {
    if (!first || endError) return [];
    const result = [first];
    while (result.length < 3) {
      try {
        const next = followingDate(result[result.length - 1], interval);
        if (endDate && next > endDate) break;
        result.push(next);
      } catch {
        // The next occurrence can fall beyond the last supported calendar year.
        break;
      }
    }
    return result;
  });
  const totals = $derived.by(() => {
    try {
      return calculateDraftTotals(draft.items);
    } catch {
      return null;
    }
  });
  const values = $derived({
    organizationId: profile.id,
    id,
    version,
    name,
    nextDate,
    sendTime: sending ? sendTime : null,
    ...(sending && recipient && { expectedRecipient: recipient }),
    unit,
    every,
    dueDays,
    previousMonthTax,
    monthEnd: interval.monthEnd,
    endDate: endDate || null,
    customerId: draft.customer?.sourceId ?? "",
    paymentMethod: draft.paymentMethod,
    bankAccountOverride: draft.bankAccountOverride ?? null,
    items: draft.items.filter((item) => !isBlankLine(item, defaultUnit)),
    intro: draft.intro,
    note: draft.note,
    orderNumber: draft.orderNumber,
  });
  const baseline = untrack(() => JSON.stringify(values));
  const dirty = $derived(JSON.stringify(values) !== baseline);
  let fields: Fields;
  let root: HTMLDivElement;
  let action = $state<"preview" | "save" | null>(null);
  const pending = $derived(action !== null);
  let submitted = $state(false);
  let problem = $state("");
  let leaving = $state(false);

  async function focus(selector: string) {
    await tick();
    const target = root?.querySelector<HTMLElement>(selector);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
  }

  function report(message: string) {
    problem = message;
    void focus("#recurring-error");
  }

  async function submit(intent: "preview" | "save", confirmed = false) {
    if (pending || workspace.departing) return;
    submitted = true;
    problem = "";
    if (!fields.validate(true) || nameError || dateError || periodError || endError || dueError) {
      void focus('[aria-invalid="true"]');
      return;
    }
    if (intent === "save" && sending && (missingEmail || timeError)) {
      void focus(missingEmail ? "#recurring-send" : "#recurring-time");
      return;
    }
    // Reviewing the document should work even without a complete email setup.
    const input = recurringWrite.safeParse(
      intent === "preview" ? { ...values, sendTime: null, expectedRecipient: undefined } : values
    );
    if (!input.success || !totals) {
      report("Zkontrolujte položky a celkovou částku na faktuře.");
      return;
    }
    const account = values.bankAccountOverride;
    const available = accounts.error ? undefined : accounts.current;
    if (
      account &&
      available &&
      account !== available.bankAccount &&
      !available.additionalBankAccounts.includes(account)
    ) {
      report("Vybraný bankovní účet už v profilu není. Vyberte jiný účet.");
      fields.editAccount();
      return;
    }
    if (intent === "save" && !confirmed && sending && !paused) {
      // Recheck the clock at the click, including when a sleeping tab just resumed.
      const now = recurringClock();
      if (
        (first === now.day && sendTime <= now.time) ||
        (editing?.sendTime && editing.customerId !== values.customerId)
      ) {
        confirming = true;
        return;
      }
    }
    action = intent;
    try {
      if (intent === "preview") {
        const failure = await showPdf(profile.slug, { recurring: input.data });
        if (failure) report(failure);
        return;
      }
      const result = await saveRecurring(input.data);
      if (!result.ok) {
        const delivery = deliveryProblem(result.issues);
        if (delivery) {
          report(
            result.issues?.some(
              (issue) => issue.field === "expectedRecipient" || issue.field === "customerId"
            )
              ? delivery + " Vyberte odběratele znovu."
              : delivery
          );
          return;
        }
        report(
          {
            conflict: "Šablona se mezitím změnila. Zkontrolujte uloženou verzi.",
            access_denied: sending
              ? "Potřebujete oprávnění spravovat pravidelné faktury i odesílat faktury e-mailem."
              : "K úpravě pravidelných faktur už nemáte oprávnění.",
            not_found: "Šablona nebo odběratel už nejsou dostupní. Zkontrolujte výběr.",
            invalid_input: "Zkontrolujte fakturační údaje, termíny, účet a položky šablony.",
            duplicate: "Zkontrolujte číselnou řadu a uložené pravidelné faktury.",
            rate_limited: "Příliš mnoho požadavků. Zkuste to později.",
          }[result.reason]
        );
        return;
      }
      leaving = true;
    } catch {
      report(
        intent === "preview"
          ? "Náhled PDF se nepodařilo vytvořit. Zkuste to znovu."
          : "Uložení se nepodařilo ověřit. Zkontrolujte připojení a seznam pravidelných faktur."
      );
      return;
    } finally {
      if (!leaving) action = null;
    }
    await goto(detail, { replace: true, refreshAll: true });
  }
</script>

<svelte:head><title>{title} · {profile.name} · Cinkbot</title></svelte:head>
<noscript>Pro úpravu pravidelné faktury zapněte JavaScript.</noscript>

<header class="mb-4 sm:mb-6">
  <div class="mb-1 flex items-center justify-between gap-2">
    <Button
      href={editing ? detail : viewHref(profile.slug, "recurring")}
      variant="ghost"
      size="sm"
      class="-ml-2 text-muted-foreground max-md:h-11"
    >
      <ArrowLeft />{editing ? "Detail pravidelné faktury" : "Pravidelné faktury"}
    </Button>
    <p
      class="flex items-center gap-2 text-right text-[13px] text-muted-foreground max-sm:text-xs"
      role="status"
    >
      {#if dirty}<span class="bg-primary size-1.5 shrink-0 rounded-full"></span>Neuložené změny{/if}
    </p>
  </div>
  <h1 class="text-2xl font-semibold tracking-tight">{title}</h1>
</header>

{#snippet recurring()}
  <Field.Field class="min-w-0 gap-2" data-invalid={submitted && !!dateError}>
    <Field.Label for="recurring-next">{dateLabel}</Field.Label>
    <DatePicker
      id="recurring-next"
      label={dateLabel}
      disabled={pending}
      bind:value={nextDate}
      invalid={submitted && !!dateError}
      describedBy={submitted && dateError ? "recurring-next-error" : undefined}
    />
    {#if submitted && dateError}
      <Field.Error id="recurring-next-error">{dateError}</Field.Error>
    {/if}
    {#if editing}
      <Field.Description class="text-[13px]">
        Začátek <time datetime={editing.startDate}>{date(editing.startDate)}</time>
      </Field.Description>
    {/if}
  </Field.Field>

  <Field.Field class="min-w-0 gap-2">
    <Field.Label for="recurring-period">Perioda</Field.Label>
    <NativeSelect.Root
      id="recurring-period"
      class="w-full max-md:[&_select]:h-11"
      bind:value={period}
    >
      {#each periods as option (option.label)}
        <NativeSelect.Option value={option.label}>{option.label}</NativeSelect.Option>
      {/each}
      <NativeSelect.Option value="custom">Jiná…</NativeSelect.Option>
    </NativeSelect.Root>
  </Field.Field>

  <Field.Field
    class="min-w-0 gap-2 @max-xl/editor:col-span-full"
    data-invalid={submitted && !!endError}
  >
    <Field.Label for="recurring-end">Kdy skončit</Field.Label>
    <DatePicker
      id="recurring-end"
      label="Kdy skončit"
      disabled={pending}
      bind:value={endDate}
      invalid={submitted && !!endError}
      describedBy="recurring-end-hint"
    />
    {#if submitted && endError}
      <Field.Error id="recurring-end-hint">{endError}</Field.Error>
    {:else}
      <Field.Description id="recurring-end-hint" class="text-[13px]">
        {endDate ? "Včetně tohoto dne" : "Bez omezení"}
      </Field.Description>
    {/if}
  </Field.Field>

  {#if period === "custom"}
    <Field.Field class="col-span-full min-w-0 gap-2" data-invalid={submitted && periodError}>
      <Field.Label for="recurring-every">Interval opakování</Field.Label>
      <div class="grid max-w-xs grid-cols-2 gap-2">
        <Input
          id="recurring-every"
          type="number"
          inputmode="numeric"
          min={1}
          max={maximum}
          step={1}
          class="max-md:h-11"
          bind:value={customEvery}
          aria-invalid={submitted && periodError}
          aria-describedby={submitted && periodError ? "recurring-period-error" : undefined}
        />
        <NativeSelect.Root
          aria-label="Jednotka opakování"
          class="w-full max-md:[&_select]:h-11"
          bind:value={customUnit}
        >
          <NativeSelect.Option value="days">Dny</NativeSelect.Option>
          <NativeSelect.Option value="months">Měsíce</NativeSelect.Option>
        </NativeSelect.Root>
      </div>
      {#if submitted && periodError}
        <Field.Error id="recurring-period-error">Zadejte celé číslo od 1 do {maximum}.</Field.Error>
      {/if}
    </Field.Field>
  {/if}

  {#if unit === "months" || payer}
    <div class="col-span-full grid gap-3">
      {#if unit === "months"}
        <Field.Field orientation="horizontal" class="min-h-7">
          <Switch
            class="max-md:after:-inset-y-3"
            id="recurring-month-end"
            disabled={pending}
            bind:checked={monthEnd}
          />
          <Field.Label for="recurring-month-end">Vystavovat poslední den v měsíci</Field.Label>
        </Field.Field>
      {/if}
      {#if payer}
        <Field.Field orientation="horizontal" class="min-h-7">
          <Switch
            class="max-md:after:-inset-y-3"
            id="recurring-tax"
            disabled={pending}
            bind:checked={previousMonthTax}
          />
          <Field.Label for="recurring-tax" class="flex-wrap gap-x-2 gap-y-0.5">
            DUZP na konci předchozího měsíce
            {#if first && previousMonthTax}<span class="font-normal text-muted-foreground">
                {date(previousMonthEnd(first))}
              </span>{/if}
          </Field.Label>
        </Field.Field>
      {/if}
    </div>
  {/if}

  <div
    class="col-span-full grid min-w-0 items-start gap-x-5 gap-y-3 rounded-lg border p-3 @md/editor:grid-cols-[minmax(0,1fr)_auto]"
  >
    <div class="grid min-w-0 gap-1">
      <Field.Field orientation="horizontal" class="min-h-7">
        <Switch
          id="recurring-send"
          class="max-md:after:-inset-y-3"
          disabled={pending || (missingEmail && !sending)}
          aria-describedby="recurring-send-info"
          aria-invalid={submitted && sending && missingEmail}
          checked={sending}
          onCheckedChange={(enabled) => (choice = enabled)}
        />
        <Field.Label for="recurring-send">Odesílat PDF e-mailem</Field.Label>
      </Field.Field>
      <div
        id="recurring-send-info"
        role="status"
        class={[
          "text-[13px] leading-relaxed wrap-anywhere",
          missingEmail && sending ? "text-destructive" : "text-muted-foreground",
        ]}
      >
        {#if !mailAvailable}
          Odesílání e-mailů není na serveru nastavené.
        {:else if !replyTo}
          {#if profile.role === "owner"}
            Doplňte e-mail pro odpovědi ve
            <a
              class="font-medium underline underline-offset-2"
              href={viewHref(profile.slug, "supplier")}
              target="_blank"
              rel="noopener"
            >
              fakturačním profilu<span class="sr-only"> (otevře se v nové kartě)</span>
            </a>.
          {:else}
            Požádejte vlastníka profilu o doplnění e-mailu pro odpovědi.
          {/if}
        {:else if draft.customer && !recipient}
          Odběratel nemá e-mail.
          {#key draft.customer.sourceId}
            <AddRecipientEmail
              organizationId={profile.id}
              customerId={draft.customer.sourceId}
              onsaved={(saved) => {
                if (!pending && draft.customer?.sourceId === saved.id) {
                  draft.customer = copyCustomer(profile.id, saved);
                  void focus("#recurring-send");
                }
              }}
            />
          {/key}
        {:else if sending}
          Při vystavení použijeme e-mailovou šablonu pro faktury a aktuální adresu z kontaktu.
        {:else}
          Faktury se automaticky vystaví bez odeslání.
        {/if}
        {#if missingEmail && sending}
          Vypnutím odesílání můžete pokračovat.{/if}
      </div>
    </div>
    {#if sending}
      <Field.Field class="min-w-0 gap-1.5" data-invalid={submitted && timeError}>
        <Field.Label for="recurring-time">Čas odeslání</Field.Label>
        <div class="flex flex-wrap items-center gap-2">
          <Input
            id="recurring-time"
            type="time"
            required
            class="w-32 max-w-full tabular-nums max-md:h-11"
            bind:value={sendTime}
            aria-invalid={submitted && timeError}
            aria-describedby={submitted && timeError
              ? "recurring-time-error recurring-zone"
              : "recurring-zone"}
          />
          <span id="recurring-zone" class="text-[13px] text-muted-foreground">Praha</span>
        </div>
        {#if submitted && timeError}
          <Field.Error id="recurring-time-error">Zadejte čas odeslání.</Field.Error>
        {/if}
      </Field.Field>
    {/if}
  </div>

  <div
    role="status"
    class="col-span-full flex items-start gap-2 rounded-lg bg-muted/50 px-3 py-2.5 text-[13px]"
  >
    <CalendarDays class="mt-0.5 size-4 shrink-0 text-muted-foreground" />
    {#if dates.length}
      <div class="flex flex-wrap gap-x-3 gap-y-1 tabular-nums">
        <span class="text-muted-foreground">
          {dates.length > 1 ? "Nejbližší termíny" : "Termín vystavení"}
        </span>
        {#each dates as day (day)}
          <time class="font-medium whitespace-nowrap" datetime={day}>{date(day)}</time>
        {/each}
      </div>
    {:else}
      <span class="text-muted-foreground">Pro náhled termínů zkontrolujte data a periodu.</span>
    {/if}
  </div>

  <DueTerm
    days={dueDays}
    max={365}
    dueDate={first && !dueError && dueDays !== undefined ? offsetDate(first, dueDays) : ""}
    error={submitted ? dueError : ""}
    onchange={(value) => (dueDays = value)}
  />
{/snippet}

{#snippet itemHelp()}
  <details class="group -mt-2 text-[13px]">
    <summary
      class="focus-visible:ring-ring/50 flex min-h-8 w-fit items-center gap-1.5 rounded-sm text-muted-foreground focus-visible:ring-3 focus-visible:outline-none max-md:min-h-11"
    >
      <ChevronDown class="size-4 shrink-0 group-open:rotate-180" />
      Jak do textu faktury doplnit měsíc nebo datum?
    </summary>
    <div class="mt-1 grid gap-2 rounded-lg bg-muted/50 p-3">
      <p>
        Do úvodního textu, názvu či popisu položky nebo do poznámky napište značku. Cinkbot ji při
        vystavení nahradí podle data faktury.
      </p>
      <dl class="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-1">
        {#each ["{mesic}", "{rok}", "{obdobi}", "{minule_obdobi}", "{datum}"] as token}
          <dt><code class="select-all">{token}</code></dt>
          <dd class="text-muted-foreground">{expandRecurring(token, first || today)}</dd>
        {/each}
      </dl>
    </div>
  </details>
{/snippet}

<div
  data-invoice-editor
  inert={workspace.departing}
  bind:this={root}
  class="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-8 xl:gap-10 noscript:hidden"
>
  <div class="grid min-w-0 gap-6">
    {#if problem}
      <Alert.Root id="recurring-error" tabindex={-1} variant="destructive">
        <CircleAlert />
        <Alert.Title>{problem}</Alert.Title>
        <Alert.Description>
          <a
            href={editing ? detail : viewHref(profile.slug, "recurring")}
            target="_blank"
            rel="noopener"
          >
            {editing ? "Otevřít uloženou verzi" : "Otevřít pravidelné faktury v nové kartě"}
          </a>
        </Alert.Description>
      </Alert.Root>
    {/if}
    {#if editing?.status === "blocked"}
      <Alert.Root>
        <CircleAlert />
        <Alert.Title>Uložením šablony obnovíte vystavování</Alert.Title>
        {#if editing.problem}<Alert.Description>{editing.problem}</Alert.Description>{/if}
      </Alert.Root>
    {/if}
    {#if template?.customerArchived && !draft.customer && editing?.status !== "blocked"}
      <Alert.Root>
        <CircleAlert />
        <Alert.Title>Původní odběratel je v archivu. Vyberte jiný kontakt.</Alert.Title>
      </Alert.Root>
    {/if}
    {#if template && template.payer !== payer}
      <Alert.Root>
        <CircleAlert />
        <Alert.Title>Změnil se režim DPH</Alert.Title>
        <Alert.Description>
          {payer
            ? "U každé položky zkontrolujte sazbu DPH."
            : "Dodavatel už není plátce DPH. Položky se uloží bez DPH. Zkontrolujte ceny."}
        </Alert.Description>
      </Alert.Root>
    {/if}
    <Field.Field class="min-w-0 gap-2" data-invalid={submitted && nameError}>
      <Field.Label for="recurring-name">Název šablony</Field.Label>
      <Input
        id="recurring-name"
        placeholder="Např. Roční hosting"
        maxlength={120}
        class="max-md:h-11"
        bind:value={name}
        aria-invalid={submitted && nameError}
        aria-describedby={submitted && nameError ? "recurring-name-error" : undefined}
        disabled={pending}
      />
      {#if submitted && nameError}
        <Field.Error id="recurring-name-error">Vyplňte název šablony.</Field.Error>
      {/if}
    </Field.Field>
    <Fields
      {defaultUnit}
      {accounts}
      {profile}
      {recurring}
      {itemHelp}
      issued={null}
      bind:draft
      bind:this={fields}
      disabled={pending}
    />
  </div>
  <aside
    aria-label="Souhrn pravidelné faktury"
    class="min-w-0 lg:sticky lg:top-[calc(var(--header-height)+1.5rem)]"
  >
    <Card.Root size="sm">
      <Card.Content class="grid gap-1.5">
        <h2 class="text-xs text-muted-foreground">Vystavuje</h2>
        <p class="font-semibold wrap-anywhere">{draft.supplier.fields.name}</p>
        <SupplierNotice {profile} {draft} issued />
        <p class="text-[13px] leading-relaxed text-muted-foreground">
          Při vystavení se použijí aktuální údaje dodavatele a odběratele. Ceny zůstanou podle
          šablony.
        </p>
      </Card.Content>
      <Separator class="max-lg:hidden" />
      {#if totals && payer}
        <Card.Content>
          <dl
            class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 wrap-anywhere tabular-nums [&>dd]:text-right [&>dt]:text-muted-foreground"
          >
            <dt>Bez DPH</dt>
            <dd>{wrapAmount(money(totals.netHalere))}</dd>
            {#each totalsByVatRate(draft.items) as group}
              <dt>DPH {group.rate} %</dt>
              <dd>{wrapAmount(money(group.vatHalere))}</dd>
            {/each}
          </dl>
        </Card.Content>
      {/if}
      <Card.Content
        {@attach reserveFooter}
        data-invoice-actions
        class={[
          editorPanel,
          "max-lg:@container/actions sm:max-lg:grid-cols-[minmax(0,1fr)_auto] sm:max-lg:gap-x-5",
        ]}
      >
        <div
          class="min-w-0 wrap-anywhere max-lg:flex max-lg:flex-wrap max-lg:items-baseline max-lg:justify-between max-lg:gap-x-2"
        >
          <p class="text-xs text-muted-foreground">Celkem za jednu fakturu</p>
          <p
            class="text-xl font-semibold tracking-tight text-balance tabular-nums lg:mt-1 lg:text-3xl"
          >
            {totals ? wrapAmount(money(totals.grossHalere)) : "—"}
          </p>
        </div>
        <p role="status" class="min-w-0 text-[13px] wrap-anywhere">
          {#if sending && (timeError || missingEmail)}
            Zkontrolujte odesílání e-mailem.
          {:else if paused}
            Šablona zůstane pozastavená.
          {:else if immediate && dates.length}
            <strong>
              {sending ? "První PDF odešleme hned." : "Fakturu vystavíme hned bez odeslání."}
            </strong>
          {:else if dates.length}
            {editing ? "Další" : "První"} fakturu {sending ? "odešleme" : "vystavíme"}
            <strong>{date(dates[0])}{sending ? " v " + sendTime : ""}</strong>{sending
              ? "."
              : " bez odeslání."}
          {:else}
            Zkontrolujte termín vystavení.
          {/if}
          {#if sending && recipient}
            <span class="block text-muted-foreground">
              Příjemce <strong class="font-medium text-foreground">{recipient}</strong>
            </span>
          {/if}
        </p>
        <div
          class="grid grid-cols-[auto_minmax(0,1fr)] gap-2 sm:max-lg:col-start-2 sm:max-lg:row-span-2 sm:max-lg:row-start-1 sm:max-lg:grid-cols-[auto_auto] sm:max-lg:self-center lg:grid-cols-1"
        >
          <Button
            variant="outline"
            class="max-lg:h-auto max-lg:min-h-11 @max-[22rem]/actions:w-11 @max-[22rem]/actions:px-0"
            title="Náhled PDF"
            disabled={pending}
            aria-busy={action === "preview"}
            onclick={() => submit("preview")}
          >
            {#if action === "preview"}
              <LoaderCircle class="animate-spin motion-reduce:animate-none" />
            {:else}
              <Eye />
            {/if}
            <span class="@max-[22rem]/actions:sr-only">Náhled PDF</span>
          </Button>
          <Button
            size="lg"
            class="h-auto min-h-11 wrap-anywhere whitespace-normal max-sm:px-1 @max-3xs/actions:text-xs"
            disabled={pending}
            onclick={() => submit("save")}
          >
            <Repeat2 class="@max-[24rem]/actions:hidden" />
            {#if action === "save"}
              Ukládám…
            {:else if sending && !paused}
              {immediate
                ? "Vystavit a odeslat PDF"
                : editing
                  ? "Uložit a odesílat PDF"
                  : "Naplánovat odesílání"}
            {:else}
              {editing ? "Uložit změny" : "Vytvořit pravidelnou fakturu"}
            {/if}
          </Button>
        </div>
      </Card.Content>
    </Card.Root>
  </aside>
</div>

<ConfirmRecurringEmail
  bind:open={confirming}
  {immediate}
  {recipient}
  onconfirm={() => submit("save", true)}
/>

<UnsavedChanges
  dirty={!leaving && !workspace.departing && dirty}
  busy={!leaving && action === "save"}
  description="V šabloně máte neuložené změny. Pokud odejdete, přijdete o ně."
/>
