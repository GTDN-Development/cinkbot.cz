<script lang="ts" module>
  import type { InvoiceDelivery } from "@cinkbot/core/invoice-email";

  export const emailStatus = {
    queued: "Ve frontě",
    sending: "Odesílá se",
    sent: "Odesláno",
    failed: "Odeslání selhalo",
    bounced: "Nedoručeno",
    unknown: "Odeslání nelze ověřit",
    cancelled: "Zrušeno",
  } satisfies Record<InvoiceDelivery["status"], string>;

  export function isPending(delivery: InvoiceDelivery) {
    return delivery.status === "queued" || delivery.status === "sending";
  }

  export function emailError(reason: string, retry = false) {
    switch (reason) {
      case "duplicate":
        return retry
          ? "Tento e-mail už někdo zkusil odeslat znovu. Zkontrolujte historii."
          : "Tuto verzi už na stejnou adresu odesíláme. Zkontrolujte historii.";
      case "conflict":
        return retry
          ? "Původní e-mail už nelze odeslat znovu. Připravte novou zprávu a zkontrolujte doklad i odesílatele."
          : "Zkontrolujte aktuální verzi dokladu a adresu pro odpovědi.";
      case "rate_limited":
        return "Za posledních 24 hodin jste z tohoto profilu zadali 100 e-mailů k odeslání. Zkuste to později.";
      case "invalid_input":
        return retry
          ? "Odesílání není správně nastavené. Obraťte se na správce aplikace."
          : "Zkontrolujte obsah zprávy a e-mailové adresy.";
      case "not_found":
        return "Doklad nebo e-mail už nejsou dostupné. Obnovte stránku.";
      default:
        return "K odeslání dokladu nemáte oprávnění.";
    }
  }

  export const uncertain =
    "Požadavek se nepodařilo ověřit. Než to zkusíte znovu, zkontrolujte historii e-mailů.";
</script>

<script lang="ts">
  import { ChevronDown, RotateCw } from "@lucide/svelte";
  import type { Invoice } from "@cinkbot/core/invoice";
  import { Badge } from "@cinkbot/ui/badge";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Card from "@cinkbot/ui/card";
  import { retryEmail } from "../invoices.remote.ts";
  import { customerHref, invoiceHref } from "../navigation.ts";
  import type { WorkspaceData } from "../workspace.ts";
  import InvoicePdfLink from "./InvoicePdfLink.svelte";
  import { money } from "./format.ts";

  let {
    profile,
    invoice,
    creditVersion,
    deliveries,
    refresh,
  }: {
    profile: WorkspaceData["profile"];
    invoice: Invoice;
    creditVersion: number;
    deliveries: InvoiceDelivery[];
    refresh: (confirmed?: InvoiceDelivery) => Promise<void>;
  } = $props();

  const time = new Intl.DateTimeFormat("cs-CZ", {
    timeZone: "Europe/Prague",
    dateStyle: "medium",
    timeStyle: "short",
  });
  const retried = $derived(new Set(deliveries.map((item) => item.retryOf)));
  const requests = new Map<string, string>();
  let pending = $state("");
  let problem = $state<{ id: string; text: string }>();

  async function retry(id: string) {
    if (pending || retried.has(id)) return;
    pending = id;
    problem = undefined;
    let confirmed: InvoiceDelivery | undefined;
    try {
      const requestId = requests.get(id) ?? crypto.randomUUID();
      requests.set(id, requestId);
      const result = await retryEmail({
        organizationId: profile.id,
        id: invoice.id,
        deliveryId: id,
        requestId,
      });
      if (result.ok) confirmed = result.record;
      else problem = { id, text: emailError(result.reason, true) };
    } catch {
      problem = { id, text: uncertain };
    } finally {
      await refresh(confirmed);
      pending = "";
    }
  }
</script>

<Card.Root size="sm" id="emaily" class="scroll-mt-32" aria-labelledby="email-title">
  <Card.Header>
    <Card.Title><h2 id="email-title">E-maily</h2></Card.Title>
  </Card.Header>
  <Card.Content>
    <ol class="divide-y">
      {#each deliveries as item (item.id)}
        {@const at = item.sentAt ?? item.startedAt ?? item.createdAt}
        {@const failed = item.status === "failed"}
        {@const unknown = item.status === "unknown"}
        {@const retryableInvoice = failed && item.kind === "invoice" && !retried.has(item.id)}
        {@const staleCredits = retryableInvoice && (item.creditVersion ?? 0) !== creditVersion}
        <li class="grid min-w-0 gap-1 py-4 wrap-anywhere first:pt-0 last:pb-0">
          <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
            {#if item.kind === "reminder"}
              <Badge variant="outline">Upomínka · {money(item.outstandingHalere!)}</Badge>
            {/if}
            <Badge
              variant={failed || unknown || item.status === "bounced"
                ? "destructive"
                : isPending(item)
                  ? "outline"
                  : "secondary"}
            >
              {emailStatus[item.status]}
            </Badge>
            <span class="font-medium">{item.recipient}</span>
          </div>
          <p class="text-[13px] text-muted-foreground">
            {item.actor} · <time datetime={at}>{time.format(new Date(at))}</time>
            {#if item.retryOf}
              · Opakovaný pokus{/if}
          </p>
          <div class="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2">
            <details class="group col-start-1 col-end-3 row-start-1">
              <summary
                class="focus-visible:ring-ring/50 flex min-h-8 w-fit max-w-[calc(100%-7rem)] cursor-pointer list-none items-center gap-1 rounded-sm text-[13px] font-medium underline-offset-2 hover:underline focus-visible:ring-3 max-md:min-h-11 [&::-webkit-details-marker]:hidden"
              >
                <ChevronDown class="size-4 shrink-0 group-open:rotate-180" />
                <span class="group-open:hidden">Zobrazit e-mail</span>
                <span class="hidden group-open:inline">Skrýt e-mail</span>
              </summary>
              <div class="mt-1 grid min-w-0 gap-3 rounded-md bg-muted/50 p-3 text-sm">
                <dl
                  class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 [&>dt]:text-muted-foreground"
                >
                  <dt>Odesílatel</dt>
                  <dd>{item.fromAddress}</dd>
                  <dt>Odpovědi na</dt>
                  <dd>{item.replyTo}</dd>
                  <dt>Předmět</dt>
                  <dd class="font-medium">{item.subject}</dd>
                </dl>
                <p class="border-t pt-3 whitespace-pre-wrap">{item.message}</p>
              </div>
            </details>
            {#if item.kind === "invoice"}
              <InvoicePdfLink
                class={buttonVariants({
                  variant: "link",
                  class:
                    "relative col-start-2 row-start-1 h-8 px-0 text-[13px] underline max-md:h-11",
                })}
                path={invoiceHref(profile.slug, invoice.id)}
                version={item.version}
              >
                PDF · verze {item.version}
              </InvoicePdfLink>
            {:else}
              <span class="col-start-2 row-start-1 self-center text-[13px] text-muted-foreground">
                Bez přílohy
              </span>
            {/if}
          </div>
          {#if item.status === "bounced"}
            <p class="mt-1 text-[13px]">
              Po odeslání se zpráva vrátila jako nedoručená{item.bouncedAt
                ? " (" + time.format(new Date(item.bouncedAt)) + ")"
                : ""}.
              {#if profile.role !== "accountant"}
                Před dalším odesláním zkontrolujte adresu příjemce.
                {#if invoice.customer}
                  <a
                    class="font-medium underline underline-offset-2"
                    href={customerHref(profile.slug, invoice.customer.sourceId)}
                  >
                    Otevřít kontakt
                  </a>
                {/if}
              {/if}
            </p>
          {:else if unknown}
            <p class="mt-1 text-[13px]">
              E-mail už mohl odejít. Před dalším odesláním to ověřte u příjemce.
            </p>
          {:else if item.status === "cancelled" && item.kind === "reminder"}
            <p class="mt-1 text-[13px]">Údaje se před odesláním změnily. Upomínka neodešla.</p>
          {:else if item.status === "cancelled" || staleCredits}
            <p class="mt-1 text-[13px]">
              E-mail neodešel. U faktury je potřeba zohlednit dobropis nebo storno.
              {#if profile.role !== "accountant"}
                Připravte nový e-mail a zkontrolujte jeho text.
              {/if}
            </p>
          {:else if failed && item.kind === "reminder" && profile.role !== "accountant"}
            <p class="mt-1 text-[13px]">
              Před další upomínkou zkontrolujte aktuální zůstatek v úhradách.
            </p>
          {:else if retryableInvoice && profile.role !== "accountant"}
            <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2">
              <Button
                variant="outline"
                size="sm"
                class="max-md:h-11"
                disabled={!!pending}
                onclick={() => retry(item.id)}
                aria-describedby={"retry-" + item.id}
              >
                <RotateCw
                  class={pending === item.id ? "animate-spin motion-reduce:animate-none" : ""}
                />
                {pending === item.id ? "Odesílám…" : "Zkusit znovu"}
              </Button>
              <p
                id={"retry-" + item.id}
                class="min-w-0 flex-[1_1_13rem] text-[13px] text-muted-foreground"
              >
                Odešlete stejný e-mail s {item.version === invoice.version
                  ? "verzí"
                  : "dřívější verzí"}
                {item.version}
                {invoice.credit ? "dokladu" : "faktury"}.
              </p>
            </div>
          {/if}
          {#if problem?.id === item.id && !retried.has(item.id)}
            <p role="alert" class="text-destructive text-sm">{problem.text}</p>
          {/if}
        </li>
      {/each}
    </ol>
  </Card.Content>
</Card.Root>
