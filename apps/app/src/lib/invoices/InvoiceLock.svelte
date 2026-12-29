<script lang="ts">
  import { onMount } from "svelte";
  import { invalidate } from "$app/navigation";
  import { LoaderCircle, LockKeyhole, LockKeyholeOpen } from "@lucide/svelte";
  import type { InvoiceDetail } from "@cinkbot/core/invoice";
  import { Badge } from "@cinkbot/ui/badge";
  import { Button } from "@cinkbot/ui/button";
  import { setLock } from "../invoices.remote.ts";

  let { detail, canLock }: { detail: InvoiceDetail; canLock: boolean } = $props();

  let pending = $state(false);
  let ready = $state(false);
  onMount(() => {
    ready = true;
  });
  let problem = $state("");
  const fixed = $derived(!!(detail.invoice.credit || detail.settlement?.creditedHalere));
  const help = $derived(
    fixed
      ? "Navázané doklady nelze upravovat ani po odemčení."
      : detail.lockedAt
        ? "Doklad může odemknout vlastník nebo účetní. Poté ho může upravit vlastník nebo fakturant."
        : "Zámek zabrání úpravám dokladu. Úhrady a poznámky zůstanou dostupné."
  );

  async function toggle() {
    if (pending || !canLock) return;
    pending = true;
    problem = "";
    const { organizationId, id, version } = detail.invoice;
    try {
      const result = await setLock({
        organizationId,
        id,
        version,
        lockVersion: detail.lockVersion,
        locked: !detail.lockedAt,
        requestId: crypto.randomUUID(),
      });
      if (!result.ok) {
        problem =
          result.reason === "conflict"
            ? "Doklad nebo jeho zámek se mezitím změnil. Zkontrolujte aktuální stav."
            : "Zámek nelze změnit. Zkontrolujte svůj přístup k dokladu.";
      }
      await invalidate("app:invoice", true);
    } catch {
      problem = "Stav zámku se nepodařilo ověřit. Obnovte stránku.";
    } finally {
      pending = false;
    }
  }
</script>

{#if detail.lockedAt}
  <Badge variant="outline" title={help}><LockKeyhole data-icon="inline-start" />Zamčeno</Badge>
{/if}
{#if canLock}
  <Button
    variant="ghost"
    size="sm"
    class="gap-1.5 text-muted-foreground max-md:h-11 noscript:hidden"
    disabled={!ready || pending}
    aria-busy={pending}
    title={help}
    onclick={toggle}
  >
    {#if pending}<LoaderCircle class="animate-spin motion-reduce:animate-none" />
    {:else if detail.lockedAt}<LockKeyholeOpen />
    {:else}<LockKeyhole />{/if}
    <span>
      {detail.lockedAt ? "Odemknout" : "Zamknout"}{" "}<span class="max-sm:sr-only">doklad</span>
    </span>
  </Button>
{/if}
{#if problem}
  <p role="alert" class="text-destructive basis-full text-sm">{problem}</p>
{/if}
