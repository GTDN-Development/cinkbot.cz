<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import { invalidate, replaceState } from "$app/navigation";
  import { page } from "$app/state";
  import { LoaderCircle, Plus, Undo2 } from "@lucide/svelte";
  import type {
    Invoice,
    InvoicePayment,
    InvoiceSettlement,
    PaymentFields,
  } from "@cinkbot/core/invoice";
  import * as AlertDialog from "@cinkbot/ui/alert-dialog";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Card from "@cinkbot/ui/card";
  import * as Dialog from "@cinkbot/ui/dialog";
  import { recordPayment, reversePayment } from "../invoices.remote.ts";
  import { date, money } from "./format.ts";
  import PaymentForm from "./PaymentForm.svelte";

  let {
    invoice,
    settlement,
    payments,
    editable,
    reminder,
  }: {
    invoice: Invoice;
    settlement: InvoiceSettlement;
    payments: InvoicePayment[] | null;
    editable: boolean;
    reminder?: Snippet<[boolean]>;
  } = $props();

  const time = new Intl.DateTimeFormat("cs-CZ", {
    timeZone: "Europe/Prague",
    dateStyle: "medium",
    timeStyle: "short",
  });
  const remaining = $derived(settlement.outstandingHalere);
  const extra = $derived(settlement.overpaidHalere);
  let action = $state.raw<{
    target: {
      organizationId: string;
      id: string;
      version: number;
      paymentVersion: number;
      requestId: string;
    };
    outstanding: number;
    reverse?: InvoicePayment;
  }>();
  let pending = $state(false);
  let problem = $state("");
  let message = $state("");
  let refreshFailed = $state(false);
  const updating = $derived(pending && !action);

  function toggle(open: boolean, reverse?: InvoicePayment) {
    if (pending) return;
    problem = "";
    if (!open) {
      action = undefined;
      return;
    }
    message = "";
    // Keep the balance the user saw when opening the dialog across remote refreshes.
    action = {
      target: {
        organizationId: invoice.organizationId,
        id: invoice.id,
        version: invoice.version,
        paymentVersion: settlement.paymentVersion,
        requestId: crypto.randomUUID(),
      },
      outstanding: remaining,
      reverse,
    };
  }

  onMount(() => {
    if (page.url.hash === "#uhrada") {
      replaceState(page.url.pathname + page.url.search, page.state);
      if (editable && payments && remaining) toggle(true);
    }
  });

  async function submit(values: PaymentFields | { paymentId: string }) {
    if (pending || !action) return;
    const { target, reverse } = action;
    pending = true;
    problem = "";
    try {
      const result =
        "paymentId" in values
          ? await reversePayment({ ...target, ...values })
          : await recordPayment({ ...target, ...values });
      if (!result.ok && result.reason !== "conflict" && result.reason !== "not_found") {
        problem =
          result.reason === "access_denied"
            ? "K úpravě plateb nemáte oprávnění."
            : "Zkontrolujte částku a datum úhrady.";
        return;
      }
      action = undefined;
      message = result.ok
        ? reverse
          ? "Úhrada byla zrušena."
          : "Úhrada byla zapsána."
        : "Faktura nebo úhrady se mezitím změnily. Zkontrolujte aktuální zůstatek.";
      try {
        await invalidate("app:invoice", true);
      } catch {
        refreshFailed = true;
      }
    } catch {
      problem =
        "Výsledek se nepodařilo ověřit. Zkuste stejnou akci znovu nebo obnovte stránku a zkontrolujte úhrady.";
    } finally {
      pending = false;
    }
  }
</script>

<Card.Root
  size="sm"
  class="min-w-0 wrap-anywhere max-lg:order-first"
  role="region"
  aria-labelledby="payments-title"
>
  <Card.Header><Card.Title><h2 id="payments-title">Úhrady</h2></Card.Title></Card.Header>
  <Card.Content class="grid min-w-0 gap-3">
    {#if payments && !refreshFailed}
      <dl
        aria-busy={updating}
        class="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1 tabular-nums [&>dd]:text-right [&>dt]:text-muted-foreground"
      >
        {#if settlement.paidHalere || !remaining}
          <dt>Uhrazeno</dt>
          <dd class={remaining || extra ? "font-medium" : "text-xl font-semibold tracking-tight"}>
            {money(settlement.paidHalere)}
          </dd>
        {/if}
        {#if remaining || extra}
          <dt>{extra ? "Přeplatek" : "Zbývá uhradit"}</dt>
          <dd class="text-xl font-semibold tracking-tight">{money(extra || remaining)}</dd>
        {/if}
      </dl>
    {/if}
    {#if !payments || refreshFailed}
      <div role="alert">
        <p>
          {refreshFailed
            ? "Aktuální zůstatek se nepodařilo načíst. Před další úhradou obnovte stránku."
            : "Faktura se mezitím změnila. Obnovte stránku a zkontrolujte úhrady."}
        </p>
        <a
          class={buttonVariants({ variant: "link", class: "px-0 underline max-md:h-11" })}
          href={page.url.pathname}
          data-sveltekit-reload
        >
          Obnovit stránku
        </a>
      </div>
    {:else if editable && remaining}
      <Dialog.Root open={!!action && !action.reverse} onOpenChange={(open) => toggle(open)}>
        <Dialog.Trigger
          disabled={pending}
          class={buttonVariants({
            variant: "outline",
            class: "w-full max-md:h-11 noscript:hidden",
          })}
        >
          <Plus />Zapsat úhradu
        </Dialog.Trigger>
        <Dialog.Content
          class="max-h-[calc(100dvh-2rem)] grid-rows-[minmax(0,1fr)] overflow-hidden p-0 max-sm:h-dvh max-sm:max-h-dvh max-sm:max-w-full max-sm:rounded-none"
          showCloseButton={false}
          onEscapeKeydown={(event) => {
            if (pending) event.preventDefault();
          }}
          onInteractOutside={(event) => {
            if (pending) event.preventDefault();
          }}
        >
          {#if action && !action.reverse}
            <PaymentForm
              {invoice}
              {pending}
              {problem}
              outstanding={action.outstanding}
              onsave={submit}
            />
          {/if}
        </Dialog.Content>
      </Dialog.Root>
      {@render reminder?.(pending)}
    {/if}
    <p role="status" class="flex items-center gap-2 text-[13px] text-muted-foreground empty:hidden">
      {#if updating}
        <LoaderCircle class="size-4 shrink-0 animate-spin motion-reduce:animate-none" />Aktualizuji
        zůstatek…
      {:else}
        {message}
      {/if}
    </p>
    {#if payments?.length && !refreshFailed}
      <ol aria-label="Historie úhrad" class="min-w-0 divide-y border-t">
        {#each payments as payment (payment.id)}
          <li class="min-w-0 space-y-1 py-3 last:pb-0">
            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0">
                <p
                  class={[
                    "font-semibold tabular-nums",
                    payment.reversedAt && "text-muted-foreground line-through",
                  ]}
                >
                  {money(payment.amountHalere)}
                </p>
                <p class="text-[13px]">
                  <time datetime={payment.paidOn}>{date(payment.paidOn)}</time> · {payment.method ===
                  "bank"
                    ? "Převodem"
                    : "Hotově"}
                </p>
              </div>
              {#if editable && !payment.reversedAt && !refreshFailed}
                <AlertDialog.Root
                  open={action?.reverse?.id === payment.id}
                  onOpenChange={(open) => toggle(open, payment)}
                >
                  <AlertDialog.Trigger
                    disabled={pending}
                    title="Zrušit úhradu"
                    class={buttonVariants({
                      variant: "ghost",
                      size: "sm",
                      class: "-mr-2 text-muted-foreground max-md:h-11 noscript:hidden",
                    })}
                  >
                    <Undo2 />Zrušit<span class="sr-only">
                      úhradu {money(payment.amountHalere)} ze dne {date(payment.paidOn)}
                    </span>
                  </AlertDialog.Trigger>
                  <AlertDialog.Content class="max-h-[calc(100dvh-2rem)] overflow-y-auto">
                    <AlertDialog.Header>
                      <AlertDialog.Title>Zrušit úhradu?</AlertDialog.Title>
                      <AlertDialog.Description>
                        Úhrada {money(payment.amountHalere)} ze dne {date(payment.paidOn)} se přestane
                        započítávat do faktury {invoice.number}. Zůstane v historii. Peníze se tím
                        odběrateli nevrátí.
                      </AlertDialog.Description>
                    </AlertDialog.Header>
                    {#if problem}<p role="alert" class="text-destructive">{problem}</p>{/if}
                    <AlertDialog.Footer>
                      <AlertDialog.Cancel class="max-md:h-11" disabled={pending}>
                        Ponechat
                      </AlertDialog.Cancel>
                      <Button
                        variant="destructive"
                        class="max-md:h-11"
                        disabled={pending}
                        onclick={() => submit({ paymentId: payment.id })}
                      >
                        {#if pending}<LoaderCircle
                            class="animate-spin motion-reduce:animate-none"
                          />Ruším…{:else}Zrušit úhradu{/if}
                      </Button>
                    </AlertDialog.Footer>
                  </AlertDialog.Content>
                </AlertDialog.Root>
              {/if}
            </div>
            {#if payment.note}<p class="whitespace-pre-line">{payment.note}</p>{/if}
            <p class="text-xs text-muted-foreground">
              Zapsáno · {payment.actor} · {time.format(new Date(payment.createdAt))}
            </p>
            {#if payment.reversedAt}
              <p class="text-xs text-muted-foreground">
                Zrušeno · {payment.reversedBy} · {time.format(new Date(payment.reversedAt))}
              </p>
            {/if}
          </li>
        {/each}
      </ol>
    {:else if payments && remaining && !refreshFailed && !updating}
      <p class="text-[13px] text-muted-foreground">
        {editable ? "Zapsat můžete i částečnou úhradu." : "Zatím není zapsaná žádná úhrada."}
      </p>
    {/if}
  </Card.Content>
</Card.Root>
