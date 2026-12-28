<script lang="ts">
  import type { SupplierSettings } from "@cinkbot/core/supplier";
  import { viewHref } from "../navigation.ts";
  import { getVatImpact } from "../supplier.remote.ts";

  let {
    organizationId,
    vatStatus,
    slug,
    saved,
  }: Pick<SupplierSettings, "organizationId" | "vatStatus"> & {
    slug: string;
    saved: boolean;
  } = $props();
  const impact = $derived(getVatImpact({ organizationId, vatStatus }));
</script>

<section
  id="dopad-dph"
  aria-label="Dopad změny DPH"
  aria-live="polite"
  class="grid gap-2 rounded-lg border bg-muted/40 p-3 text-sm"
>
  <p>
    {saved ? "Nové faktury už používají zvolený režim." : "Nový režim použijeme až po uložení."} Vystavené
    doklady se nezmění.
  </p>
  {#if impact.error}
    <p>
      Počet dotčených dokladů se nepodařilo zjistit. Zkontrolujte koncepty a pravidelné faktury.
    </p>
  {:else if !impact.current}
    <p class="text-muted-foreground">Kontroluji koncepty a pravidelné faktury…</p>
  {:else}
    {#if impact.current.drafts}
      <p>
        <strong>Koncepty s jiným režimem ({impact.current.drafts})</strong> si ponechají původní údaje.
        Před vystavením můžete v editoru porovnat změny.
      </p>
    {/if}
    {#if impact.current.recurring}
      <p>
        <strong>Pravidelné faktury ke kontrole ({impact.current.recurring})</strong> se bez úpravy nevystaví.
        Zkontrolujte sazby DPH a šablony znovu uložte.
      </p>
    {/if}
  {/if}
  {#if saved && (impact.current?.drafts || impact.current?.recurring || impact.error)}
    <div class="flex flex-wrap gap-x-4 font-medium underline-offset-4">
      {#if impact.current?.drafts || impact.error}
        <a
          class="flex min-h-9 items-center underline max-md:min-h-11"
          href={viewHref(slug, "invoices") + "?status=draft"}
        >
          Otevřít koncepty
        </a>
      {/if}
      {#if impact.current?.recurring || impact.error}
        <a
          class="flex min-h-9 items-center underline max-md:min-h-11"
          href={viewHref(slug, "recurring")}
        >
          Zkontrolovat šablony
        </a>
      {/if}
    </div>
  {/if}
</section>
