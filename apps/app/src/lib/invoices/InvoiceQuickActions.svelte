<script lang="ts" module>
  export type QuickAction = "payment" | "refund" | "email" | "reminder" | "pdf";
</script>

<script lang="ts">
  import { tick, untrack } from "svelte";
  import { LoaderCircle, X } from "@lucide/svelte";
  import type { InvoiceSettlement } from "@cinkbot/core/invoice";
  import type { InvoiceDelivery } from "@cinkbot/core/invoice-email";
  import { Button } from "@cinkbot/ui/button";
  import { getInvoice, getInvoiceEmails } from "../invoices.remote.ts";
  import { invoiceHref } from "../navigation.ts";
  import type { WorkspaceData } from "../workspace.ts";
  import InvoiceEmailDialog from "./InvoiceEmailDialog.svelte";
  import { emailStatus, isPending } from "./InvoiceEmails.svelte";
  import { isOverdue } from "./InvoiceStatus.svelte";
  import type { ActionInvoice, InvoiceRow } from "./list-rows.ts";
  import PaymentDialog from "./PaymentDialog.svelte";
  import { showPdf } from "./print.ts";
  import { watchDelivery } from "./delivery-refresh.svelte.ts";

  let {
    profile,
    refresh,
    fallback,
  }: {
    profile: WorkspaceData["profile"];
    refresh: () => Promise<void>;
    fallback: () => HTMLElement | null;
  } = $props();

  let selection = $state.raw<{
    action: Exclude<QuickAction, "pdf">;
    invoice: ActionInvoice;
    settlement: InvoiceSettlement;
  }>();
  let trigger: HTMLElement | null = null;
  let loading = $state("");
  let notice = $state("");
  let delivery = $state.raw<InvoiceDelivery>();
  const mailId = $derived(
    selection?.action === "payment" || selection?.action === "refund"
      ? undefined
      : (selection?.invoice.id ?? delivery?.invoiceId)
  );
  const emails = $derived(
    mailId ? getInvoiceEmails({ organizationId: profile.id, id: mailId }) : undefined
  );
  const history = $derived(emails && !emails.error ? (emails.current?.items ?? []) : []);

  // Keep the dialog outside the rows. Paying the balance can remove its own row.
  export async function show(
    action: QuickAction,
    source: InvoiceRow | string,
    origin?: HTMLElement
  ) {
    if (selection || loading || (profile.role === "accountant" && action !== "pdf")) return;
    trigger =
      origin ?? document.querySelector<HTMLElement>('[aria-haspopup="menu"][aria-expanded="true"]');
    notice = "";
    delivery = undefined;
    try {
      let invoice: ActionInvoice;
      let settlement: InvoiceSettlement | null;
      if (typeof source === "string") {
        // Dashboard entries only contain a summary. Read the current versions on demand.
        loading = "Načítám fakturu…";
        const request = getInvoice({ organizationId: profile.id, id: source });
        if (request.ready || request.error) await request.refresh();
        ({ invoice, settlement } = await request);
      } else {
        invoice = source;
        settlement = source.settlement;
      }
      if (invoice.organizationId !== profile.id) return;
      if (action === "pdf") {
        loading = "Připravuji PDF…";
        notice = (await showPdf(profile.slug, { invoice })) ?? "";
        return;
      }
      if (
        invoice.status !== "issued" ||
        !settlement ||
        (action === "payment" && (invoice.credit || !settlement.outstandingHalere)) ||
        (action === "refund" && (invoice.credit || !settlement.overpaidHalere)) ||
        (action === "reminder" && !isOverdue(invoice, settlement))
      ) {
        await update("Stav faktury se změnil. Zkontrolujte aktuální zůstatek.");
        await close();
        return;
      }
      selection = { action, invoice, settlement };
    } catch {
      notice = "Fakturu se nepodařilo načíst. Zkuste to znovu.";
    } finally {
      loading = "";
    }
  }

  async function close(stale = false) {
    selection = undefined;
    if (stale) {
      loading = "Obnovuji přehled…";
      await update("");
      loading = "";
    }
    await tick();
    (trigger?.isConnected ? trigger : fallback())?.focus({ preventScroll: true });
    trigger = null;
  }

  async function update(message: string) {
    try {
      await refresh();
      notice = message;
    } catch {
      notice = message + " Údaje se nepodařilo obnovit. Načtěte stránku znovu.";
    }
  }

  async function refreshEmails(confirmed?: InvoiceDelivery) {
    if (confirmed) delivery = confirmed;
    const request = emails;
    if (!request) return;
    try {
      if (request.ready || request.error) await request.refresh();
      else await request;
    } catch {
      // The composer offers a retry when the history is unavailable.
    }
  }

  const latest = $derived(
    delivery && (history.find((item) => item.id === delivery?.id) ?? delivery)
  );
  let refreshedDelivery: string | undefined;
  const sending = $derived(!!latest && isPending(latest));
  watchDelivery(
    () => (!selection && sending ? latest?.id : undefined),
    () => !!emails?.loading,
    refreshEmails
  );
  $effect(() => {
    if (!latest || selection || sending || emails?.loading) return;
    if (refreshedDelivery === latest.id) return;
    refreshedDelivery = latest.id;
    untrack(() => void update(""));
  });

  function dismiss() {
    notice = "";
    delivery = undefined;
  }

  // Keep the receipt while the tab is away, even if the send outlasts the toast.
  let visibility = $state<DocumentVisibilityState>();
  $effect(() => {
    if (selection || (!notice && !delivery) || visibility === "hidden") return;
    const timer = setTimeout(dismiss, sending ? 30000 : 8000);
    return () => clearTimeout(timer);
  });
</script>

<svelte:document bind:visibilityState={visibility} />

{#if selection}
  {@const { action, invoice, settlement } = selection}
  {#if action === "payment" || action === "refund"}
    <PaymentDialog {invoice} {settlement} onresult={update} onclose={close} />
  {:else}
    <InvoiceEmailDialog
      {profile}
      {invoice}
      {settlement}
      reminder={action === "reminder"}
      deliveries={history}
      historyError={!!emails?.error}
      refresh={refreshEmails}
      onclose={close}
    />
  {/if}
{/if}

{#if !selection && (loading || notice || latest)}
  <div
    class="bg-popover text-popover-foreground fixed inset-x-4 bottom-[var(--action-bar-space,calc(1rem+env(safe-area-inset-bottom)))] z-40 mx-auto flex w-fit max-w-[min(28rem,calc(100%-2rem))] items-center gap-2 rounded-lg border py-1.5 pr-1.5 pl-4 text-sm shadow-md"
  >
    <div role="status" class="min-w-0 wrap-anywhere">
      {#if loading}
        <span class="flex items-center gap-2 py-1.5 pr-2">
          <LoaderCircle class="size-4 animate-spin motion-reduce:animate-none" />{loading}
        </span>
      {:else if latest}
        {latest.kind === "reminder" ? "Upomínka" : "E-mail"} · {emailStatus[latest.status]}
        <a
          class="ml-1 underline underline-offset-2"
          href={invoiceHref(profile.slug, latest.invoiceId) + "#emaily"}
        >
          Historie odeslání
        </a>
      {/if}
      {notice}
    </div>
    {#if !loading}
      <Button
        variant="ghost"
        size="icon-sm"
        class="shrink-0 max-md:size-11"
        aria-label="Zavřít oznámení"
        onclick={dismiss}
      >
        <X />
      </Button>
    {/if}
  </div>
{/if}
