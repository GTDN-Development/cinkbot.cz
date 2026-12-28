<script lang="ts">
  import { PinInput, REGEXP_ONLY_DIGITS } from "bits-ui";
  import { onMount } from "svelte";
  import { Input } from "../input/index.js";
  import { cn } from "../utils.js";

  let {
    id,
    name,
    value = $bindable(""),
    invalid,
    describedBy,
    readonly = false,
  }: {
    id: string;
    name: string;
    value?: string;
    invalid?: boolean;
    describedBy?: string;
    readonly?: boolean;
  } = $props();

  // Keep the native field when scripting is unavailable or typing has already started.
  let ready = $state(false);
  onMount(() => {
    const field = document.getElementById(id);
    if (field instanceof HTMLInputElement && !field.value && field !== document.activeElement)
      ready = true;
  });
</script>

{#if ready}
  <PinInput.Root
    inputId={id}
    {name}
    maxlength={6}
    inputmode="numeric"
    autocomplete="one-time-code"
    pattern={REGEXP_ONLY_DIGITS}
    oninput={({ currentTarget }) => {
      // Input methods can insert text without a keydown. Bits 2.24.3 rejects
      // invalid text in the binding but leaves it in the native field.
      if (currentTarget.validity.patternMismatch) currentTarget.value = value;
    }}
    pasteTransformer={(text) => text.replace(/\s/g, "")}
    bind:value
    required
    {readonly}
    aria-invalid={invalid}
    aria-describedby={describedBy}
    pushPasswordManagerStrategy="none"
    class="flex w-full min-w-0 gap-2"
  >
    {#snippet children({ cells })}
      {#each cells as cell, index (index)}
        <PinInput.Cell
          {cell}
          aria-hidden="true"
          class={cn(
            "border-input relative flex h-12 min-w-0 flex-1 items-center justify-center rounded-md border text-xl font-medium tabular-nums shadow-xs",
            "data-active:border-ring data-active:ring-ring/50 data-active:ring-3",
            invalid &&
              "border-destructive data-active:border-destructive data-active:ring-destructive/20"
          )}
        >
          {cell.char ?? ""}
          {#if cell.hasFakeCaret}<span
              class="absolute h-5 w-px bg-foreground motion-safe:animate-pulse"
            ></span>{/if}
        </PinInput.Cell>
      {/each}
    {/snippet}
  </PinInput.Root>
{:else}
  <Input
    {id}
    {name}
    type="text"
    inputmode="numeric"
    autocomplete="one-time-code"
    maxlength={12}
    required
    {readonly}
    bind:value
    class="h-12 text-center font-mono text-xl tracking-[0.4em] tabular-nums md:text-xl"
    aria-invalid={invalid}
    aria-describedby={describedBy}
  />
{/if}
