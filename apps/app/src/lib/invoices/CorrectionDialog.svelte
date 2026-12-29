<script lang="ts">
  import { onMount, tick } from "svelte";
  import { replaceState } from "$app/navigation";
  import { page } from "$app/state";
  import { CheckCircle2, Files, LoaderCircle, SlidersHorizontal, X } from "@lucide/svelte";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Dialog from "@cinkbot/ui/dialog";
  import * as Field from "@cinkbot/ui/field";
  import {
    billingField,
    bulkPageSize,
    bulkSelection,
    type BillingField,
  } from "@cinkbot/core/accounting";
  import { invoiceRecord } from "@cinkbot/core/invoice";
  import { getInvoice } from "../invoices.remote.ts";
  import { invoiceHref } from "../navigation.ts";
  import DatePicker from "../components/DatePicker.svelte";
  import { fitDialog } from "../components/viewport.ts";
  import { saveErrors } from "../supplier-form.ts";
  import { date, today } from "./format.ts";
  import { documents, invoices } from "../dashboard/format.ts";
  import BillingCorrectionRows from "./BillingCorrectionRows.svelte";
  import CorrectionOptions from "./CorrectionOptions.svelte";
  import CorrectionSource from "./CorrectionSource.svelte";
  import { correctionRequest, filledFields, type Party, type Review } from "./corrections.ts";

  let {
    party,
    slug,
    disabled = false,
    refresh,
  }: {
    party: Party;
    slug: string;
    disabled?: boolean;
    refresh?: () => void;
  } = $props();

  const buyer = $derived("id" in party);
  const title = $derived(buyer ? "Aktualizovat faktury" : "Hromadná oprava faktur");
  let open = $state(false);
  let pending = $state(false);
  let problem = $state("");
  let from = $state("");
  let to = $state("");
  let number = $state("");
  let target = $state("");
  let tag = $state("");
  let advanced = $state(false);
  let source = $state("profile");
  let account = $state("");
  let custom = $state<Partial<Record<BillingField, string>>>({});
  let original = $state.raw<Partial<Record<BillingField, string>>>();
  let fields = $state<BillingField[]>([]);
  const edited = $derived(
    original ? billingField.options.filter((key) => custom[key]?.trim() !== original?.[key]) : []
  );
  const chosen = $derived(target && source === "custom" ? edited : fields);
  let result = $state.raw<Review>();
  let selected = $state<string[]>([]);
  let offset = $state(0);
  let completed = $state(0);
  let panel = $state<HTMLDivElement>();
  const validFrom = $derived(
    (advanced && !from) || (!!from && bulkSelection.shape.from.safeParse(from).success)
  );
  const validTo = $derived(!to || bulkSelection.shape.to.safeParse(to).success);
  const backwards = $derived(validFrom && validTo && !!to && from > to);
  const correctingAccount = $derived(advanced && source === "account");
  const request = $derived(
    validFrom &&
      !disabled &&
      correctionRequest(party, {
        from: from || null,
        to: (advanced && to) || undefined,
        number: (advanced && number.trim()) || undefined,
        tag: (advanced && tag) || undefined,
        fields: !advanced ? filledFields(party) : correctingAccount ? ["bankAccount"] : chosen,
        overrides: correctingAccount
          ? { bankAccount: account }
          : advanced && source === "custom"
            ? Object.fromEntries(chosen.map((key) => [key, custom[key]]))
            : undefined,
      })
  );
  const summary = $derived(
    [
      advanced && number.trim() && "Číslo " + number.trim(),
      advanced && tag && "Štítek „" + tag + "“",
      from && validFrom && "Od " + date(from),
      advanced && to && validTo && "Do " + date(to),
    ]
      .filter(Boolean)
      .join(" · ") || "Všechna období"
  );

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
      advanced = false;
      from = today();
      to = number = tag = target = account = "";
      original = undefined;
      source = "profile";
      custom =
        "id" in party
          ? {}
          : Object.fromEntries(billingField.options.map((key) => [key, party[key]]));
      fields = [];
    }
    open = value;
  }

  function changeMode() {
    reset();
    advanced = !advanced;
    if (advanced && from === today()) from = "";
    else if (!advanced && !from) from = today();
    void focusPanel();
  }

  async function focusPanel() {
    await tick();
    if (!panel) return;
    panel.scrollTop = 0;
    panel.focus({ preventScroll: true });
  }

  onMount(() => {
    if (disabled) return;
    if (buyer) {
      if (page.url.hash === "#aktualizovat-faktury") {
        replaceState(page.url.pathname + page.url.search, page.state);
        toggle(true);
      }
      return;
    }
    const id = invoiceRecord.shape.id.safeParse(
      new URLSearchParams(page.url.hash.slice(1)).get("opravit")
    );
    if (id.success) {
      replaceState(page.url.pathname + page.url.search, page.state);
      toggle(true);
      advanced = true;
      from = "";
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
      const query = getInvoice({ organizationId: party.organizationId, id: target });
      if (query.ready || query.error) await query.refresh();
      const { invoice } = await query;
      if (!invoice.number || invoice.id !== target) throw new Error("Expected the issued invoice");
      number = invoice.number;
      custom = Object.fromEntries(
        billingField.options.map((key) => [
          key,
          edited.includes(key) ? custom[key] : invoice.supplier.fields[key],
        ])
      );
      original = invoice.supplier.fields;
    } catch {
      problem = "Vystavenou fakturu se nepodařilo načíst. Zkuste to znovu.";
    } finally {
      pending = false;
    }
  }

  // Count actual changes, not all issued documents. Only reuse a first page
  // for the same date and source. An older response must never replace it.
  let preview = $state.raw<Review>();
  $effect(() => {
    preview = undefined;
    if (!open || advanced || result || !request) return;
    const load = request;
    const version = party.version;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const response = await load(0);
        if (active && typeof response !== "string" && response.version === version)
          preview = response;
      } catch {
        // The explicit preview action can retry and show any lasting error.
      }
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  });

  async function review(start: number) {
    if (pending || !request || (target && !number)) return;
    problem = "";
    pending = true;
    const version = party.version;
    try {
      const response = (!advanced && !start && preview) || (await request(start));
      if (typeof response === "string") problem = response;
      else if (target && (response.items.length !== 1 || response.items[0].id !== target)) {
        // Renumbering may have reassigned the same number to another invoice.
        reset();
        number = "";
        problem =
          "Číslo faktury se mezitím změnilo. Načtěte fakturu znovu a zkontrolujte své úpravy.";
      } else if (response.version !== version || version !== party.version) {
        problem = buyer
          ? "Kontakt se mezitím změnil. Zkontrolujte aktuální údaje a načtěte náhled znovu."
          : "Profil se mezitím změnil. Obnovte stránku a zkontrolujte údaje dodavatele.";
        refresh?.();
      } else {
        completed = 0;
        // A retry can return a different set of eligible invoices. Never add
        // a previously unchecked invoice to the user's selection.
        const preselect = target || (!result && !advanced && response.total <= bulkPageSize);
        selected = response.items
          .filter((row) => !row.excluded && (preselect || selected.includes(row.id)))
          .map((row) => row.id);
        result = response;
        offset = start;
        await focusPanel();
      }
    } catch {
      problem = "Náhled se nepodařilo načíst. Zkuste to znovu.";
    } finally {
      pending = false;
    }
  }

  async function apply() {
    if (pending || problem || !result || !selected.length || disabled) return;
    pending = true;
    try {
      const rows = result.items.filter((row) => !row.excluded && selected.includes(row.id));
      const response = await result.apply(rows);
      if (response.ok) {
        selected = [];
        completed = response.record.updated;
        refresh?.();
        await focusPanel();
      } else {
        problem =
          response.reason === "conflict"
            ? "Údaje se mezitím změnily. Žádné opravy se neuložily. Načtěte nový náhled."
            : saveErrors[response.reason];
        if (response.reason === "conflict") refresh?.();
      }
    } catch {
      problem = "Uložení se nepodařilo ověřit. Před další opravou načtěte nový náhled.";
    } finally {
      pending = false;
    }
  }
</script>

<Dialog.Root {open} onOpenChange={toggle}>
  <Dialog.Trigger
    {disabled}
    class={buttonVariants({
      variant: "outline",
      class: "w-fit max-w-full max-md:h-11 @max-[28rem]/panel:w-full noscript:hidden",
    })}
  >
    <Files />{title}
  </Dialog.Trigger>
  <Dialog.Content
    {@attach fitDialog}
    mobileSheet
    showCloseButton={false}
    onEscapeKeydown={(event) => {
      if (pending) event.preventDefault();
    }}
    onInteractOutside={(event) => {
      if (pending) event.preventDefault();
    }}
    class={[
      "grid max-h-[calc(100dvh-2rem)] grid-rows-[minmax(0,1fr)_auto] gap-0 overflow-hidden p-0 max-sm:gap-0 max-sm:overflow-hidden max-sm:p-0 max-sm:pb-0",
      advanced || result ? "sm:max-w-2xl" : "sm:max-w-lg",
    ].join(" ")}
  >
    <div
      bind:this={panel}
      tabindex="-1"
      class="grid min-w-0 content-start gap-5 overflow-y-auto p-4 wrap-anywhere outline-none sm:p-6"
    >
      <Dialog.Header class="relative pr-10 text-left">
        <Dialog.Title class="text-lg tracking-tight">
          {target ? "Opravit údaje dodavatele" : result && !completed ? "Náhled změn" : title}
        </Dialog.Title>
        <Dialog.Description>
          {target
            ? (number && "Faktura " + number) || "Načtení faktury"
            : result
              ? party.name + " · " + summary
              : advanced
                ? party.name
                : buyer
                  ? "Převezmeme jen vyplněné údaje z kontaktu."
                  : "Převezmeme jen vyplněné údaje z profilu."}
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
              Původní verze najdete v historii faktur. E-mail jsme neodeslali.
            </p>
          </div>
        </div>
      {:else if target && !number}
        {#if pending}<LoaderCircle class="animate-spin motion-reduce:animate-none" />{/if}
      {:else if result}
        {#if result.items.some((row) => !row.excluded)}
          <p class="text-[13px] text-muted-foreground">
            {#if correctingAccount}
              Ověřte účet podle původní faktury. Nové PDF i případný platební QR kód budou používat
              opravený účet. Pokud úhradu později zrušíte, účet na faktuře se tím nezmění.
            {:else}
              Uložíme novou verzi se stejným číslem. E-mail se neodešle.
            {/if}
          </p>
        {/if}
        <BillingCorrectionRows
          bankAccountLabels={"id" in party ? undefined : party.bankAccountLabels}
          items={result.items}
          total={result.total}
          {offset}
          {pending}
          {problem}
          {review}
          single={!!target}
          bind:selected
        />
      {:else}
        {#if !advanced}
          <CorrectionSource {party} />
        {/if}
        {#if !target}
          <div class={advanced ? "grid min-w-0 gap-3 sm:grid-cols-2" : "grid min-w-0 gap-2"}>
            <Field.Field class="min-w-0 gap-2">
              <Field.Label for="bulk-from">Vystaveno od (včetně)</Field.Label>
              <DatePicker
                id="bulk-from"
                label="Vystaveno od (včetně)"
                bind:value={from}
                invalid={!validFrom}
                describedBy={!validFrom ? "bulk-from-error" : undefined}
                disabled={pending}
              />
              {#if !validFrom}<Field.Error id="bulk-from-error">
                  Zadejte platné datum.
                </Field.Error>{/if}
            </Field.Field>
            {#if advanced}
              <Field.Field class="min-w-0 gap-2">
                <Field.Label for="bulk-to">Vystaveno do (včetně)</Field.Label>
                <DatePicker
                  id="bulk-to"
                  label="Vystaveno do (včetně)"
                  bind:value={to}
                  invalid={!validTo || backwards}
                  describedBy={!validTo || backwards ? "bulk-to-error" : undefined}
                  disabled={pending}
                />
                {#if !validTo}
                  <Field.Error id="bulk-to-error">Zadejte platné datum.</Field.Error>
                {:else if backwards}
                  <Field.Error id="bulk-to-error">
                    Konec období nesmí předcházet začátku.
                  </Field.Error>
                {/if}
              </Field.Field>
            {:else}
              <p role="status" class="min-h-5 text-[13px] text-muted-foreground">
                {#if preview}
                  {@const n = preview.items.filter((row) => !row.excluded).length}
                  {#if !preview.total}
                    Od tohoto data nejsou žádné vystavené faktury.
                  {:else if preview.total > bulkPageSize}
                    {documents(preview.total)} · náhled po {bulkPageSize} dokladech
                  {:else if n}
                    K opravě · {invoices(n)}
                  {:else if preview.items.every((row) => row.excluded === "unchanged")}
                    Vyplněné údaje už souhlasí.
                  {:else}
                    Žádná faktura k opravě. Důvody najdete v náhledu.
                  {/if}
                {:else if validFrom}
                  V náhledu zkontrolujete změny.
                {/if}
              </p>
            {/if}
          </div>
        {/if}
        {#if advanced}
          <CorrectionOptions
            {party}
            {target}
            {edited}
            {pending}
            bind:number
            bind:tag
            bind:source
            bind:account
            bind:fields
            bind:custom
          />
        {/if}
      {/if}
    </div>
    <div class="grid min-w-0 gap-3 border-t p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">
      {#if problem}<p role="alert" class="text-destructive text-sm">{problem}</p>{/if}
      <Dialog.Footer class="flex-row flex-wrap justify-end max-sm:[&>button:last-child]:grow">
        {#if completed}
          {#if result && offset + bulkPageSize < result.total}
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
          <Button
            variant="outline"
            class="max-md:h-11"
            disabled={pending}
            onclick={() => {
              reset();
              void focusPanel();
            }}
          >
            Zpět
          </Button>
          {#if problem}
            <Button class="max-md:h-11" disabled={pending} onclick={() => review(offset)}>
              Nový náhled
            </Button>
          {:else if !result.items.some((row) => !row.excluded)}
            <Button class="max-md:h-11" disabled={pending} onclick={() => toggle(false)}>
              Zavřít
            </Button>
          {:else}
            <Button
              class="max-md:h-11"
              disabled={pending || disabled || !selected.length}
              onclick={apply}
            >
              {#if pending}<LoaderCircle
                  class="animate-spin motion-reduce:animate-none"
                />{/if}{target ? "Potvrdit opravu" : "Potvrdit opravy (" + selected.length + ")"}
            </Button>
          {/if}
        {:else}
          {#if target}
            <Button
              variant="outline"
              class="max-md:h-11"
              disabled={pending}
              onclick={() => toggle(false)}
            >
              Zrušit
            </Button>
          {:else}
            <Button
              variant="ghost"
              class="mr-auto px-2 max-md:h-11"
              disabled={pending}
              onclick={changeMode}
            >
              {#if !advanced}<SlidersHorizontal class="max-[23rem]:hidden" />Další možnosti{:else}Zpět{/if}
            </Button>
          {/if}
          {#if target && !number}
            <Button class="max-md:h-11" disabled={pending} onclick={loadSingle}>
              {pending ? "Načítám…" : "Načíst fakturu znovu"}
            </Button>
          {:else}
            <Button
              class="max-md:h-11"
              disabled={pending || !request || (!advanced && preview?.total === 0)}
              onclick={() => review(0)}
            >
              {#if pending}<LoaderCircle
                  class="animate-spin motion-reduce:animate-none"
                />{/if}Náhled změn
            </Button>
          {/if}
        {/if}
      </Dialog.Footer>
    </div>
  </Dialog.Content>
</Dialog.Root>
