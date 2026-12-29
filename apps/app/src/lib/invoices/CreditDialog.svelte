<script lang="ts">
  import { fitDialog } from "../components/viewport.ts";
  import { tick } from "svelte";
  import { goto } from "$app/navigation";
  import { ChevronDown, FileMinus2, LoaderCircle, X } from "@lucide/svelte";
  import {
    calculateLineTotals,
    invoiceLine,
    creditLineTotals,
    creditNoteInput,
    creditTitle,
    type Invoice,
    type InvoiceDetail,
    type InvoiceSettlement,
  } from "@cinkbot/core/invoice";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Dialog from "@cinkbot/ui/dialog";
  import * as Field from "@cinkbot/ui/field";
  import * as InputGroup from "@cinkbot/ui/input-group";
  import { Textarea } from "@cinkbot/ui/textarea";
  import DatePicker from "../components/DatePicker.svelte";
  import { parsePrice, priceText } from "../directory/price.ts";
  import { issueCreditNote } from "../invoices.remote.ts";
  import { invoiceHref } from "../navigation.ts";
  import { date, money, today } from "./format.ts";

  let {
    invoice,
    remaining,
    settlement,
    slug,
  }: {
    invoice: Invoice;
    remaining: NonNullable<InvoiceDetail["creditable"]>;
    settlement: InvoiceSettlement;
    slug: string;
  } = $props();

  const payer = $derived(invoice.supplier.fields.vatStatus === "payer");
  const earliest = $derived(invoice.taxDate || invoice.issueDate);
  const firstPossible = $derived(
    payer && earliest > invoice.issueDate ? earliest : invoice.issueDate
  );
  let open = $state(false);
  let title = $state<HTMLElement | null>(null);
  let showLines = $state(false);
  let reason = $state("");
  let issueDate = $state("");
  let taxDate = $state("");
  let taxDateLinked = true;
  let amounts = $state<Record<string, string>>({});
  let pending = $state(false);
  let submitted = $state(false);
  let problem = $state("");
  let conflict = $state(false);
  let version = $state(0);
  let paymentVersion = $state(0);
  let retry: { key: string; requestId: string } | undefined;
  const stale = $derived(
    conflict || invoice.version !== version || settlement.paymentVersion !== paymentVersion
  );

  function fillAmounts(clear: boolean) {
    amounts = Object.fromEntries(
      remaining.map((row) => [row.id, clear ? "0" : priceText(row.netHalere)])
    );
  }

  function toggle(value: boolean) {
    if (pending) return;
    if (value) {
      version = invoice.version;
      paymentVersion = settlement.paymentVersion;
      issueDate = today();
      taxDateLinked = true;
      taxDate = payer ? issueDate : "";
      showLines = false;
      fillAmounts(false);
      reason = problem = "";
      submitted = conflict = false;
      retry = undefined;
    }
    open = value;
  }

  function setIssueDate(value: string) {
    issueDate = value;
    if (!creditNoteInput.shape.issueDate.safeParse(value).success) return;
    if (payer && taxDateLinked) taxDate = value;
  }

  function setTaxDate(value: string) {
    taxDateLinked = false;
    taxDate = value;
  }

  const reasonError = $derived(
    submitted && !creditNoteInput.shape.reason.safeParse(reason).success
  );
  const issueError = $derived(
    submitted &&
      (!creditNoteInput.shape.issueDate.safeParse(issueDate).success ||
        issueDate < firstPossible ||
        issueDate > today())
  );
  const taxError = $derived(
    submitted &&
      payer &&
      (!creditNoteInput.shape.issueDate.safeParse(taxDate).success ||
        taxDate < earliest ||
        (!issueError && taxDate > issueDate))
  );

  const items = $derived(new Map(invoice.items.map((item) => [item.id, item])));
  const rows = $derived(
    remaining
      .filter((line) => line.netHalere > 0)
      .map((line) => {
        const item = items.get(line.id)!;
        const amount = parsePrice(amounts[line.id] ?? "");
        const error =
          amount === null
            ? "Zadejte částku s nejvýše dvěma desetinnými místy."
            : amount > line.netHalere
              ? "Zbývá jen " + money(line.netHalere) + "."
              : amount !== calculateLineTotals(item).netHalere &&
                  !invoiceLine.shape.priceHalere.safeParse(amount).success
                ? "Částečnou opravu nad 999 999 999 999,99 Kč rozdělte do více dokladů."
                : "";
        const totals = error || !amount ? null : creditLineTotals(line, amount, item.vatRate);
        return { item, line, error, totals };
      })
  );
  const invalid = $derived(rows.some((row) => row.error));
  const full = $derived(rows.every(({ line, totals }) => totals?.netHalere === line.netHalere));
  const net = $derived(rows.reduce((sum, row) => sum + (row.totals?.netHalere ?? 0), 0));
  const vat = $derived(rows.reduce((sum, row) => sum + (row.totals?.vatHalere ?? 0), 0));
  const gross = $derived(net + vat);
  const after = $derived(settlement.outstandingHalere - settlement.overpaidHalere - gross);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (pending || stale || !open) return;
    submitted = true;
    problem = "";
    if (reasonError || issueError || taxError || invalid || !gross) {
      if (invalid || !gross) showLines = true;
      const form = event.currentTarget as HTMLFormElement;
      await tick();
      form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    const input = {
      organizationId: invoice.organizationId,
      id: invoice.id,
      version,
      paymentVersion,
      issueDate,
      taxDate,
      reason: reason.trim(),
      lines: rows.flatMap(({ line, totals }) =>
        totals ? [{ id: line.id, netHalere: totals.netHalere }] : []
      ),
    };
    const key = JSON.stringify(input);
    if (retry?.key !== key) retry = { key, requestId: crypto.randomUUID() };
    pending = true;
    try {
      const result = await issueCreditNote({ ...input, requestId: retry.requestId });
      if (result.ok) {
        await goto(invoiceHref(slug, result.record.id));
        return;
      }
      retry = undefined;
      if (result.reason === "conflict" || result.reason === "not_found") conflict = true;
      else
        problem = {
          duplicate: "Další číslo dokladu není dostupné. Zkontrolujte číselnou řadu.",
          access_denied: "K vystavení dokladu nemáte oprávnění.",
          invalid_input: "Zkontrolujte data, důvod opravy a částky u položek.",
          rate_limited: "Příliš mnoho požadavků. Zkuste to později.",
        }[result.reason];
    } catch {
      problem =
        "Výsledek se nepodařilo ověřit. Zopakujte stejnou akci nebo obnovte původní fakturu.";
    }
    pending = false;
  }
</script>

<Dialog.Root {open} onOpenChange={toggle}>
  <Dialog.Trigger
    class={buttonVariants({
      variant: "outline",
      class: "max-md:h-11 max-sm:px-1 noscript:hidden",
    })}
    aria-label={payer ? "Vystavit dobropis" : "Stornovat"}
  >
    <FileMinus2 class="max-[26rem]:hidden" />
    {#if payer}
      <span class="sm:hidden">Dobropis</span>
      <span class="hidden sm:inline">Vystavit dobropis</span>
    {:else}
      Stornovat
    {/if}
  </Dialog.Trigger>
  <Dialog.Content
    {@attach fitDialog}
    mobileSheet
    showCloseButton={false}
    class="group/credit max-h-[calc(100dvh-2rem)] grid-rows-[minmax(0,1fr)] overflow-hidden p-0 max-sm:overflow-hidden max-sm:p-0 max-sm:pb-0 sm:max-w-xl"
    onOpenAutoFocus={(event) => {
      if (title) {
        event.preventDefault();
        const target = matchMedia("(pointer: coarse)").matches
          ? title
          : document.getElementById("credit-reason");
        target?.focus({ preventScroll: true });
      }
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
      onsubmit={submit}
      aria-busy={pending}
      class="grid min-h-0 min-w-0 grid-rows-[minmax(0,1fr)_auto] overflow-y-auto group-data-[over-keyboard]/credit:block [@media(max-height:36rem)]:block"
    >
      <div class="grid min-w-0 content-start gap-4 overflow-y-auto p-4 sm:gap-3 sm:px-6 sm:py-5">
        <Dialog.Header class="relative pr-9 text-left">
          <Dialog.Title tabindex={-1} bind:ref={title} class="text-base outline-none">
            {payer ? "Vystavit dobropis" : "Stornovat fakturu"}
          </Dialog.Title>
          <Dialog.Description class="wrap-anywhere">
            {payer ? creditTitle(invoice) + " k faktuře" : "Faktura"}
            {invoice.number} · {invoice.customer?.fields.name}
          </Dialog.Description>
          <Dialog.Close
            disabled={pending}
            aria-label="Zavřít"
            type="button"
            class={buttonVariants({
              variant: "ghost",
              size: "icon-sm",
              class: "absolute -top-2 -right-2 max-md:size-11",
            })}
          >
            <X />
          </Dialog.Close>
        </Dialog.Header>
        <Field.Field class="gap-2" data-invalid={reasonError}>
          <Field.Label for="credit-reason">Důvod opravy</Field.Label>
          <Textarea
            id="credit-reason"
            bind:value={reason}
            disabled={pending}
            required
            rows={2}
            maxlength={500}
            aria-invalid={reasonError}
            aria-describedby="credit-reason-hint"
            class="max-h-40 min-h-16 resize-y"
          />
          {#if reasonError}
            <Field.Error id="credit-reason-hint">
              {reason.trim()
                ? "Odstraňte nepovolený znak z důvodu opravy."
                : "Doplňte důvod opravy."}
            </Field.Error>
          {:else}
            <Field.Description id="credit-reason-hint">
              Důvod se zobrazí na dokladu.
            </Field.Description>
          {/if}
        </Field.Field>
        <div class="grid min-w-0 gap-4 sm:grid-cols-2">
          <Field.Field class="min-w-0 gap-2" data-invalid={issueError}>
            <Field.Label for="credit-issue-date">Datum vystavení</Field.Label>
            <DatePicker
              id="credit-issue-date"
              label="Datum vystavení"
              bind:value={() => issueDate, setIssueDate}
              max={today()}
              disabled={pending}
              invalid={issueError}
              describedBy={issueError ? "credit-issue-error" : undefined}
            />
            {#if issueError}
              <Field.Error id="credit-issue-error">
                {#if firstPossible > today()}
                  Doklad můžete vystavit nejdřív {date(firstPossible)}.
                {:else}
                  Zvolte datum od {date(firstPossible)} do dneška.
                {/if}
              </Field.Error>
            {/if}
          </Field.Field>
          {#if payer}
            <Field.Field class="min-w-0 gap-2" data-invalid={taxError}>
              <Field.Label for="credit-tax-date">DUZP opravy</Field.Label>
              <DatePicker
                id="credit-tax-date"
                label="DUZP opravy"
                bind:value={() => taxDate, setTaxDate}
                max={creditNoteInput.shape.issueDate.safeParse(issueDate).success
                  ? issueDate
                  : today()}
                disabled={pending}
                invalid={taxError}
                describedBy={taxError ? "credit-tax-error" : undefined}
              />
              {#if taxError}
                <Field.Error id="credit-tax-error">
                  Zvolte datum od {date(earliest)} do vystavení dokladu.
                </Field.Error>
              {/if}
            </Field.Field>
          {/if}
        </div>
        {#if rows.length > 1}
          <button
            type="button"
            class="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg bg-muted/60 px-3 py-2 text-left hover:bg-muted"
            aria-expanded={showLines}
            disabled={pending}
            onclick={() => (showLines = !showLines)}
          >
            <span class="font-medium">
              {invalid || !gross
                ? "Zkontrolujte částky"
                : full
                  ? settlement.creditedHalere
                    ? "Zbývající část faktury"
                    : "Celá faktura"
                  : "Částečná oprava"}
            </span>
            <span class="flex items-center gap-1 text-[13px] text-muted-foreground">
              {showLines ? "Skrýt rozpis" : "Upravit částky"}
              <ChevronDown class={showLines ? "size-4 rotate-180" : "size-4"} />
            </span>
          </button>
        {/if}
        {#if rows.length < 2 || showLines}
          <section class="min-w-0 space-y-1">
            <div class="flex flex-wrap items-center justify-between gap-x-2">
              <h3 class="font-semibold">{payer ? "Částky bez DPH" : "Částky ke stornu"}</h3>
              {#if rows.length > 1}
                <Button
                  type="button"
                  variant="link"
                  class="h-auto p-0 text-[13px] underline max-md:h-11"
                  disabled={pending}
                  onclick={() => fillAmounts(!!gross || invalid)}
                >
                  {gross || invalid ? "Vynulovat vše" : "Doplnit vše"}
                </Button>
              {/if}
            </div>
            <p class="text-[13px] text-muted-foreground">
              {rows.length > 1 ? "Nulou položku vynecháte." : "Pro částečnou opravu částku snižte."}
            </p>
            <ul class="divide-y">
              {#each rows as { item, line, totals, error }, index (item.id)}
                {@const id = "credit-line-" + item.id}
                {@const empty = submitted && !invalid && !gross && !index}
                <li
                  class="grid min-w-0 items-center gap-x-3 gap-y-1 py-2 last:pb-0 min-[23rem]:grid-cols-[minmax(0,1fr)_minmax(8rem,40%)] sm:grid-cols-[minmax(0,1fr)_10rem]"
                >
                  <div class="min-w-0 wrap-anywhere">
                    <Field.Label for={id}>{item.name}</Field.Label>
                    {#if item.description}
                      <p class="line-clamp-2 text-[13px] text-muted-foreground">
                        {item.description}
                      </p>
                    {/if}
                    <p id={id + "-hint"} class="mt-1 text-[13px] text-muted-foreground">
                      Zbývá {money(line.netHalere)}{payer ? " · DPH " + item.vatRate + " %" : ""}
                    </p>
                  </div>
                  <InputGroup.Root class="min-w-0 max-md:h-11">
                    <InputGroup.Input
                      {id}
                      bind:value={amounts[item.id]}
                      inputmode="decimal"
                      autocomplete="off"
                      maxlength={30}
                      class="min-w-0 text-right tabular-nums"
                      disabled={pending}
                      aria-invalid={!!error || empty}
                      aria-describedby={id + (error || empty ? "-error" : "-hint")}
                      onfocus={(event) => event.currentTarget.select()}
                    />
                    <InputGroup.Addon align="inline-end">
                      <InputGroup.Text>Kč</InputGroup.Text>
                    </InputGroup.Addon>
                  </InputGroup.Root>
                  {#if error || empty}
                    <Field.Error class="col-span-full" id={id + "-error"}>
                      {error || "Zadejte alespoň jednu kladnou částku."}
                    </Field.Error>
                  {:else if payer && totals}
                    <p
                      class="col-span-full text-right text-[13px] text-muted-foreground tabular-nums"
                    >
                      S DPH {money(-totals.grossHalere)}
                    </p>
                  {/if}
                </li>
              {/each}
            </ul>
          </section>
        {/if}
      </div>
      <div
        class="grid min-w-0 gap-3 border-t p-4 max-sm:pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6"
      >
        <div aria-live="polite" class="grid gap-1 wrap-anywhere tabular-nums">
          {#if stale}
            <p role="alert" class="text-destructive">
              Faktura nebo úhrady se mezitím změnily.
              <a
                class="underline underline-offset-2"
                href={invoiceHref(slug, invoice.id)}
                data-sveltekit-reload
              >
                Obnovit fakturu
              </a>
            </p>
          {:else if invalid}
            <p class="text-destructive">Zkontrolujte částky u položek.</p>
          {:else}
            {#if payer}
              <p class="flex flex-wrap justify-between gap-x-3 text-[13px] text-muted-foreground">
                <span>Bez DPH {money(-net)}</span>
                <span>DPH {money(-vat)}</span>
              </p>
            {/if}
            <p class="flex flex-wrap justify-between gap-x-3 text-base font-semibold">
              <span>{payer ? "Dobropis celkem" : "Storno celkem"}</span>
              <span>{money(-gross)}</span>
            </p>
            <p class="flex flex-wrap justify-between gap-x-3">
              <span>{after < 0 ? "Po opravě vrátit odběrateli" : "Po opravě zbývá uhradit"}</span>
              <strong>{money(Math.abs(after))}</strong>
            </p>
          {/if}
        </div>
        <p class="text-[13px] text-muted-foreground">
          Po vystavení už nelze fakturu ani doklad upravit. Peníze ani e-mail se neodešlou.
        </p>
        {#if problem}<p role="alert" class="text-destructive">{problem}</p>{/if}
        <Dialog.Footer class="flex-row flex-wrap justify-end">
          <Dialog.Close
            type="button"
            disabled={pending}
            class={buttonVariants({ variant: "outline", class: "max-md:h-11" })}
          >
            Zrušit
          </Dialog.Close>
          <Button type="submit" class="max-md:h-11" disabled={pending || stale}>
            {#if pending}
              <LoaderCircle class="animate-spin motion-reduce:animate-none" />Vystavuji…
            {:else}
              {payer ? "Vystavit dobropis" : "Vystavit storno"}
            {/if}
          </Button>
        </Dialog.Footer>
      </div>
    </form>
  </Dialog.Content>
</Dialog.Root>
