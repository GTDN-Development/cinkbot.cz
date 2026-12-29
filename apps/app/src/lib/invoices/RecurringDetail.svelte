<script lang="ts">
  import { goto } from "$app/navigation";
  import { ArrowLeft, Check, CircleAlert, Copy, Pause, Pencil, Play, Trash2 } from "@lucide/svelte";
  import { firstOnOrAfter, periodLabel, type RecurringInvoice } from "@cinkbot/core/recurring";
  import * as Alert from "@cinkbot/ui/alert";
  import * as AlertDialog from "@cinkbot/ui/alert-dialog";
  import { Badge } from "@cinkbot/ui/badge";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Card from "@cinkbot/ui/card";
  import { count } from "../dashboard/format.ts";
  import { customerHref, recurringHref, viewHref } from "../navigation.ts";
  import { changeRecurring } from "../recurring.remote.ts";
  import type { WorkspaceData } from "../workspace.ts";
  import { date } from "./format.ts";
  import ConfirmRecurringEmail from "./ConfirmRecurringEmail.svelte";
  import InvoiceBreakdown from "./InvoiceBreakdown.svelte";
  import InvoiceQuickActions from "./InvoiceQuickActions.svelte";
  import InvoiceRows from "./InvoiceRows.svelte";
  import { sortColumns, type InvoiceOrder } from "./invoice-sorting.ts";
  import InvoiceSortMenu from "./InvoiceSortMenu.svelte";
  import type { InvoiceRowList } from "./list-rows.ts";
  import { deliveryProblem, recurringClock, recurringUrl, watchRecurring } from "./recurring.ts";
  import RecurringPages from "./RecurringPages.svelte";

  let {
    profile,
    template,
    namedAccount,
    invoices,
    order,
    offset,
    limit,
  }: {
    profile: WorkspaceData["profile"];
    template: RecurringInvoice;
    namedAccount?: { number: string; label: string };
    invoices: InvoiceRowList;
    order: InvoiceOrder;
    offset: number;
    limit: number;
  } = $props();

  function sortHref(by: InvoiceOrder) {
    return recurringUrl(recurringHref(profile.slug, template.id), "", limit, 0, by) + "#faktury";
  }
  const list = $derived(viewHref(profile.slug, "recurring"));
  const customer = $derived(template.customer.fields);
  const editable = $derived(profile.role !== "accountant");
  const active = $derived(template.status === "active" && !template.problem);
  const paused = $derived(template.status === "paused");
  const ended = $derived(template.status === "ended");
  const clock = $derived(recurringClock());
  const next = $derived(
    paused ? firstOnOrAfter(template.nextDate, template.interval, clock.day) : template.nextDate
  );
  const expired = $derived(!!template.endDate && next > template.endDate);
  const resumeEmail = $derived(paused && !expired && !!template.sendTime);
  const immediate = $derived(resumeEmail && next === clock.day && template.sendTime! <= clock.time);
  const address = $derived(
    [customer.street, [customer.postalCode, customer.city].filter(Boolean).join(" ")]
      .filter(Boolean)
      .join(", ")
  );
  let quickActions = $state<InvoiceQuickActions>();
  let historyTitle: HTMLElement;
  let pending = $state(false);
  let deleting = $state(false);
  let confirming = $state(false);
  let problem = $state("");
  const refresh = watchRecurring(() => pending || deleting || confirming);

  async function change(action: "pause" | "resume" | "delete", confirmed = false) {
    if (pending || !editable) return;
    if (action === "resume" && resumeEmail && !confirmed) {
      if (!customer.email) {
        problem = "Odběratel nemá e-mail. Doplňte ho v kontaktu nebo v šabloně vypněte odesílání.";
        return;
      }
      const now = recurringClock();
      if (next === now.day && template.sendTime! <= now.time) {
        confirming = true;
        return;
      }
    }
    pending = true;
    problem = "";
    try {
      const { id, version } = template;
      const result = await changeRecurring({
        organizationId: profile.id,
        id,
        version,
        action,
        ...(action === "resume" && resumeEmail && { expectedRecipient: customer.email }),
      });
      if (!result.ok) {
        problem =
          deliveryProblem(result.issues) ??
          (result.reason === "access_denied"
            ? action === "resume" && resumeEmail
              ? "K obnovení potřebujete oprávnění spravovat pravidelné faktury i odesílat faktury e-mailem."
              : "Nemáte oprávnění měnit pravidelné faktury."
            : "Šablona se mezitím změnila nebo už není dostupná. Obnovte stránku.");
        if (result.issues?.some((issue) => issue.field === "expectedRecipient")) await refresh();
      } else if (action === "delete") {
        deleting = false;
        await goto(list, { replace: true });
      } else {
        await refresh();
      }
    } catch {
      problem = "Změnu se nepodařilo ověřit. Zkontrolujte připojení a obnovte stránku.";
    } finally {
      pending = false;
    }
  }
</script>

<svelte:head>
  <title>{template.name} · Pravidelné faktury · {profile.name} · Cinkbot</title>
</svelte:head>

<header class="mb-5">
  <Button
    href={list}
    variant="ghost"
    size="sm"
    class="mb-1 -ml-2 text-muted-foreground max-md:h-11"
  >
    <ArrowLeft />Pravidelné faktury
  </Button>
  <div class="flex flex-wrap items-end justify-between gap-3">
    <div class="min-w-0" aria-live="polite">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h1 class="text-2xl font-semibold tracking-tight wrap-anywhere">{template.name}</h1>
        {#if active}
          <Badge
            variant="secondary"
            class="dark:bg-secondary dark:text-secondary-foreground bg-lime text-plum dark:[&_svg]:text-lime"
          >
            <Check data-icon="inline-start" />Aktivní
          </Badge>
        {:else if paused}
          <Badge variant="secondary"><Pause data-icon="inline-start" />Pozastavená</Badge>
        {:else if ended}
          <Badge variant="outline">Ukončená</Badge>
        {:else}
          <Badge variant="destructive"><CircleAlert data-icon="inline-start" />Ke kontrole</Badge>
        {/if}
      </div>
      <p class="mt-1 text-muted-foreground">
        {#if active}
          {template.sendTime ? "Příští vystavení a odeslání" : "Příští vystavení"}
          <time class="font-medium whitespace-nowrap text-foreground" datetime={template.nextDate}>
            {date(template.nextDate)}
          </time>
          {#if template.sendTime}
            v <time class="font-medium text-foreground" datetime={template.sendTime}>
              {template.sendTime}
            </time>
          {/if}
        {:else if paused}
          {#if expired}
            Po obnovení se šablona ukončí. Do konce období už nezbývá žádný termín.
          {:else if immediate}
            Po obnovení se faktura vystaví a odešle hned.
          {:else}
            Po obnovení se další faktura {template.sendTime ? "vystaví a odešle" : "vystaví"}
            <time class="font-medium text-foreground" datetime={next}>
              {date(next)}
            </time>{template.sendTime ? " v " + template.sendTime : ""}. Vynechané termíny se
            přeskočí.
          {/if}
        {:else if ended}
          Další faktury se už nevystaví.
        {:else}
          Termín ke kontrole <time datetime={template.nextDate}>{date(template.nextDate)}</time>
        {/if}
      </p>
    </div>
    {#if editable}
      <div
        class="flex flex-wrap items-center gap-2 max-sm:grid max-sm:w-full max-sm:grid-cols-2"
        aria-busy={pending}
      >
        {#if !ended}
          <Button
            href={recurringHref(profile.slug, template.id, "edit")}
            disabled={pending}
            class="max-md:h-11"
          >
            <Pencil />Upravit
          </Button>
          <Button
            variant="outline"
            class="h-auto min-h-9 whitespace-normal max-md:min-h-11 max-sm:px-2 noscript:hidden"
            disabled={pending}
            onclick={() => change(paused ? "resume" : "pause")}
          >
            {#if paused}<Play />{resumeEmail ? "Obnovit odesílání" : "Obnovit"}{:else}<Pause
              />Pozastavit{/if}
          </Button>
        {/if}
        <Button
          href={recurringHref(profile.slug, template.id, "copy")}
          variant={ended ? "default" : "outline"}
          class="max-md:h-11"
          disabled={pending}
        >
          <Copy />Duplikovat
        </Button>
        <AlertDialog.Root
          open={deleting}
          onOpenChange={(value) => {
            if (!pending) {
              deleting = value;
              problem = "";
            }
          }}
        >
          <AlertDialog.Trigger
            disabled={pending}
            class={buttonVariants({
              variant: "ghost",
              class: "text-destructive max-md:h-11 noscript:hidden",
            })}
          >
            <Trash2 />Smazat
          </AlertDialog.Trigger>
          <AlertDialog.Content class="max-h-[calc(100dvh-2rem)] overflow-y-auto">
            <AlertDialog.Header>
              <AlertDialog.Title>Smazat pravidelnou fakturu?</AlertDialog.Title>
              <AlertDialog.Description class="wrap-anywhere">
                Šablonu „{template.name}“ smažete natrvalo. Už vystavené faktury zůstanou v přehledu
                faktur.
                {#if template.sendTime && template.lastDate}Smazání nezruší e-maily čekající na
                  odeslání.{/if}
              </AlertDialog.Description>
            </AlertDialog.Header>
            {#if problem}<p role="alert" class="text-destructive text-sm">{problem}</p>{/if}
            <AlertDialog.Footer>
              <AlertDialog.Cancel disabled={pending} class="max-md:h-11">Zrušit</AlertDialog.Cancel>
              <Button
                variant="destructive"
                class="max-md:h-11"
                disabled={pending}
                onclick={() => change("delete")}
              >
                {pending ? "Mažu…" : "Smazat šablonu"}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Content>
        </AlertDialog.Root>
      </div>
    {/if}
  </div>
  {#if problem && !deleting}<p role="alert" class="text-destructive mt-2 text-sm">{problem}</p>{/if}
</header>

<div class="grid min-w-0 gap-4">
  {#if template.problem || template.status === "blocked"}
    <Alert.Root variant="destructive">
      <CircleAlert />
      <Alert.Title>
        {template.status === "blocked"
          ? "Vystavování je zastavené"
          : "Před příštím termínem je potřeba oprava"}
      </Alert.Title>
      <Alert.Description>
        {template.problem}
        {#if !editable}
          Požádejte o opravu vlastníka nebo fakturanta.
        {:else if template.status === "blocked"}
          Po opravě šablonu znovu uložte, aby se vystavování obnovilo.
        {:else}
          Pokud problém přetrvá, faktura se v plánovaném termínu nevystaví.
        {/if}
      </Alert.Description>
    </Alert.Root>
  {/if}
  <Card.Root size="sm">
    <Card.Content class="grid gap-5 wrap-anywhere md:grid-cols-3">
      <section class="space-y-1">
        <h2 class="mb-2 text-[13px] font-medium text-muted-foreground">Odběratel</h2>
        <a
          class="font-semibold underline underline-offset-2 max-md:relative max-md:inline-block max-md:max-w-full max-md:after:absolute max-md:after:-inset-2.5"
          href={customerHref(profile.slug, template.customerId)}
        >
          {customer.name}
        </a>
        {#if address}<p>{address}</p>{/if}
        {#if customer.ico || customer.dic}
          <p class="text-[13px] text-muted-foreground">
            {#if customer.ico}IČO {customer.ico}{/if}
            {#if customer.ico && customer.dic}
              ·
            {/if}
            {#if customer.dic}DIČ {customer.dic}{/if}
          </p>
        {/if}
        {#if template.sendTime}
          <h3 class="pt-2 text-[13px] font-medium text-muted-foreground">Příjemce PDF</h3>
          <p>{customer.email || "Chybí e-mail v kontaktu"}</p>
        {/if}
      </section>
      <section>
        <h2 class="mb-2 text-[13px] font-medium text-muted-foreground">Vystavování</h2>
        <dl
          class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 tabular-nums [&>dd]:font-medium [&>dd]:max-md:text-right [&>dt]:text-muted-foreground"
        >
          <dt>Perioda</dt>
          <dd>{periodLabel(template.interval)}</dd>
          <dt>Odesílání</dt>
          <dd>
            {template.sendTime ? "E-mailem v " + template.sendTime + " (Praha)" : "Bez odeslání"}
          </dd>
          {#if template.interval.unit === "months"}
            <dt>Den v měsíci</dt>
            <dd>{template.interval.monthEnd ? "Poslední" : template.interval.anchorDay + "."}</dd>
          {/if}
          <dt>Začátek</dt>
          <dd>{date(template.startDate)}</dd>
          <dt>Konec</dt>
          <dd>{template.endDate ? date(template.endDate) : "Bez omezení"}</dd>
          {#if template.lastDate}
            <dt>Naposledy</dt>
            <dd>{date(template.lastDate)}</dd>
          {/if}
        </dl>
      </section>
      <section>
        <h2 class="mb-2 text-[13px] font-medium text-muted-foreground">Platební údaje</h2>
        <dl
          class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 [&>dd]:font-medium [&>dd]:max-md:text-right [&>dt]:text-muted-foreground"
        >
          <dt>Splatnost</dt>
          <dd>
            {template.dueDays ? count(template.dueDays, "den", "dny", "dní") : "V den vystavení"}
          </dd>
          <dt>Způsob</dt>
          <dd>{template.paymentMethod === "bank" ? "Převodem" : "Hotově"}</dd>
          {#if template.paymentMethod === "bank"}
            <dt>Účet</dt>
            <dd class="min-w-0 wrap-anywhere">
              {#if namedAccount}
                {namedAccount.label} · {namedAccount.number}
                {#if !template.bankAccountOverride}
                  <span class="block text-[13px] font-normal text-muted-foreground">
                    Výchozí účet profilu
                  </span>
                {/if}
              {:else}
                {template.bankAccountOverride ?? "Výchozí účet profilu"}
              {/if}
            </dd>
          {/if}
          {#if template.payer}
            <dt><abbr title="Datum uskutečnění zdanitelného plnění">DUZP</abbr></dt>
            <dd>
              {template.previousMonthTax ? "Poslední den předchozího měsíce" : "Den vystavení"}
            </dd>
          {/if}
          {#if template.orderNumber}
            <dt>Objednávka</dt>
            <dd>{template.orderNumber}</dd>
          {/if}
        </dl>
      </section>
    </Card.Content>
  </Card.Root>

  <InvoiceBreakdown invoice={template} />
  {#if template.note}
    <Card.Root size="sm">
      <Card.Header><Card.Title><h2>Poznámka na faktuře</h2></Card.Title></Card.Header>
      <Card.Content class="wrap-anywhere whitespace-pre-line">{template.note}</Card.Content>
    </Card.Root>
  {/if}
</div>

<section
  id="faktury"
  class="@container/invoices mt-6 min-w-0 scroll-mt-[calc(var(--header-height)+1.5rem)]"
>
  <div class="mb-3 flex items-center justify-between gap-2">
    <h2 bind:this={historyTitle} tabindex="-1" class="text-lg font-semibold tracking-tight">
      Faktury ze šablony
    </h2>
    {#if invoices.items.length}
      <InvoiceSortMenu {order} fields={sortColumns(false, true)} href={sortHref} />
    {/if}
  </div>
  {#if invoices.items.length}
    <InvoiceRows
      {profile}
      rows={invoices.items}
      {order}
      {sortHref}
      hasTags={order?.sort === "tags"}
      customerName={customer.name}
      drafts={false}
      onaction={(action, invoice) => quickActions?.show(action, invoice)}
    />
  {:else if !invoices.total}
    <p class="text-muted-foreground">Z této šablony se zatím nevystavila žádná faktura.</p>
  {/if}
  <RecurringPages
    path={recurringHref(profile.slug, template.id)}
    {offset}
    {limit}
    {order}
    total={invoices.total}
    anchor="faktury"
    label="Stránky faktur ze šablony"
  />
</section>
<ConfirmRecurringEmail
  bind:open={confirming}
  recipient={customer.email}
  immediate
  onconfirm={() => change("resume", true)}
/>
<InvoiceQuickActions bind:this={quickActions} {profile} {refresh} fallback={() => historyTitle} />
