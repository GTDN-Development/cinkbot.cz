<script lang="ts">
  import { Dialog as DialogPrimitive } from "bits-ui";
  import { XIcon } from "@lucide/svelte";
  import { Button } from "../button/index.js";
  import { cn, type WithoutChildrenOrChild } from "../utils.js";
  import DialogOverlay from "./dialog-overlay.svelte";
  import DialogPortal from "./dialog-portal.svelte";
  import type { Snippet } from "svelte";
  import type { ComponentProps } from "svelte";

  let {
    ref = $bindable(null),
    class: className,
    portalProps,
    children,
    mobileSheet = false,
    showCloseButton = true,
    ...restProps
  }: WithoutChildrenOrChild<DialogPrimitive.ContentProps> & {
    portalProps?: WithoutChildrenOrChild<ComponentProps<typeof DialogPortal>>;
    children: Snippet;
    /** Anchor short workflows to the bottom on phones without remounting the form on resize. */
    mobileSheet?: boolean;
    showCloseButton?: boolean;
  } = $props();
</script>

<DialogPortal {...portalProps}>
  <DialogOverlay />
  <DialogPrimitive.Content
    bind:ref
    data-slot="dialog-content"
    data-mobile-sheet={mobileSheet || undefined}
    class={cn(
      "bg-popover text-popover-foreground motion-safe:data-open:animate-in motion-safe:data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 fixed top-1/2 left-1/2 z-50 grid w-full max-w-[calc(100%_-_2rem)] -translate-x-1/2 -translate-y-1/2 gap-6 rounded-xl p-6 text-sm ring-1 ring-foreground/10 duration-100 outline-none sm:max-w-md",
      mobileSheet
        ? "sm:data-closed:zoom-out-95 sm:data-open:zoom-in-95 max-sm:data-open:slide-in-from-bottom-10 max-sm:data-closed:slide-out-to-bottom-10 max-sm:top-auto max-sm:bottom-0 max-sm:max-h-[92dvh] max-sm:max-w-full max-sm:translate-y-0 max-sm:gap-4 max-sm:overflow-y-auto max-sm:overscroll-contain max-sm:rounded-t-2xl max-sm:rounded-b-none max-sm:p-4 max-sm:pb-[max(1rem,env(safe-area-inset-bottom))] max-sm:duration-200"
        : "data-closed:zoom-out-95 data-open:zoom-in-95",
      mobileSheet && showCloseButton && "max-sm:[&>[data-slot=dialog-header]]:pr-10",
      className
    )}
    {...restProps}
  >
    {@render children?.()}
    {#if showCloseButton}
      <DialogPrimitive.Close data-slot="dialog-close">
        {#snippet child({ props })}
          <Button
            variant="ghost"
            class={cn(
              "absolute top-4 right-4",
              mobileSheet && "max-sm:top-1.5 max-sm:right-2 max-sm:size-11"
            )}
            size="icon-sm"
            {...props}
          >
            <XIcon />
            <span class="sr-only">Zavřít</span>
          </Button>
        {/snippet}
      </DialogPrimitive.Close>
    {/if}
  </DialogPrimitive.Content>
</DialogPortal>
