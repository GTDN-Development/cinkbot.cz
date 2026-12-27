<script lang="ts">
  import { onMount } from "svelte";
  import { Check, Copy } from "@lucide/svelte";
  import * as InputGroup from "@cinkbot/ui/input-group";

  let {
    value,
    label,
    action,
    focusOnMount = false,
    email = false,
  }: {
    value: string;
    label: string;
    action: string;
    focusOnMount?: boolean;
    email?: boolean;
  } = $props();

  let field = $state<HTMLInputElement | null>(null);
  let button = $state<HTMLElement | null>(null);
  let copyState = $state<"idle" | "copied" | "manual">("idle");

  onMount(() => {
    if (focusOnMount) button?.focus();
  });

  $effect(() => {
    if (copyState !== "copied") return;
    const timer = setTimeout(() => (copyState = "idle"), 3000);
    return () => clearTimeout(timer);
  });

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      copyState = "copied";
    } catch {
      field?.focus();
      field?.select();
      copyState = "manual";
    }
  }
</script>

<InputGroup.Root class="max-md:h-12">
  <InputGroup.Input
    aria-label={label}
    readonly
    bind:ref={field}
    class="max-md:h-11"
    {value}
    onfocus={(event) => event.currentTarget.select()}
  />
  <InputGroup.Addon align="inline-end" class="noscript:hidden">
    <InputGroup.Button
      bind:ref={button}
      onclick={copy}
      aria-label={copyState === "copied" ? "Zkopírováno" : action}
      title={action}
      class="max-md:size-11"
    >
      {#if copyState === "copied"}<Check /><span class="hidden md:inline">Zkopírováno</span>
      {:else}<Copy /><span class="hidden md:inline">Kopírovat</span>{/if}
    </InputGroup.Button>
  </InputGroup.Addon>
</InputGroup.Root>
<p
  aria-live="polite"
  class={copyState === "idle"
    ? "sr-only"
    : copyState === "copied"
      ? "text-sm md:sr-only"
      : "text-sm"}
>
  {#if copyState === "copied"}
    {email ? "Adresa zkopírována." : "Odkaz zkopírován."}
  {:else if copyState === "manual"}
    {email ? "Zkopírujte označenou adresu ručně." : "Zkopírujte označený odkaz ručně."}
  {/if}
</p>
