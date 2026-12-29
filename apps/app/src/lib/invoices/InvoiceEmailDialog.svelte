<script lang="ts">
  import { fitDialog } from "../components/viewport.ts";
  import { onMount, tick } from "svelte";
  import { replaceState } from "$app/navigation";
  import { page } from "$app/state";
  import { BellRing, ExternalLink, LoaderCircle, RefreshCw, Send, X } from "@lucide/svelte";
  import { creditTitleForVatStatus, type InvoiceSettlement } from "@cinkbot/core/invoice";
  import { openCustomer } from "../directory.remote.ts";
  import { date, money } from "./format.ts";
  import {
    invoiceEmailInput,
    type InvoiceDelivery,
    type InvoiceEmailForm,
    type InvoiceReminderForm,
  } from "@cinkbot/core/invoice-email";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Dialog from "@cinkbot/ui/dialog";
  import * as Field from "@cinkbot/ui/field";
  import { Input } from "@cinkbot/ui/input";
  import { Skeleton } from "@cinkbot/ui/skeleton";
  import { Textarea } from "@cinkbot/ui/textarea";
  import {
    getInvoiceEmailForm,
    getInvoiceReminderForm,
    sendEmail,
    sendReminder,
  } from "../invoices.remote.ts";
  import { invoiceHref, viewHref } from "../navigation.ts";
  import { watchSupplierChanges } from "../settings/supplier-events.ts";
  import type { WorkspaceData } from "../workspace.ts";
  import { emailError, isPending, uncertain } from "./InvoiceEmails.svelte";
  import InvoicePdfLink from "./InvoicePdfLink.svelte";
  import type { ActionInvoice } from "./list-rows.ts";

  let {
    profile,
    invoice,
    settlement,
    deliveries,
    historyError,
    refresh,
    onclose,
    reminder = false,
    disabled = false,
  }: {
    profile: WorkspaceData["profile"];
    invoice: ActionInvoice;
    settlement: InvoiceSettlement | null;
    deliveries: InvoiceDelivery[];
    historyError: boolean;
    reminder?: boolean;
    disabled?: boolean;
    onclose?: (stale: boolean) => void;
    refresh: (confirmed?: InvoiceDelivery) => Promise<void>;
  } = $props();

  let open = $state(false);
  let loading = $state(false);
  let checkingHistory = $state(false);
  let pending = $state(false);
  let problem = $state("");
  let submitted = $state(false);
  let form = $state<InvoiceEmailForm | InvoiceReminderForm>();
  let originalRecipient = $state("");
  let reviewExpired = $state(false);
  let staleNotice = $state<HTMLParagraphElement>();
  let latestVersion = $state<number>();
  let sequence = 0;
  let attempt: { key: string; id: string } | undefined;

  // A directory edit never silently redirects mail or overwrites a typed address.
  const contact = $derived(
    open && invoice.customer
      ? openCustomer({ organizationId: profile.id, id: invoice.customer.sourceId })
      : undefined
  );
  const contactEmail = $derived(
    contact && !contact.error && !contact.current?.archived ? contact.current?.email : undefined
  );

  const path = $derived(invoiceHref(profile.slug, invoice.id));
  function isReminderForm(value: InvoiceEmailForm): value is InvoiceReminderForm {
    return "paymentVersion" in value;
  }
  const review = $derived(form && isReminderForm(form) ? form : undefined);
  const creditVersion = $derived(form && !isReminderForm(form) ? form.creditVersion : undefined);
  const lastReminder = $derived(deliveries.find((item) => item.kind === "reminder"));
  const waiting = $derived(reminder && !!lastReminder && isPending(lastReminder));
  const stale = $derived(
    reviewExpired ||
      (form && (form.version !== invoice.version || form.version !== latestVersion)) ||
      (form && !reminder && !!creditVersion !== !!settlement?.creditedHalere) ||
      (review &&
        (review.paymentVersion !== settlement?.paymentVersion ||
          review.outstandingHalere !== settlement?.outstandingHalere))
  );
  const missingReplyTo = $derived(
    form && !invoiceEmailInput.shape.replyTo.safeParse(form.replyTo).success
  );
  const previous = $derived.by(() => {
    if (!form) return;
    const { recipient, version } = form;
    return deliveries.find(
      (item) =>
        item.kind === (reminder ? "reminder" : "invoice") &&
        item.version === version &&
        item.recipient.toLowerCase() === recipient.trim().toLowerCase()
    );
  });
  const blocked = $derived(
    disabled ||
      waiting ||
      (reminder && !review) ||
      loading ||
      checkingHistory ||
      pending ||
      !form?.fromAddress ||
      missingReplyTo ||
      stale ||
      (previous && isPending(previous))
  );
  const invalidRecipient = $derived(
    submitted && !invoiceEmailInput.shape.recipient.safeParse(form?.recipient).success
  );
  const invalidSubject = $derived(
    submitted && !invoiceEmailInput.shape.subject.safeParse(form?.subject).success
  );
  const invalidMessage = $derived(
    submitted && !invoiceEmailInput.shape.message.safeParse(form?.message).success
  );

  async function prepare() {
    const current = ++sequence;
    problem = "";
    loading = true;
    try {
      const input = { organizationId: profile.id, id: invoice.id };
      const request = reminder ? getInvoiceReminderForm(input) : getInvoiceEmailForm(input);
      if (request.ready || request.error) await request.refresh();
      const data = await request;
      if (current !== sequence) return;
      latestVersion = data.version;
      if (form) {
        // Refresh sender settings without replacing the user's edits.
        form.fromAddress = data.fromAddress;
        form.replyTo = data.replyTo;
        if (!isReminderForm(data) && data.creditVersion !== creditVersion) reviewExpired = true;
        if (
          isReminderForm(data) &&
          (!review ||
            review.paymentVersion !== data.paymentVersion ||
            review.lastReminderId !== data.lastReminderId)
        )
          reviewExpired = true;
      } else {
        form = { ...data };
        originalRecipient = data.recipient;
      }
    } catch {
      if (current === sequence)
        problem = reminder
          ? "Upomínku nelze připravit. Ověřte připojení a zkontrolujte, jestli je faktura stále po splatnosti a zbývá ji doplatit."
          : "E-mail se nepodařilo připravit. Zkuste to znovu.";
    } finally {
      if (current === sequence) loading = false;
    }
  }

  async function checkHistory() {
    if (checkingHistory) return;
    checkingHistory = true;
    try {
      await refresh();
    } finally {
      checkingHistory = false;
    }
  }

  function toggle(value: boolean) {
    if (pending) return;
    open = value;
    if (open) {
      form = undefined;
      reviewExpired = false;
      submitted = false;
      void prepare();
      void checkHistory();
    } else {
      ++sequence;
    }
  }

  onMount(() => {
    if (onclose) {
      toggle(true);
    } else if (page.url.hash === (reminder ? "#upominka" : "#odeslat")) {
      replaceState(page.url.pathname + page.url.search, page.state);
      toggle(true);
    }
  });

  $effect(() => {
    if (open && missingReplyTo) return watchSupplierChanges(profile.id, () => void prepare());
  });

  async function send(event: SubmitEvent) {
    event.preventDefault();
    if (!open || !form || blocked) return;
    submitted = true;
    problem = "";
    const { recipient, subject, message, replyTo } = form;
    const parsed = invoiceEmailInput.safeParse({ recipient, subject, message, replyTo });
    if (!parsed.success) {
      await tick();
      document
        .getElementById(
          invalidRecipient ? "mail-recipient" : invalidSubject ? "mail-subject" : "mail-message"
        )
        ?.focus();
      return;
    }

    pending = true;
    let confirmed: InvoiceDelivery | undefined;
    const input = {
      organizationId: profile.id,
      id: invoice.id,
      version: form.version,
      ...(creditVersion ? { creditVersion } : {}),
      expectedFromAddress: form.fromAddress,
      ...parsed.data,
    };
    try {
      // An interrupted response may still have queued this exact message.
      const reminderInput = review
        ? {
            ...input,
            paymentVersion: review.paymentVersion,
            outstandingHalere: review.outstandingHalere,
            lastReminderId: review.lastReminderId,
          }
        : undefined;
      const key = JSON.stringify(reminderInput ?? input);
      if (attempt?.key !== key) attempt = { key, id: crypto.randomUUID() };
      const result = reminderInput
        ? await sendReminder({ ...reminderInput, requestId: attempt.id })
        : await sendEmail({ ...input, requestId: attempt.id });
      attempt = undefined;
      if (result.ok) {
        confirmed = result.record;
        open = false;
      } else if (reminder && result.reason === "conflict") {
        reviewExpired = true;
        await tick();
        staleNotice?.focus();
      } else if (reminder && result.reason === "duplicate") {
        problem = "Pro tuto fakturu už odesíláme e-mail. Zkontrolujte historii.";
      } else if (result.reason === "conflict" || result.reason === "invalid_input") {
        await prepare();
        if (stale) {
          await tick();
          staleNotice?.focus();
        } else if (!problem && !missingReplyTo && form.fromAddress) {
          problem =
            form.replyTo !== replyTo || form.fromAddress !== input.expectedFromAddress
              ? "Údaje odesílatele se změnily. Před odesláním je zkontrolujte."
              : emailError(result.reason);
        }
      } else {
        problem = emailError(result.reason);
      }
    } catch {
      problem = uncertain;
    } finally {
      pending = false;
      if (confirmed) void refresh(confirmed);
      else void checkHistory();
    }
  }
</script>

<Dialog.Root
  {open}
  onOpenChange={toggle}
  onOpenChangeComplete={(visible) => {
    if (!visible) onclose?.(!!stale);
  }}
>
  {#if !onclose}
    <Dialog.Trigger
      disabled={pending || waiting || disabled}
      class={buttonVariants({
        variant: reminder ? "outline" : "default",
        class: reminder
          ? "grow basis-0 px-2 max-md:h-11 noscript:hidden"
          : "max-md:h-11 max-sm:px-1.5 noscript:hidden",
      })}
    >
      {#if reminder}<BellRing />{waiting ? "Upomínka se odesílá" : "Poslat upomínku"}
      {:else}<Send class="max-[23rem]:hidden" />Odeslat e-mailem{/if}
    </Dialog.Trigger>
  {/if}
  <Dialog.Content
    {@attach fitDialog}
    showCloseButton={false}
    class="group/mail max-h-[calc(100dvh-2rem)] grid-rows-[minmax(0,1fr)] overflow-hidden p-0 max-sm:h-dvh max-sm:max-h-dvh max-sm:max-w-full max-sm:rounded-none sm:max-w-xl"
    onCloseAutoFocus={(event) => {
      if (onclose) event.preventDefault();
    }}
    onEscapeKeydown={(event) => {
      if (pending) event.preventDefault();
    }}
    onInteractOutside={(event) => {
      if (pending) event.preventDefault();
    }}
  >
    <form
      method="post"
      novalidate
      aria-busy={pending || loading || checkingHistory}
      onsubmit={send}
      class="grid min-h-0 min-w-0 grid-rows-[minmax(0,1fr)_auto]"
    >
      <!-- WebKit scrolls to the caret. When the keyboard opens, fitDialog
           scrolls the field itself, so extra bottom padding would hide the first line. -->
      <div
        class="relative grid min-w-0 content-start gap-4 overflow-y-auto overscroll-contain p-4 group-not-data-[over-keyboard]/mail:has-[textarea:focus]:scroll-pb-[min(14rem,45%)] sm:p-6"
      >
        <Dialog.Header class="pr-10 text-left">
          <Dialog.Title class="text-base leading-snug font-semibold">
            {reminder
              ? "Upomínka po splatnosti"
              : invoice.credit
                ? "Odeslat doklad e-mailem"
                : "Odeslat fakturu e-mailem"}
          </Dialog.Title>
          <Dialog.Description class="wrap-anywhere">
            {invoice.credit
              ? creditTitleForVatStatus(invoice.supplier.fields.vatStatus)
              : "Faktura"}
            {invoice.number} · {invoice.customer?.fields.name}
          </Dialog.Description>
        </Dialog.Header>
        {#if review && !stale}
          <div class="grid min-w-0 gap-1 rounded-md border p-3 text-[13px] wrap-anywhere">
            <div class="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
              <strong class="text-sm">Zbývá uhradit {money(review.outstandingHalere)}</strong>
              <span class="text-muted-foreground">Splatnost {date(invoice.dueDate)}</span>
            </div>
            <p>Zkontrolujte, zda už platba nedorazila.</p>
            {#if review.lastReminderStatus === "unknown"}
              <p role="alert" class="font-medium">
                Předchozí upomínka už mohla odejít. Ověřte to u příjemce.
              </p>
            {:else if review.lastReminderStatus === "bounced"}
              <p role="alert" class="font-medium">
                Předchozí upomínka se vrátila jako nedoručená. Zkontrolujte adresu příjemce.
              </p>
            {:else if waiting}
              <p role="status">Upomínku už odesíláme.</p>
            {:else if review.lastReminderStatus === "sent" && review.lastReminderAt}
              <p class="font-medium">
                Poslední upomínka odešla {date(review.lastReminderAt)}. Celkem odesláno {review.reminderCount}.
              </p>
            {:else if review.reminderCount}
              <p>Počet odeslaných upomínek: {review.reminderCount}</p>
            {/if}
          </div>
        {:else if !reminder && invoice.credit}
          <p class="rounded-md border p-3 text-[13px] wrap-anywhere">
            K faktuře {invoice.credit.originalNumber} ·
            <strong>{money(invoice.totals.grossHalere)}</strong>
          </p>
        {:else if !reminder && (settlement?.paidHalere || settlement?.creditedHalere)}
          <p role="status" class="rounded-md border p-3 text-[13px] wrap-anywhere">
            <strong>
              {settlement.outstandingHalere
                ? "Zbývá uhradit " + money(settlement.outstandingHalere) + "."
                : settlement.creditedHalere
                  ? "Odběratel už nemá nic doplácet."
                  : "Faktura už je uhrazená."}
            </strong>
            PDF uvádí celou částku faktury. Před odesláním zkontrolujte text e-mailu.
          </p>
        {/if}
        {#if form}
          <dl
            class="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 border-b pb-4 text-[13px] wrap-anywhere [&>dt]:text-muted-foreground"
          >
            <dt>Odesílatel</dt>
            <dd>
              {form.fromAddress
                ? invoice.supplier.fields.name + " přes Cinkbot <" + form.fromAddress + ">"
                : "Nenastaveno"}
            </dd>
            <dt>Odpovědi na</dt>
            <dd>{form.replyTo || "Chybí e-mail dodavatele"}</dd>
          </dl>
          {#if stale}
            <p role="alert" bind:this={staleNotice} tabindex="-1" class="text-destructive">
              {reminder
                ? "Faktura, úhrady nebo údaje pro odeslání se mezitím změnily. Upomínka neodešla."
                : invoice.credit
                  ? "Doklad se mezitím změnil."
                  : "Faktura nebo její opravné doklady se mezitím změnily. Před odesláním znovu zkontrolujte zprávu."}
              {#if onclose}
                <Dialog.Close class="font-medium underline underline-offset-2 max-md:min-h-11">
                  Zavřít a obnovit přehled
                </Dialog.Close>
              {:else}
                <a href={path} data-sveltekit-reload class="underline underline-offset-2">
                  {invoice.credit ? "Načíst aktuální doklad" : "Načíst aktuální fakturu"}
                </a>
              {/if}
            </p>
          {:else}
            {#if !form.fromAddress}
              <p role="alert">
                Odesílání e-mailů zatím není nastavené. Obraťte se na správce aplikace.
              </p>
            {/if}
            {#if missingReplyTo}
              <div class="grid gap-1">
                <p>Aby mohl příjemce odpovědět, potřebujeme platný e-mail dodavatele.</p>
                {#if profile.role === "owner"}
                  <a
                    href={viewHref(profile.slug, "supplier")}
                    target="_blank"
                    rel="noopener"
                    class="inline-flex min-h-8 w-fit items-center gap-1 font-medium underline underline-offset-2 max-md:min-h-11"
                  >
                    Doplnit e-mail v nastavení <ExternalLink class="size-3.5 shrink-0" />
                  </a>
                {:else}
                  <p>Požádejte vlastníka profilu o doplnění e-mailu ve fakturačních údajích.</p>
                {/if}
              </div>
            {/if}
            {#if missingReplyTo || !form.fromAddress}
              <Button
                variant="outline"
                class="w-fit max-md:h-11"
                disabled={loading}
                onclick={prepare}
              >
                <RefreshCw class={loading ? "animate-spin motion-reduce:animate-none" : ""} />
                {loading ? "Kontroluji…" : "Zkontrolovat znovu"}
              </Button>
            {/if}
            <Field.Field data-invalid={invalidRecipient} class="min-w-0 gap-2">
              <Field.Label for="mail-recipient">Příjemce</Field.Label>
              <Input
                id="mail-recipient"
                type="email"
                autocomplete="off"
                placeholder="jmeno@firma.cz"
                bind:value={form.recipient}
                required
                maxlength={254}
                disabled={pending}
                class="max-md:h-11"
                aria-invalid={invalidRecipient}
                aria-describedby={invalidRecipient || form.recipient !== originalRecipient
                  ? "mail-recipient-hint"
                  : undefined}
              />
              {#if contactEmail && contactEmail !== invoice.customer?.fields.email && contactEmail !== form.recipient}
                <p class="text-[13px] wrap-anywhere text-muted-foreground">
                  U kontaktu je teď <strong class="text-foreground">{contactEmail}</strong>.
                  <button
                    type="button"
                    class="font-medium text-foreground underline underline-offset-2"
                    disabled={pending}
                    onclick={() => {
                      if (form && contactEmail) form.recipient = contactEmail;
                    }}
                  >
                    Použít adresu z kontaktu
                  </button>
                </p>
              {/if}
              {#if invalidRecipient}
                <Field.Error id="mail-recipient-hint">
                  Zadejte jednu platnou e-mailovou adresu.
                </Field.Error>
              {:else if form.recipient !== originalRecipient}
                <Field.Description id="mail-recipient-hint" class="text-[13px]">
                  Změna adresy platí jen pro tento e-mail.
                </Field.Description>
              {/if}
            </Field.Field>
            <Field.Field data-invalid={invalidSubject} class="min-w-0 gap-2">
              <Field.Label for="mail-subject">Předmět</Field.Label>
              <Input
                id="mail-subject"
                bind:value={form.subject}
                required
                maxlength={200}
                disabled={pending}
                class="max-md:h-11"
                aria-invalid={invalidSubject}
                aria-describedby={invalidSubject ? "mail-subject-error" : undefined}
              />
              {#if invalidSubject}
                <Field.Error id="mail-subject-error">
                  Zadejte předmět na jednom řádku, nejvýše 200 znaků.
                </Field.Error>
              {/if}
            </Field.Field>
            <Field.Field data-invalid={invalidMessage} class="min-w-0 gap-2">
              <Field.Label for="mail-message">Zpráva</Field.Label>
              <Textarea
                id="mail-message"
                bind:value={form.message}
                required
                maxlength={10000}
                disabled={pending}
                class="max-h-60 min-h-36 resize-y"
                aria-invalid={invalidMessage}
                aria-describedby={invalidMessage ? "mail-message-error" : undefined}
              />
              {#if invalidMessage}
                <Field.Error id="mail-message-error">
                  Napište zprávu o délce nejvýše 10 000 znaků.
                </Field.Error>
              {/if}
            </Field.Field>
            {#if reminder}
              <p class="text-[13px] text-muted-foreground">
                Upomínka odejde bez přílohy. {#if settlement?.paidHalere || settlement?.creditedHalere}
                  Původní PDF uvádí celou částku faktury.{/if}
              </p>
            {:else}
              <InvoicePdfLink
                {path}
                version={form.version}
                class={buttonVariants({ variant: "outline", class: "w-fit max-md:h-11" })}
              >
                PDF · verze {form.version}
              </InvoicePdfLink>
            {/if}
            {#if historyError && !checkingHistory}
              <p role="alert">
                Nepodařilo se načíst historii e-mailů.
                <Button
                  variant="link"
                  class="h-auto p-0 underline max-md:h-11"
                  onclick={checkHistory}
                >
                  Načíst historii znovu
                </Button>
              </p>
            {:else if !reminder && previous && isPending(previous)}
              <p role="status">Tuto verzi už na stejnou adresu odesíláme.</p>
            {:else if !reminder && previous?.status === "sent"}
              <p role="status">
                Tuto verzi jsme už na stejnou adresu odeslali. Můžete ji poslat znovu.
              </p>
            {:else if !reminder && previous?.status === "bounced"}
              <p role="alert">
                Na tuto adresu se zprávu nepodařilo doručit. Zkontrolujte ji před dalším odesláním.
              </p>
            {:else if !reminder && previous?.status === "unknown"}
              <p role="status">Předchozí e-mail už mohl odejít. Ověřte to nejdřív u příjemce.</p>
            {/if}
          {/if}
        {:else if loading}
          <div
            role="status"
            class="grid gap-4 transition-opacity delay-150 duration-100 starting:opacity-0"
          >
            <p
              class="flex h-16 items-center gap-2 rounded-md bg-muted/50 px-3 text-muted-foreground"
            >
              <LoaderCircle class="size-4 animate-spin motion-reduce:animate-none" />Připravuji
              e-mail…
            </p>
            <div
              class="grid gap-4 [&_[data-slot=skeleton]]:motion-reduce:animate-none"
              aria-hidden="true"
            >
              {#each ["h-9 max-md:h-11", "h-9 max-md:h-11", "h-36"] as height}
                <div class="grid gap-2">
                  <Skeleton class="h-4 w-16" />
                  <Skeleton class={height} />
                </div>
              {/each}
              <Skeleton class="h-9 w-36 max-md:h-11" />
            </div>
          </div>
        {:else}
          <Button variant="outline" class="w-fit max-md:h-11" onclick={prepare}>
            Načíst znovu
          </Button>
        {/if}
        <Dialog.Close
          disabled={pending}
          aria-label="Zavřít"
          class={buttonVariants({
            variant: "ghost",
            size: "icon-sm",
            class: "absolute top-2 right-2 max-md:size-11 md:top-4 md:right-4",
          })}
        >
          <X />
        </Dialog.Close>
      </div>
      <div
        class="grid gap-3 border-t p-4 max-sm:pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6"
      >
        {#if form && checkingHistory}
          <p role="status" class="flex items-center gap-2 text-muted-foreground">
            <LoaderCircle class="size-4 animate-spin motion-reduce:animate-none" />Kontroluji
            historii odeslání…
          </p>
        {/if}
        {#if problem}<p role="alert" class="text-destructive">{problem}</p>{/if}
        <Dialog.Footer class="flex-row flex-wrap justify-end">
          <Dialog.Close
            disabled={pending}
            class={buttonVariants({ variant: "outline", class: "max-md:h-11" })}
          >
            Zrušit
          </Dialog.Close>
          <Button type="submit" class="max-md:h-11" disabled={!!blocked}>
            {#if pending}<LoaderCircle
                class="animate-spin motion-reduce:animate-none"
              />Odesílám…{:else}<Send />{reminder ? "Odeslat upomínku" : "Odeslat e-mail"}{/if}
          </Button>
        </Dialog.Footer>
      </div>
    </form>
  </Dialog.Content>
</Dialog.Root>
