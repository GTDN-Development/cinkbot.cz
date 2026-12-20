<script lang="ts">
  import { onMount, tick, type Snippet } from "svelte";
  import { invalidate, replaceState } from "$app/navigation";
  import { page } from "$app/state";
  import { LoaderCircle, Plus, Undo2 } from "@lucide/svelte";
  import type { Invoice, InvoicePayment, InvoiceSettlement } from "@cinkbot/core/invoice";
  import * as AlertDialog from "@cinkbot/ui/alert-dialog";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Card from "@cinkbot/ui/card";
  import { date, money } from "./format.ts";
  import { paymentTarget, submitPayment } from "./payment.ts";
  import PaymentDialog from "./PaymentDialog.svelte";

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
  let recording = $state(false);
  let trigger = $state<HTMLButtonElement | null>(null);
  let status: HTMLParagraphElement;
  let reversal = $state.raw<{ paymentId: string; target: ReturnType<typeof paymentTarget> }>();
  let pending = $state(false);
  let problem = $state("");
  let message = $state("");
  let refreshFailed = $state(false);
  const updating = $derived(pending && !reversal);
  const busy = $derived(pending || recording);

  function openPayment() {
    if (busy || !editable || !payments || !remaining || refreshFailed) return;
    message = "";
    recording = true;
  }

  async function closePayment() {
    recording = false;
    await tick();
    (trigger ?? status).focus({ preventScroll: true });
  }

  onMount(() => {
    if (page.url.hash === "#uhrada") {
      replaceState(page.url.pathname + page.url.search, page.state);
      openPayment();
    }
  });

  async function refresh(result: string) {
    pending = true;
    message = result;
    try {
      await invalidate("app:invoice", true);
    } catch {
      refreshFailed = true;
    } finally {
      pending = false;
    }
  }

  function toggleReversal(open: boolean, paymentId: string) {
    if (busy) return;
    problem = "";
    if (open) message = "";
    reversal = open ? { paymentId, target: paymentTarget(invoice, settlement) } : undefined;
  }

  async function reverse() {
    if (busy || !reversal) return;
    pending = true;
    problem = "";
    const result = await submitPayment(reversal.target, { paymentId: reversal.paymentId });
    if ("problem" in result) {
      problem = result.problem;
      pending = false;
      return;
    }
    reversal = undefined;
    await refresh(result.message);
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
      <Button
        bind:ref={trigger}
        variant="outline"
        class="w-full max-md:h-11 noscript:hidden"
        aria-haspopup="dialog"
        disabled={busy}
        onclick={openPayment}
      >
        <Plus />Zapsat úhradu
      </Button>
      {@render reminder?.(busy)}
    {/if}
    {#if recording}
      <PaymentDialog {invoice} {settlement} onresult={refresh} onclose={closePayment} />
    {/if}
    <p
      bind:this={status}
      role="status"
      tabindex="-1"
      class="flex items-center gap-2 text-[13px] text-muted-foreground empty:hidden"
    >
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
                  open={reversal?.paymentId === payment.id}
                  onOpenChange={(open) => toggleReversal(open, payment.id)}
                >
                  <AlertDialog.Trigger
                    disabled={busy}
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
                        onclick={reverse}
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
