<script lang="ts">
  import type { Party } from "./corrections.ts";
  let { party }: { party: Party } = $props();

  const address = $derived(
    [party.street, [party.postalCode, party.city].filter(Boolean).join(" ")]
      .filter(Boolean)
      .join(", ")
  );
</script>

<div class="grid min-w-0 gap-1 rounded-lg bg-muted/60 px-4 py-3 text-sm wrap-anywhere">
  <strong class="font-semibold">{party.name}</strong>
  {#if "subtitle" in party && party.subtitle}<span>{party.subtitle}</span>{/if}
  {#if address}<span>{address}</span>{/if}
  {#if party.ico || party.dic}
    <div class="flex flex-wrap gap-x-4 gap-y-1">
      {#if party.ico}<span><span class="text-muted-foreground">IČO</span> {party.ico}</span>{/if}
      {#if party.dic}<span><span class="text-muted-foreground">DIČ</span> {party.dic}</span>{/if}
    </div>
  {/if}
  {#if "registry" in party && party.registry}<p class="whitespace-pre-line">
      {party.registry}
    </p>{/if}
  {#if party.email || party.phone}
    <p class="mt-1 text-[13px] text-muted-foreground">
      {[party.email, party.phone].filter(Boolean).join(" · ")}
    </p>
  {/if}
</div>
