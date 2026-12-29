<script lang="ts">
  import { tick, untrack, type Snippet } from "svelte";
  import { DragDropProvider, PointerSensor } from "@dnd-kit-svelte/svelte";
  import { RestrictToVerticalAxis } from "@dnd-kit/abstract/modifiers";
  import { Accessibility, defaultPreset } from "@dnd-kit/dom";
  import { arrayMove, move } from "@dnd-kit/helpers";
  import { ChevronDown, Plus, UserPlus } from "@lucide/svelte";
  import type { CatalogItem, Customer } from "@cinkbot/core/directory";
  import { defaultAppearance, type InvoiceAppearance } from "@cinkbot/core/supplier";
  import {
    copyCatalogItem,
    copyCustomer,
    invoiceInput,
    invoiceBankAccount,
    type Invoice,
    type InvoiceInput,
  } from "@cinkbot/core/invoice";
  import { Button } from "@cinkbot/ui/button";
  import * as Field from "@cinkbot/ui/field";
  import { Input } from "@cinkbot/ui/input";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import { Textarea } from "@cinkbot/ui/textarea";
  import CustomerEditor from "../directory/CustomerEditor.svelte";
  import DirectoryPicker from "./DirectoryPicker.svelte";
  import LineRow from "./LineRow.svelte";
  import type { getInvoiceBankAccounts } from "../invoices.remote.ts";
  import { accountLabel } from "../account-label.ts";
  import { viewHref } from "../navigation.ts";
  import type { WorkspaceData } from "../workspace.ts";
  import DatePicker from "../components/DatePicker.svelte";
  import DueTerm from "./DueTerm.svelte";
  import Appearance from "./Appearance.svelte";
  import BankAccount from "./BankAccount.svelte";
  import { checkLine, emptyLine, isBlankLine, lineColumns } from "./line.ts";

  let {
    draft = $bindable(),
    defaultUnit,
    issued,
    disabled,
    profile,
    accounts,
    savedAccount,
    savedAppearance,
    stampOptions,
    recurring,
    itemHelp,
  }: {
    draft: InvoiceInput;
    defaultUnit: string;
    issued: Invoice | null;
    disabled: boolean;
    profile: WorkspaceData["profile"];
    accounts: ReturnType<typeof getInvoiceBankAccounts>;
    savedAccount?: string | null;
    savedAppearance?: InvoiceAppearance;
    stampOptions?: { saved?: string | null; profile?: string | null };
    recurring?: Snippet;
    itemHelp?: Snippet;
  } = $props();

  let root: HTMLFieldSetElement;
  let newCustomer = $state<{ prefill?: { name?: string; ico?: string } }>();
  let showOptions = $state(untrack(() => !!draft.orderNumber || !!draft.bankAccountOverride));
  let submitted = $state(false);
  let issuing = $state(false);
  const account = $derived(invoiceBankAccount(draft));
  const bankAccountLabels = $derived(
    accounts.error ? undefined : accounts.current?.bankAccountLabels
  );
  const supplier = $derived(draft.supplier.fields);
  const vat = $derived(supplier.vatStatus === "payer");
  // Keep the original rates available after edits and on new discount lines.
  const vatRates = $derived([
    ...new Set([
      21,
      12,
      0,
      ...(issued?.importedFrom ? issued.items.map((item) => item.vatRate) : []),
    ]),
  ]);
  const customer = $derived(draft.customer?.fields);
  const customerInfo = $derived(
    customer
      ? [
          [customer.street, [customer.postalCode, customer.city].filter(Boolean).join(" ")]
            .filter(Boolean)
            .join(", "),
          customer.dic && "DIČ " + customer.dic,
          customer.email,
        ]
          .filter(Boolean)
          .join(" · ")
      : ""
  );

  const blank = $derived(draft.items.findIndex((item) => isBlankLine(item, defaultUnit)));
  const noItems = $derived(draft.items.every((item) => isBlankLine(item, defaultUnit)));
  const limit = $derived(draft.items.length >= 100);
  const checks = $derived(
    draft.items.map((item, index) =>
      checkLine(
        item,
        issuing && (!isBlankLine(item, defaultUnit) || (noItems && index === 0)),
        !!issued?.importedFrom
      )
    )
  );

  async function focus(id: string) {
    const origin = document.activeElement;
    await tick();
    // A user may already be typing in another field while the new row renders.
    if (document.activeElement !== origin && document.activeElement !== document.body) return;
    root.querySelector<HTMLElement>("#" + id)?.focus();
  }

  export function editAccount() {
    showOptions = true;
    void focus("invoice-account");
  }

  function select(record: Customer | CatalogItem | null) {
    if (!record) {
      draft.customer = null;
    } else if ("ico" in record) {
      // Templates use the live contact. Individual invoices keep their snapshot.
      if (recurring || draft.customer?.sourceId !== record.id)
        draft.customer = copyCustomer(draft.organizationId, record);
    } else {
      const { sourceId, sourceVersion, fields } = copyCatalogItem(draft.organizationId, record);
      const item = { ...emptyLine(vat, defaultUnit), ...fields, sourceId, sourceVersion };
      if (blank >= 0) draft.items[blank] = item;
      else if (!limit) draft.items.push(item);
    }
  }

  function addItem() {
    const item = emptyLine(vat, defaultUnit);
    draft.items.push(item);
    void focus("line-" + item.id);
  }

  function removeItem(index: number) {
    draft.items.splice(index, 1);
    const next = draft.items[index] ?? draft.items.at(-1);
    void focus(next ? "line-" + next.id : "invoice-add-item");
  }

  // The handle has its own keyboard controls and Czech live announcements.
  const plugins = defaultPreset.plugins.filter((plugin) => plugin !== Accessibility);
  const sensors = [PointerSensor.configure({ activationConstraints: { distance: { value: 5 } } })];
  const modifiers: typeof defaultPreset.modifiers = [
    // @ts-expect-error dnd-kit 0.1 types the shared axis modifier against the abstract manager.
    RestrictToVerticalAxis,
  ];
  let dragging = false;
  let announcement = $state("");

  function reorder(items: InvoiceInput["items"], id: string | number) {
    if (disabled || items === draft.items) return;
    const index = items.findIndex((item) => item.id === id);
    if (index < 0 || draft.items[index].id === id) return;
    draft.items = items;
    announcement = `Položka ${items[index].name} přesunuta na pozici ${index + 1} z ${items.length}.`;
  }

  function moveItem(index: number, offset: -1 | 1) {
    const target = index + offset;
    if (disabled || dragging || !draft.items[target]) return;
    const { id } = draft.items[index];
    reorder(arrayMove(draft.items, index, target), id);
    void focus("line-" + id + "-handle");
  }

  const day = 86_400_000;
  let days = $state(
    untrack(() => {
      const term = (Date.parse(draft.dueDate) - Date.parse(draft.issueDate)) / day;
      return Number.isFinite(term) ? term : undefined;
    })
  );
  const validIssueDate = $derived(
    !!draft.issueDate && invoiceInput.shape.issueDate.safeParse(draft.issueDate).success
  );

  function updateDueDate(term: number | undefined) {
    days = term;
    const time = Date.parse(draft.issueDate) + (term ?? NaN) * day;
    draft.dueDate =
      validIssueDate &&
      term !== undefined &&
      Number.isSafeInteger(term) &&
      term >= 0 &&
      time <= Date.parse("9999-12-31")
        ? new Date(time).toISOString().slice(0, 10)
        : "";
  }

  // Only infer the link on opening the draft. A partially typed issue date
  // can briefly equal a manually chosen tax date without restoring the link.
  let taxDateLinked = untrack(() => !vat || draft.taxDate === draft.issueDate);
  function setIssueDate(value: string) {
    draft.issueDate = value;
    if (validIssueDate && vat && taxDateLinked) draft.taxDate = value;
    updateDueDate(days);
  }

  function setTaxDate(value: string) {
    taxDateLinked = false;
    draft.taxDate = value;
  }

  const customerError = $derived(issuing && !customer);
  const issueError = $derived(submitted && (!!draft.issueDate || issuing) && !validIssueDate);
  const taxError = $derived(
    submitted &&
      vat &&
      ((!draft.taxDate && issuing) || !invoiceInput.shape.taxDate.safeParse(draft.taxDate).success)
  );
  const dueError = $derived(
    !submitted
      ? ""
      : days !== undefined && (!Number.isSafeInteger(days) || days < 0)
        ? "Zadejte nezáporný celý počet dní."
        : days !== undefined && validIssueDate && !draft.dueDate
          ? "Zadejte kratší splatnost."
          : issuing && !draft.dueDate && validIssueDate
            ? "Vyplňte splatnost."
            : ""
  );

  export function validate(issue = false) {
    if (dragging) return false;
    submitted = true;
    issuing = issue;
    if (
      !customerError &&
      (recurring || (!issueError && !taxError && !dueError)) &&
      !(issue && noItems) &&
      !checks.some((check) => check.message)
    )
      return true;

    tick().then(() => {
      const input = root.querySelector<HTMLElement>('[aria-invalid="true"]');
      input?.focus({ preventScroll: true });
      input?.scrollIntoView({ block: "center" });
    });
    return false;
  }
</script>

<fieldset bind:this={root} {disabled} class="@container/editor grid min-w-0 gap-6">
  <Field.Field class="min-w-0 gap-2" data-invalid={customerError}>
    <Field.Label for="invoice-customer">Odběratel</Field.Label>
    <div class="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
      <DirectoryPicker
        organizationId={draft.organizationId}
        customer={draft.customer}
        {disabled}
        invalid={customerError}
        oncreate={(query) => {
          const ico = query.replace(/\s/g, "");
          newCustomer = { prefill: /^\d{8}$/.test(ico) ? { ico } : { name: query } };
        }}
        onselect={select}
      />
      <Button
        id="invoice-new-customer"
        variant="outline"
        class="max-md:h-11 @max-md/editor:size-11 @max-md/editor:px-0"
        title="Nový odběratel"
        onclick={() => (newCustomer = {})}
      >
        <UserPlus /><span class="@max-md/editor:sr-only">Nový odběratel</span>
      </Button>
    </div>
    {#if customerError}
      <Field.Error id="invoice-customer-error">
        Vyberte odběratele nebo přidejte nového.
      </Field.Error>
    {:else if customerInfo}
      <Field.Description class="wrap-anywhere">{customerInfo}</Field.Description>
    {/if}
  </Field.Field>

  <div
    class={[
      "grid min-w-0 gap-4 @min-[21rem]/editor:grid-cols-2",
      vat && !recurring ? "@3xl/editor:grid-cols-4" : "@xl/editor:grid-cols-3",
    ]}
  >
    {#if recurring}
      {@render recurring()}
    {:else}
      <Field.Field class="min-w-0 gap-2" data-invalid={issueError}>
        <Field.Label for="invoice-issued">Datum vystavení</Field.Label>
        <DatePicker
          id="invoice-issued"
          label="Datum vystavení"
          {disabled}
          bind:value={() => draft.issueDate, setIssueDate}
          invalid={issueError}
          describedBy={issueError ? "invoice-issued-error" : undefined}
        />
        {#if issueError}<Field.Error id="invoice-issued-error">
            Zadejte platné datum vystavení.
          </Field.Error>
        {:else if issued && validIssueDate && draft.issueDate.slice(0, 4) !== issued.issueDate.slice(0, 4)}
          <Field.Description class="text-[13px]">
            Změnou roku se číslo faktury ani číselná řada nezmění.
          </Field.Description>
        {/if}
      </Field.Field>
      <DueTerm {days} dueDate={draft.dueDate} error={dueError} onchange={updateDueDate} />
      {#if vat}
        <Field.Field class="min-w-0 gap-2" data-invalid={taxError}>
          <Field.Label for="invoice-tax-date">
            <abbr title="Datum uskutečnění zdanitelného plnění">DUZP</abbr>
          </Field.Label>
          <DatePicker
            id="invoice-tax-date"
            label="Datum zdanitelného plnění"
            {disabled}
            bind:value={() => draft.taxDate, setTaxDate}
            invalid={taxError}
            describedBy={taxError ? "invoice-tax-error" : undefined}
          />
          {#if taxError}<Field.Error id="invoice-tax-error">
              Zadejte platné datum zdanitelného plnění.
            </Field.Error>{/if}
        </Field.Field>
      {/if}
    {/if}
    <Field.Field
      class={[
        "min-w-0 gap-2",
        recurring ? "@xl/editor:col-span-2" : !vat && "@max-xl/editor:col-span-full",
      ]}
    >
      <Field.Label for="invoice-payment">Způsob úhrady</Field.Label>
      <NativeSelect.Root
        id="invoice-payment"
        class="w-full max-md:[&_select]:h-11"
        bind:value={
          () => draft.paymentMethod,
          (value) => {
            draft.paymentMethod = value === "cash" ? "cash" : "bank";
            if (value === "cash") draft.bankAccountOverride = null;
          }
        }
      >
        <NativeSelect.Option value="bank">Převodem na účet</NativeSelect.Option>
        <NativeSelect.Option value="cash">Hotově</NativeSelect.Option>
      </NativeSelect.Root>
      {#if draft.paymentMethod === "bank"}
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
          {#if account}
            <span class="min-w-0 wrap-anywhere text-muted-foreground tabular-nums">
              {accountLabel(account, bankAccountLabels)}
            </span>
          {/if}
          <Button
            variant="link"
            class="h-auto p-0 text-[13px] underline underline-offset-2 max-md:-my-1 max-md:h-11 max-md:px-2"
            title={recurring
              ? "Změnit bankovní účet šablony"
              : "Změnit bankovní účet pro tuto fakturu"}
            aria-expanded={showOptions}
            aria-controls="invoice-options"
            onclick={editAccount}
          >
            {account ? "Změnit" : "Vybrat účet"}
          </Button>
        </div>
      {/if}
    </Field.Field>
  </div>

  <details id="invoice-options" class="group -mt-2 min-w-0" bind:open={showOptions}>
    <summary
      class="focus-visible:ring-ring/50 flex min-h-11 w-fit items-center gap-2 rounded-sm font-medium focus-visible:ring-3 focus-visible:outline-none"
    >
      <ChevronDown class="size-4 text-muted-foreground group-open:rotate-180" />
      Další možnosti
    </summary>
    <div class="mt-2 grid min-w-0 items-start gap-4 @lg/editor:grid-cols-2">
      {#if showOptions && draft.paymentMethod === "bank"}
        <BankAccount
          {accounts}
          {profile}
          historical={!!issued?.importedFrom}
          base={supplier.bankAccount}
          saved={savedAccount}
          bind:override={draft.bankAccountOverride}
        />
      {/if}
      <Field.Field class="min-w-0 gap-2">
        <Field.Label for="invoice-order">Číslo objednávky</Field.Label>
        <Input
          id="invoice-order"
          maxlength={100}
          class="max-md:h-11"
          bind:value={draft.orderNumber}
        />
      </Field.Field>
    </div>
    {#if !recurring}
      <div class="mt-4 grid min-w-0 items-start gap-4 @lg/editor:grid-cols-2">
        {#if issued && !draft.appearance}
          <Field.Field class="col-span-full items-start gap-2">
            <Field.Title>Původní vzhled faktury</Field.Title>
            <Field.Description>
              Tato faktura vznikla před zavedením šablon. Při úpravě se její vzhled zachová.
            </Field.Description>
            <Button
              variant="outline"
              class="max-md:h-11"
              onclick={() => (draft.appearance = { ...defaultAppearance })}
            >
              Vybrat novou šablonu
            </Button>
          </Field.Field>
        {:else}
          <Appearance
            compact
            {savedAppearance}
            {stampOptions}
            value={draft.appearance ?? defaultAppearance}
            {account}
            {bankAccountLabels}
            bankHref={profile.role === "owner" ? viewHref(profile.slug, "bank") : undefined}
            transfer={draft.paymentMethod === "bank"}
            onchange={(appearance) => (draft.appearance = appearance)}
          />
          {#if issued && !issued.appearance}
            <Button
              variant="outline"
              class="max-md:h-11"
              onclick={() => (draft.appearance = undefined)}
            >
              Vrátit původní vzhled
            </Button>
          {/if}
        {/if}
      </div>
    {/if}
  </details>

  <Field.Field class="min-w-0 gap-2">
    <Field.Label for="invoice-intro">Úvodní text nad položkami</Field.Label>
    <Textarea
      id="invoice-intro"
      rows={2}
      maxlength={1000}
      class="min-h-16"
      placeholder="Například za jaké období fakturujete…"
      bind:value={draft.intro}
    />
  </Field.Field>

  <Field.Set class="@container/lines min-w-0 gap-3">
    <Field.Legend variant="label" class="mb-2">Položky</Field.Legend>
    {@render itemHelp?.()}
    {#if draft.items.length}
      <div class="min-w-0 divide-y rounded-lg border">
        <div
          aria-hidden="true"
          class={[
            "hidden gap-2 rounded-t-lg bg-muted/50 px-3 py-2 text-xs font-medium text-muted-foreground @2xl/lines:grid",
            lineColumns(vat),
          ]}
        >
          <span class:pl-8={draft.items.length > 1}>Popis položky</span>
          <span class="pr-2.5 text-right">Počet</span>
          <span class="pl-2.5">Jednotka</span>
          <span class="pr-2.5 text-right">Cena za j.</span>
          {#if vat}<span>DPH</span>{/if}
          <span class="text-right">{vat ? "Bez DPH" : "Celkem"}</span>
        </div>
        <DragDropProvider
          {plugins}
          {sensors}
          {modifiers}
          onDragStart={() => (dragging = true)}
          onDragEnd={(event) => {
            dragging = false;
            const { source } = event.operation;
            if (source && !event.canceled) reorder(move(draft.items, event), source.id);
          }}
        >
          {#each draft.items as item, index (item.id)}
            <LineRow
              bind:item={draft.items[index]}
              {index}
              {vat}
              {vatRates}
              {submitted}
              {disabled}
              count={draft.items.length}
              check={checks[index]}
              onmove={(offset) => moveItem(index, offset)}
              onremove={() => removeItem(index)}
            />
          {/each}
        </DragDropProvider>
      </div>
    {:else if issuing}
      <Field.Error id="invoice-items-error">Přidejte alespoň jednu položku.</Field.Error>
    {/if}
    <div
      class="grid grid-cols-2 gap-2 @sm/lines:flex @max-3xs/lines:[&_button]:px-1 @max-3xs/lines:[&_button]:text-[0.8rem]"
    >
      <Button
        id="invoice-add-item"
        variant="outline"
        class="max-md:h-auto max-md:min-h-11 max-md:whitespace-normal max-sm:px-1.5"
        disabled={limit}
        aria-invalid={issuing && !draft.items.length}
        aria-describedby={issuing && !draft.items.length ? "invoice-items-error" : undefined}
        onclick={addItem}
      >
        <Plus class="@max-[21rem]/lines:hidden" />Přidat položku
      </Button>
      <DirectoryPicker
        organizationId={draft.organizationId}
        disabled={disabled || (limit && blank < 0)}
        onselect={select}
      />
    </div>
    {#if limit}<Field.Description>
        Faktura může obsahovat nejvýše 100 položek.
      </Field.Description>{/if}
  </Field.Set>
  <span role="status" class="sr-only">{announcement}</span>

  <Field.Field class="min-w-0 gap-2">
    <Field.Label for="invoice-note">
      Poznámka <span class="font-normal text-muted-foreground">(uvidí odběratel)</span>
    </Field.Label>
    <Textarea
      id="invoice-note"
      rows={3}
      maxlength={2000}
      class="min-h-20"
      placeholder="Například poděkování nebo informace k platbě…"
      bind:value={draft.note}
    />
  </Field.Field>
</fieldset>

{#if newCustomer}
  <CustomerEditor
    invoice
    organizationId={draft.organizationId}
    record={null}
    prefill={newCustomer.prefill}
    onclose={() => {
      void focus(newCustomer?.prefill ? "invoice-customer" : "invoice-new-customer");
      newCustomer = undefined;
    }}
    onsaved={(customer) => {
      newCustomer = undefined;
      select(customer);
      void focus("invoice-customer");
    }}
  />
{/if}
