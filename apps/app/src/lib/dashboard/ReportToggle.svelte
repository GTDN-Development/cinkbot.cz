<script lang="ts">
  import { onMount } from "svelte";
  import { ChartColumn, ChevronDown } from "@lucide/svelte";
  import { Button } from "@cinkbot/ui/button";
  let {
    hidden,
    onclick,
    charts = false,
  }: { hidden: boolean; onclick: () => void; charts?: boolean } = $props();
  const label = $derived((hidden ? "Zobrazit " : "Skrýt ") + (charts ? "grafy" : "souhrn"));
  let ready = $state(false);
  onMount(() => {
    ready = true;
  });
</script>

<Button
  size="sm"
  variant="ghost"
  class={[
    "h-auto px-1.5 py-1 text-[13px] text-muted-foreground max-md:min-h-11 noscript:hidden",
    !charts && "max-[27rem]:size-11 max-[27rem]:p-0",
  ]}
  aria-label={label}
  title={label}
  aria-controls={charts ? "customer-rankings" : "invoice-summary"}
  disabled={!ready}
  aria-expanded={!hidden}
  {onclick}
>
  <ChartColumn class={charts ? "mr-0.5" : "min-[27rem]:hidden"} />
  <span class={!charts ? "max-[27rem]:hidden" : undefined}>{label}</span>
  <ChevronDown class={["size-3.5", !hidden && "rotate-180", !charts && "max-[27rem]:hidden"]} />
</Button>
