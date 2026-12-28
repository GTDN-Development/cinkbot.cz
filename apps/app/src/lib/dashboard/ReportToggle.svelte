<script lang="ts">
  import { onMount } from "svelte";
  import { ChevronDown, ChevronUp } from "@lucide/svelte";
  import { Button } from "@cinkbot/ui/button";
  let {
    hidden,
    onclick,
    charts = false,
  }: { hidden: boolean; onclick: () => void; charts?: boolean } = $props();
  let ready = $state(false);
  onMount(() => {
    ready = true;
  });
</script>

<Button
  size="sm"
  variant="ghost"
  class="h-auto px-1.5 py-1 text-[13px] text-muted-foreground max-md:min-h-11 noscript:hidden"
  aria-controls={charts ? "customer-rankings" : "invoice-summary"}
  disabled={!ready}
  aria-expanded={!hidden}
  {onclick}
>
  {#if hidden}<ChevronDown />{:else}<ChevronUp />{/if}
  {(hidden ? "Zobrazit " : "Skrýt ") + (charts ? "grafy" : "souhrn")}
</Button>
