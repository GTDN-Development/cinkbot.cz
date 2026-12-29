<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { goto } from "$app/navigation";
  import { isHttpError } from "@sveltejs/kit";
  import { ArrowLeft, CircleAlert, Ellipsis, FileText, RefreshCw, Trash2 } from "@lucide/svelte";
  import {
    hasNegativeLines,
    invoiceBankAccount,
    invoiceChanges,
    invoiceInput,
    invoiceIssues,
    invalidInvoiceAccount,
    type Invoice,
    type InvoiceInput,
  } from "@cinkbot/core/invoice";
  import { missingSupplierFields } from "@cinkbot/core/supplier";
  import * as Alert from "@cinkbot/ui/alert";
  import UnsavedChanges from "../components/UnsavedChanges.svelte";
  import { Badge } from "@cinkbot/ui/badge";
  import { Button } from "@cinkbot/ui/button";
  import * as DropdownMenu from "@cinkbot/ui/dropdown-menu";
  import { watchSupplierChanges } from "../settings/supplier-events.ts";
  import {
    correct,
    getInvoiceBankAccounts,
    getInvoiceForEdit,
    getInvoiceWriteReceipt,
    issue,
    saveDraft,
  } from "../invoices.remote.ts";
  import { invoiceHref, viewHref } from "../navigation.ts";
  import { getWorkspace, type WorkspaceData } from "../workspace.ts";
  import { trackInvoiceReturn } from "./list-context.ts";
  import DeleteDraft from "./DeleteDraft.svelte";
  import Fields from "./Fields.svelte";
  import SourceChanges from "./SourceChanges.svelte";
  import Summary from "./Summary.svelte";
  import SupplierNotice from "./SupplierNotice.svelte";
  import { emptyLine, isBlankLine } from "./line.ts";
  import { showPdf } from "./print.ts";

  let {
    profile,
    initial,
  }: {
    profile: WorkspaceData["profile"];
    initial: {
      id: string;
      version: number;
      issued: Invoice | null;
      paidHalere: number;
      paymentVersion: number;
      userId: string;
      draft: InvoiceInput;
      defaultUnit: string;
      profileStampId?: string | null;
      updatedAt: string;
      warning: string;
      copy: boolean;
      vatChanged?: boolean;
    };
  } = $props();

  const workspace = getWorkspace();
  const origin = trackInvoiceReturn();
  const list = $derived(origin?.list ?? viewHref(profile.slug, "invoices"));
  // This component is keyed by document ID. A remote refresh must not replace ongoing edits.
  const start = untrack(() => initial);
  const { id, issued, defaultUnit } = start;
  const organizationId = $derived(profile.id);
  const detail = $derived(invoiceHref(profile.slug, id));
  const copy = structuredClone(start.draft);
  if (!copy.items.length)
    copy.items.push(emptyLine(copy.supplier.fields.vatStatus === "payer", defaultUnit, id));
  let draft = $state<InvoiceInput>(copy);
  let baseline = $state.raw<InvoiceInput | null>(start.version ? start.draft : null);
  let version = $state(start.version);
  let paymentVersion = $state(start.paymentVersion);
  let paidHalere = $state(start.paidHalere);
  let savedAt = $state(start.updatedAt);
  const accounts = $derived(getInvoiceBankAccounts({ organizationId }));
  const removedAccount = $derived.by(() => {
    const value = draft.bankAccountOverride;
    if (draft.paymentMethod !== "bank" || !value || accounts.error) return false;
    const available = accounts.current;
    return (
      !!available &&
      value !== available.bankAccount &&
      !available.additionalBankAccounts.includes(value)
    );
  });
  const values = $derived({
    ...draft,
    items: draft.items.filter((item) => !isBlankLine(item, defaultUnit)),
  });
  const signature = $derived(JSON.stringify(values));
  let saved = $state(start.copy ? "" : JSON.stringify(start.draft));
  const dirty = $derived(saved !== signature);
  const time = new Intl.DateTimeFormat("cs-CZ", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Prague",
  });
  const title = $derived(
    issued ? "Upravit fakturu " + issued.number : version ? "Upravit koncept" : "Nová faktura"
  );

  let pending = $state<"save" | "issue" | "preview" | null>(null);
  const disabled = $derived(!!pending);
  let fields: Fields;
  let sources: SourceChanges;
  let deleting = $state(false);
  let problem = $state("");
  let problemKind = $state<"supplier" | "duplicate" | "conflict" | "session" | null>(null);
  let message = $state("");
  let checking = $state(false);
  let errorArea: HTMLDivElement;
  let leaving = $state(false);
  let retry: { key: string; requestId: string } | undefined;

  function report(text: string, kind: typeof problemKind = null) {
    problemKind = kind;
    problem = text;
    if (text || kind)
      tick().then(() => {
        errorArea?.focus({ preventScroll: true });
        errorArea?.scrollIntoView({ block: "center" });
      });
  }

  async function checkSources(manual = false) {
    if (checking) return;
    if (manual) checking = true;
    message = "";
    try {
      const [changes] = await Promise.all([
        sources.check(manual),
        draft.paymentMethod === "bank" && (manual || accounts.ready || accounts.error)
          ? accounts.refresh()
          : undefined,
      ]);
      if (manual && changes !== null) {
        if (changes || removedAccount) errorArea.scrollIntoView({ block: "start" });
        else message = "Údaje odpovídají aktuálním záznamům.";
      }
    } catch {
      if (manual) report("Údaje nelze zkontrolovat. Zkuste to znovu.");
    } finally {
      if (manual) checking = false;
    }
  }

  function validate(issuing: boolean) {
    problem = "";
    message = "";
    problemKind = null;
    if (!fields.validate(issuing)) return;
    if (removedAccount && draft.bankAccountOverride !== baseline?.bankAccountOverride) {
      fields.editAccount();
      return;
    }
    const result = invoiceInput.safeParse(values);
    if (!result.success) {
      report(
        hasNegativeLines(values) &&
          result.error.issues.some((issue) => issue.path.length === 1 && issue.path[0] === "items")
          ? "Po odečtení slev musí být částka bez DPH kladná a celková DPH alespoň nula."
          : "Zkontrolujte údaje a celkovou částku na faktuře."
      );
      return;
    }
    const issues = issuing ? invoiceIssues(result.data) : [];
    if (issuing && invalidInvoiceAccount(result.data, issued)) {
      report(
        "Číslo účtu neprošlo kontrolou. Vyberte jiný účet nebo opravte číslo v nastavení banky a aktualizujte údaje dodavatele."
      );
      return;
    }
    if (issues.length) {
      if (
        missingSupplierFields(result.data.supplier.fields).length ||
        (result.data.paymentMethod === "bank" && !invoiceBankAccount(result.data))
      ) {
        report("", "supplier");
      } else report(issues.join(" "));
      return;
    }
    return result.data;
  }

  async function preview() {
    if (pending) return;
    const invoice = validate(false);
    if (!invoice) return;
    pending = "preview";
    try {
      const failure = await showPdf(profile.slug, {
        draft: { organizationId, id, version, invoice, correction: !!issued },
      });
      if (failure) report(failure);
    } finally {
      pending = null;
    }
  }

  async function save(issuing = false) {
    if (pending || workspace.departing || (!issuing && version && !dirty)) return;
    const invoice = validate(issuing || !!issued);
    if (!invoice) return;
    const current = signature;
    // Whitespace and source-version changes alone don't create a revision.
    if (issued && !invoiceChanges(issued, { ...issued, ...invoice }).length) {
      saved = current;
      message = "Údaje se oproti uložené verzi nezměnily.";
      return;
    }
    const key = JSON.stringify([issuing, version, paymentVersion, invoice]);
    // Reuse a receipt if the server response was lost. Never retry a write automatically.
    if (retry?.key !== key) retry = { key, requestId: crypto.randomUUID() };
    pending = issuing ? "issue" : "save";
    problem = "";
    const firstSave = !version;
    try {
      const action = { organizationId, id, version, requestId: retry.requestId };
      const input = { ...action, invoice, userId: start.userId };
      const submitted = issued
        ? correct({ ...input, paymentVersion })
        : issuing
          ? issue(input)
          : saveDraft(input);
      const result = await submitted.catch(async (failure) => {
        if (isHttpError(failure, 401)) throw failure;
        // Only read back a receipt. A missing receipt may still mean a pending
        // commit, so keep the same request ID for an explicit retry.
        const record = await getInvoiceWriteReceipt({
          ...action,
          type: issued ? "corrected" : issuing ? "issued" : firstSave ? "created" : "updated",
        });
        if (!record) throw failure;
        return { ok: true, record } as const;
      });
      retry = undefined;
      if (!result.ok) {
        if (
          issued &&
          result.reason === "conflict" &&
          result.issues?.some((issue) => issue.field === "paymentVersion")
        ) {
          const current = getInvoiceForEdit({ organizationId, id });
          await current.refresh();
          const refreshed = current.current;
          if (refreshed?.invoice.version === version) {
            paidHalere = refreshed.paidHalere;
            paymentVersion = refreshed.paymentVersion;
            report(
              "Platby se mezitím změnily. Zkontrolujte aktualizovaný souhrn a potvrďte změny znovu."
            );
            return;
          }
        }
        if (result.reason === "conflict" || result.reason === "not_found") void checkSources();
        report(
          {
            conflict: issued
              ? "Faktura nebo její zdrojové údaje se mezitím změnily, případně je doklad zamčený. Zkontrolujte uloženou verzi."
              : "Koncept nebo jeho zdrojové údaje se mezitím změnily. Zkontrolujte změny před dalším uložením.",
            access_denied: "K úpravě tohoto dokladu už nemáte oprávnění.",
            not_found: "Doklad, odběratel nebo položka už nejsou dostupné. Zkontrolujte výběr.",
            invalid_input: "Zkontrolujte fakturační údaje a položky.",
            duplicate: "Číslo faktury je už použité. Zkontrolujte číselnou řadu.",
            rate_limited: "Příliš mnoho požadavků. Zkuste to později.",
          }[result.reason],
          result.reason === "conflict" || result.reason === "duplicate" ? result.reason : null
        );
        return;
      }
      version = result.record.version;
      savedAt = result.record.updatedAt;
      baseline = invoice;
      saved = current;
      leaving = firstSave || issuing || !!issued;
    } catch (cause) {
      if (isHttpError(cause, 401))
        report(
          "Přihlaste se v nové kartě ke stejnému účtu. Pak se vraťte sem a zopakujte stejnou akci.",
          "session"
        );
      else
        report("Výsledek se nepodařilo ověřit. Zkontrolujte připojení a zopakujte stejnou akci.");
      return;
    } finally {
      if (!leaving) pending = null;
    }
    // A first save replaces the new-document editor. Do not accept changes
    // while the saved draft or issued detail is still loading.
    if (!leaving) return;
    try {
      // A saved draft or an edited invoice can have a preloaded detail.
      // A new issue loads its detail directly, without refreshing the departing editor.
      if (issuing || issued) await goto(detail, { replace: true, refreshAll: !firstSave });
      else await goto(invoiceHref(profile.slug, id, "edit"), { replace: true, reset: false });
    } finally {
      leaving = false;
      pending = null;
    }
  }

  function shortcut(event: KeyboardEvent) {
    if (
      event.key.toLowerCase() !== "s" ||
      !(event.metaKey || event.ctrlKey) ||
      event.altKey ||
      event.shiftKey
    )
      return;
    event.preventDefault();
    if (!document.querySelector('[role="dialog"], [role="alertdialog"]')) void save();
  }

  onMount(() => {
    const stopWatching = watchSupplierChanges(organizationId, () => void checkSources());
    workspace.refresh = () => {
      void checkSources();
    };
    return () => {
      stopWatching();
      delete workspace.refresh;
    };
  });
</script>

<svelte:head><title>{title} · {profile.name} · Cinkbot</title></svelte:head>
<svelte:window onkeydown={shortcut} onfocus={() => void checkSources()} />
<noscript>Pro úpravu faktury zapněte JavaScript.</noscript>

<header class="mb-4 sm:mb-6">
  <div
    class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:gap-x-3"
  >
    <Button
      href={issued ? detail : list}
      variant="ghost"
      size="sm"
      class="-ml-2 justify-self-start text-muted-foreground max-md:h-11 sm:col-span-full"
    >
      <ArrowLeft />{issued ? "Detail faktury" : origin?.customer ? "Faktury kontaktu" : "Faktury"}
    </Button>
    <div
      class="flex min-w-0 flex-wrap items-center gap-2 max-sm:col-span-full max-sm:row-start-2 sm:gap-3"
    >
      <h1 class="text-2xl font-semibold tracking-tight wrap-anywhere">{title}</h1>
      {#if issued}
        <Badge variant="secondary">Vystavená</Badge>
      {:else}
        <Badge variant="outline" class="border-dashed">Koncept</Badge>
      {/if}
    </div>
    <p
      class="flex min-h-5 items-center gap-2 text-[13px] text-muted-foreground max-sm:justify-end max-sm:text-right max-sm:text-xs"
      role="status"
    >
      {#if pending === "save"}Ukládám…
      {:else if checking}Kontroluji údaje…
      {:else if dirty}<span class="bg-primary size-1.5 shrink-0 rounded-full"></span>Neuložené změny
      {:else if savedAt && !issued}Koncept uložen v {time.format(new Date(savedAt))}{/if}
    </p>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger {disabled}>
        {#snippet child({ props })}
          <Button {...props} variant="outline" size="icon" class="max-md:size-11">
            <Ellipsis /><span class="sr-only">Další akce</span>
          </Button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end">
        <DropdownMenu.Item
          class="max-md:min-h-11"
          disabled={checking}
          onSelect={() => void checkSources(true)}
        >
          <RefreshCw />Zkontrolovat údaje
        </DropdownMenu.Item>
        {#if version}
          <DropdownMenu.Item class="max-md:min-h-11">
            {#snippet child({ props })}
              <a {...props} href={detail}>
                <FileText />{issued ? "Detail faktury" : "Detail konceptu"}
              </a>
            {/snippet}
          </DropdownMenu.Item>
        {/if}
        {#if version && !issued}
          <DropdownMenu.Separator />
          <DropdownMenu.Item
            variant="destructive"
            class="max-md:min-h-11"
            onSelect={() => (deleting = true)}
          >
            <Trash2 />Smazat koncept
          </DropdownMenu.Item>
        {/if}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  </div>
  {#if issued}
    <p class="mt-2 text-sm text-muted-foreground">
      Číslo faktury zůstane stejné. Pokud už fakturu má odběratel, pošlete mu po úpravě novou verzi.
    </p>
  {/if}
</header>

<div
  data-invoice-editor
  inert={workspace.departing}
  class="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-8 xl:gap-10 noscript:hidden"
>
  <Summary
    {paidHalere}
    {profile}
    draft={values}
    {issued}
    {pending}
    unchanged={!!version && !dirty}
    onsave={() => void save()}
    onissue={() => void save(true)}
    onpreview={preview}
  />
  <div class="min-w-0 lg:col-start-1 lg:row-start-1">
    <div bind:this={errorArea} class="focus:outline-none" tabindex="-1">
      {#if problemKind === "supplier"}
        <SupplierNotice
          {profile}
          {draft}
          issued={!!issued}
          expanded
          {disabled}
          save={!issued && (dirty || !version) ? () => void save() : undefined}
        />
      {:else if problem}
        <Alert.Root class="mb-5" variant="destructive">
          <CircleAlert /><Alert.Title>{problem}</Alert.Title>
          {#if problemKind === "session"}
            <Alert.Description>
              <Button size="sm" variant="outline" href="/" target="_blank" rel="noopener">
                Přihlásit se v nové kartě
              </Button>
            </Alert.Description>
          {:else if version && problemKind === "conflict"}
            <Alert.Description class="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" href={detail} target="_blank" rel="noopener">
                Otevřít uloženou verzi
              </Button>
            </Alert.Description>
          {:else if problemKind === "duplicate"}
            <Alert.Description class="text-foreground!">
              {#if profile.role === "owner"}
                <a
                  target="_blank"
                  rel="noopener"
                  href={viewHref(profile.slug, "defaults") + "#cislovani"}
                >
                  Upravit číslování v nové kartě
                </a>
              {:else}
                O úpravu číslování požádejte vlastníka profilu.
              {/if}
              {#if !issued && (dirty || !version)}Rozpracovanou fakturu si nejdřív uložte jako
                koncept.{/if}
            </Alert.Description>
          {/if}
        </Alert.Root>
      {/if}
      {#if start.vatChanged}
        <p role="status" class="mb-4 text-muted-foreground">
          Oproti původní faktuře se změnilo plátcovství DPH. Zkontrolujte sazby na položkách.
        </p>
      {/if}
      {#if start.copy && hasNegativeLines(values)}
        <p role="status" class="mb-4 text-muted-foreground">
          Původní faktura obsahuje slevu nebo zaokrouhlení. U nové faktury upravte ceny a odstraňte
          záporné položky.
        </p>
      {/if}
      {#if message || (start.warning && !draft.customer)}
        <p role="status" class="mb-4 text-muted-foreground">{message || start.warning}</p>
      {/if}
      {#if removedAccount}
        <Alert.Root class="mb-4">
          <CircleAlert />
          <Alert.Title>Účet {draft.bankAccountOverride} už v profilu není</Alert.Title>
          <Alert.Description>
            {#if draft.bankAccountOverride === baseline?.bankAccountOverride}
              Na tomto dokladu ho můžete ponechat. Zkontrolujte, že je stále platný.
            {:else}
              Před uložením vyberte jiný účet. <Button
                variant="link"
                class="h-auto p-0 underline"
                {disabled}
                onclick={() => fields.editAccount()}
              >
                Vybrat účet
              </Button>
            {/if}
          </Alert.Description>
        </Alert.Root>
      {/if}
      <SourceChanges
        bankAccountLabels={accounts.error ? undefined : accounts.current?.bankAccountLabels}
        {defaultUnit}
        slug={profile.slug}
        bind:draft
        {disabled}
        persisted={baseline}
        bind:this={sources}
      />
    </div>
    <Fields
      {defaultUnit}
      {accounts}
      {issued}
      bind:draft
      {profile}
      savedAccount={baseline?.bankAccountOverride}
      savedAppearance={baseline?.appearance ?? start.draft.appearance}
      stampOptions={{ saved: baseline?.appearance?.stampId, profile: start.profileStampId }}
      {disabled}
      bind:this={fields}
    />
  </div>
</div>

{#if !issued}
  <DeleteDraft
    bind:open={deleting}
    {organizationId}
    {id}
    {version}
    onremoved={() => {
      leaving = true;
      void goto(list, { replace: true });
    }}
  />
{/if}
<UnsavedChanges
  dirty={!leaving && !workspace.departing && dirty}
  busy={!leaving && !!pending && pending !== "preview"}
  description="Na faktuře máte neuložené změny. Pokud odejdete, přijdete o ně."
/>
