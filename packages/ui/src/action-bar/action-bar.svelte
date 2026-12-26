<script lang="ts">
  import { Toolbar } from "bits-ui";
  import type { Snippet } from "svelte";

  let {
    label,
    actionsLabel,
    selection,
    children,
    ondismiss,
  }: {
    label: string;
    actionsLabel: string;
    selection: Snippet;
    children: Snippet;
    ondismiss: () => void;
  } = $props();

  // Bits UI handles Escape on document. Let open menus and dialogs consume it first.
  function onkeydown(event: KeyboardEvent) {
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.repeat)
      return;
    if (
      event.target instanceof HTMLElement &&
      (event.target.isContentEditable ||
        event.target.closest("input, textarea, select, [role=combobox]"))
    )
      return;
    event.preventDefault();
    ondismiss();
  }
</script>

<svelte:window {onkeydown} />

<div
  data-slot="action-bar"
  role="group"
  aria-label={label}
  class="bg-popover text-popover-foreground motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 fixed inset-x-2 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-20 mx-auto flex w-fit max-w-[calc(100%-1rem)] items-center gap-2 rounded-2xl border p-1.5 pl-3 shadow-lg ring-1 ring-foreground/5 sm:bottom-[calc(1.5rem+env(safe-area-inset-bottom))] sm:gap-4 sm:p-2 sm:pl-4"
>
  {@render selection()}
  <Toolbar.Root aria-label={actionsLabel} class="flex shrink-0 items-center gap-1">
    {@render children()}
  </Toolbar.Root>
</div>
