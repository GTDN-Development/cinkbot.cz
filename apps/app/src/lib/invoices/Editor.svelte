<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { beforeNavigate, goto } from "$app/navigation";
  import { ArrowLeft, CircleAlert, Ellipsis, FileText, RefreshCw, Trash2 } from "@lucide/svelte";
  import {
    calculateDraftTotals,
    invoiceBankAccount,
    invoiceChanges,
    invoiceInput,
    invoiceIssues,
    paymentQrPayload,
    type Invoice,
    type InvoiceInput,
  } from "@cinkbot/core/invoice";
  import { missingSupplierFields } from "@cinkbot/core/supplier";
  import * as Alert from "@cinkbot/ui/alert";
  import * as AlertDialog from "@cinkbot/ui/alert-dialog";
  import { Badge } from "@cinkbot/ui/badge";
  import { Button } from "@cinkbot/ui/button";
  import * as DropdownMenu from "@cinkbot/ui/dropdown-menu";
  import { watchSupplierChanges } from "../settings/supplier-events.ts";
  import { correct, getInvoiceBankAccounts, issue, saveDraft } from "../invoices.remote.ts";
  import { invoiceHref, viewHref } from "../navigation.ts";
  import { getWorkspace, type WorkspaceData } from "../workspace.ts";
  import DeleteDraft from "./DeleteDraft.svelte";
  import Fields from "./Fields.svelte";
  import SourceChanges from "./SourceChanges.svelte";
  import Summary from "./Summary.svelte";
  import SupplierNotice from "./SupplierNotice.svelte";
  import { money } from "./format.ts";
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
      draft: InvoiceInput;
      updatedAt: string;
      warning: string;
      copy: boolean;
    };
  } = $props();

  const workspace = getWorkspace();
  // This component is keyed by document ID. A remote refresh must not replace ongoing edits.
  const start = untrack(() => initial);
  const { id, issued } = start;
  const organizationId = $derived(profile.id);
  const detail = $derived(invoiceHref(profile.slug, id));
  const copy = structuredClone(start.draft);
  if (!copy.items.length)
    copy.items.push(emptyLine(copy.supplier.fields.vatStatus === "payer", id));
  let draft = $state<InvoiceInput>(copy);
  let baseline = $state.raw<InvoiceInput | null>(start.version ? start.draft : null);
  let version = $state(start.version);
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
  const values = $derived({ ...draft, items: draft.items.filter((item) => !isBlankLine(item)) });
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
  let confirming = $state.raw<ReturnType<typeof invoiceInput.parse> | null>(null);
  let problem = $state("");
  let problemKind = $state<"supplier" | "duplicate" | "conflict" | null>(null);
  let message = $state("");
  let checking = $state(false);
  let errorArea: HTMLDivElement;
  let leaving = false;
  let decide = $state<((discard: boolean) => void) | null>(null);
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
      report("Zkontrolujte údaje a celkovou částku na faktuře.");
      return;
    }
    const issues = issuing ? invoiceIssues(result.data) : [];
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

  function confirmIssue() {
    if (!pending) confirming = validate(true) ?? null;
  }

  async function save(issuing = false) {
    if (pending || (!issuing && version && !dirty)) return;
    const invoice = issuing ? confirming : validate(!!issued);
    if (!invoice) return;
    const current = signature;
    // Whitespace and source-version changes alone don't create a revision.
    if (issued && !invoiceChanges(issued, { ...issued, ...invoice }).length) {
      saved = current;
      message = "Údaje se oproti uložené verzi nezměnily.";
      return;
    }
    const key = JSON.stringify([issuing, version, invoice]);
    // Reuse a receipt if the server response was lost. Never retry a write automatically.
    if (retry?.key !== key) retry = { key, requestId: crypto.randomUUID() };
    pending = issuing ? "issue" : "save";
    problem = "";
    const firstSave = !version;
    try {
      const submit = issued ? correct : issuing ? issue : saveDraft;
      const result = await submit({
        organizationId,
        id,
        version,
        invoice,
        requestId: retry.requestId,
      });
      confirming = null;
      retry = undefined;
      if (!result.ok) {
        if (result.reason === "conflict" || result.reason === "not_found") void checkSources();
        report(
          {
            conflict: issued
              ? "Faktura nebo její zdrojové údaje se mezitím změnily. Zkontrolujte uloženou verzi."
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
    } catch {
      confirming = null;
      report("Výsledek se nepodařilo ověřit. Zkontrolujte připojení a zopakujte stejnou akci.");
      return;
    } finally {
      pending = null;
    }
    if (issuing || issued) {
      leaving = true;
      await goto(detail, { replace: true, refreshAll: true });
    } else if (firstSave) {
      await goto(invoiceHref(profile.slug, id, "edit"), { replace: true, reset: false });
    }
  }

  async function canLeave() {
    if (leaving) return true;
    if (pending && pending !== "preview") return false;
    if (!dirty) return true;
    if (decide) return false;
    return new Promise<boolean>((resolve) => {
      decide = (discard) => {
        decide = null;
        leaving = discard;
        resolve(discard);
      };
    });
  }

  beforeNavigate((navigation) => {
    if (leaving || (!dirty && (!pending || pending === "preview"))) return;
    navigation.cancel();
    const url = navigation.to?.url;
    if (!url || navigation.willUnload) return;
    void canLeave().then((proceed) => {
      if (proceed) void goto(url);
    });
  });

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
    workspace.canLeave = canLeave;
    workspace.refresh = () => {
      void checkSources();
    };
    return () => {
      stopWatching();
      delete workspace.canLeave;
      delete workspace.refresh;
    };
  });
</script>

<svelte:head><title>{title} · {profile.name} · Cinkbot</title></svelte:head>
<svelte:window onkeydown={shortcut} onfocus={() => void checkSources()} />
<noscript>Pro úpravu faktury zapněte JavaScript.</noscript>

<header class="mb-6">
  <Button
    href={issued ? detail : viewHref(profile.slug, "invoices")}
    variant="ghost"
    size="sm"
    class="mb-1 -ml-2 text-muted-foreground max-md:h-11"
  >
    <ArrowLeft />{issued ? "Detail faktury" : "Faktury"}
  </Button>
  <div class="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[1fr_auto_auto]">
    <div class="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
      <h1 class="text-2xl font-semibold tracking-tight wrap-anywhere">{title}</h1>
      {#if issued}
        <Badge variant="secondary">Vystavená</Badge>
      {:else}
        <Badge variant="outline" class="border-dashed">Koncept</Badge>
      {/if}
    </div>
    <p
      class="flex min-h-5 items-center gap-2 text-[13px] text-muted-foreground max-sm:order-last max-sm:col-span-2"
      role="status"
    >
      {#if pending === "save"}Ukládám…
      {:else if checking}Kontroluji údaje…
      {:else if dirty}<span class="bg-primary size-1.5 rounded-full"></span>Neuložené změny
      {:else if savedAt && !issued}Koncept uložen v {time.format(new Date(savedAt))}{/if}
    </p>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <Button {...props} variant="outline" size="icon" class="max-md:size-11" {disabled}>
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
  class="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-8 xl:gap-10 noscript:hidden"
>
  <Summary
    paidHalere={initial.paidHalere}
    {profile}
    {draft}
    {issued}
    {pending}
    unchanged={!!version && !dirty}
    onsave={() => void save()}
    onissue={confirmIssue}
    onpreview={preview}
  />
  <div class="min-w-0 lg:col-start-1 lg:row-start-1">
    <div bind:this={errorArea} class="scroll-mt-36 focus:outline-none" tabindex="-1">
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
          {#if version && problemKind === "conflict"}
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
                  href={viewHref(profile.slug, "supplier") + "#numbering"}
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
        slug={profile.slug}
        bind:draft
        {disabled}
        persisted={baseline}
        bind:this={sources}
      />
    </div>
    <Fields
      {accounts}
      {issued}
      bind:draft
      {profile}
      savedAccount={baseline?.bankAccountOverride}
      {disabled}
      bind:this={fields}
    />
  </div>
</div>

{#if !issued}
  <AlertDialog.Root
    open={!!confirming}
    onOpenChange={(open) => {
      if (!open && !pending) confirming = null;
    }}
  >
    <AlertDialog.Content>
      <AlertDialog.Header>
        <AlertDialog.Title>Vystavit fakturu?</AlertDialog.Title>
        <AlertDialog.Description class="wrap-anywhere">
          {#if confirming}
            {@const total = calculateDraftTotals(confirming.items).grossHalere}
            Odběratel <strong>{confirming.customer?.fields.name}</strong>, celkem
            <strong>{money(total)}</strong>.
            {#if confirming.paymentMethod === "bank"}
              {@const account = invoiceBankAccount(confirming)}
              Platba na účet <strong>{account}</strong>.
              {#if confirming.appearance?.qrPayment && !paymentQrPayload(account, total, null)}
                <strong>Pro tento účet nebo částku nelze vytvořit QR kód.</strong>
              {/if}
            {/if}
          {/if}
          Faktura dostane číslo. Pozdější úpravy uvidíte v historii. Odběrateli se automaticky neodešle.
        </AlertDialog.Description>
      </AlertDialog.Header>
      <AlertDialog.Footer>
        <AlertDialog.Cancel class="max-md:h-11" {disabled}>Zrušit</AlertDialog.Cancel>
        <Button class="max-md:h-11" {disabled} onclick={() => void save(true)}>
          {pending ? "Vystavuji…" : "Vystavit fakturu"}
        </Button>
      </AlertDialog.Footer>
    </AlertDialog.Content>
  </AlertDialog.Root>
  <DeleteDraft
    bind:open={deleting}
    {organizationId}
    {id}
    {version}
    onremoved={() => {
      leaving = true;
      void goto(viewHref(profile.slug, "invoices"), { replace: true });
    }}
  />
{/if}
<AlertDialog.Root
  open={!!decide}
  onOpenChange={(open) => {
    if (!open) decide?.(false);
  }}
>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>Odejít bez uložení?</AlertDialog.Title>
      <AlertDialog.Description>
        Na faktuře máte neuložené změny. Pokud odejdete, přijdete o ně.
      </AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel class="max-md:h-11">Zůstat</AlertDialog.Cancel>
      <Button class="max-md:h-11" variant="destructive" onclick={() => decide?.(true)}>
        Zahodit změny
      </Button>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
