<script lang="ts">
  import type { Snippet } from "svelte";
  import { ArrowLeft, ChevronRight } from "@lucide/svelte";
  import { buttonVariants } from "@cinkbot/ui/button";
  import * as Sheet from "@cinkbot/ui/sheet";

  let {
    title,
    description,
    trigger,
    triggerClass,
    children,
  }: {
    title: string;
    description: string;
    trigger: Snippet;
    triggerClass?: string;
    children: Snippet;
  } = $props();
  let button: HTMLButtonElement | null = $state(null);
</script>

<Sheet.Root>
  <Sheet.Trigger
    bind:ref={button}
    class={buttonVariants({
      variant: "ghost",
      class: ["h-12 w-full min-w-0 justify-start gap-3 px-3 text-left", triggerClass],
    })}
  >
    {@render trigger()}
    <ChevronRight class="shrink-0 text-muted-foreground" aria-hidden="true" />
  </Sheet.Trigger>
  <Sheet.Content
    side="bottom"
    showCloseButton={false}
    onCloseAutoFocus={(event) => {
      // WebKit can leave the previously focused link active on a pointer click.
      if (button?.isConnected) {
        event.preventDefault();
        button.focus({ preventScroll: true });
      }
    }}
    class="mx-auto max-h-[90dvh] max-w-lg gap-0 rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))] [@media(max-height:26rem)]:max-h-dvh [@media(max-height:26rem)]:pb-[max(.25rem,env(safe-area-inset-bottom))]"
  >
    <Sheet.Header
      class="shrink-0 flex-row items-center gap-2 border-b p-2 [@media(max-height:26rem)]:py-1"
    >
      <Sheet.Close
        aria-label="Zpět do nabídky"
        class={buttonVariants({ variant: "ghost", size: "icon", class: "size-11" })}
      >
        <ArrowLeft class="size-5" />
      </Sheet.Close>
      <Sheet.Title class="text-base font-semibold">{title}</Sheet.Title>
      <Sheet.Description class="sr-only">{description}</Sheet.Description>
    </Sheet.Header>
    <div class="overflow-y-auto overscroll-contain px-3 pt-2">
      {@render children()}
    </div>
  </Sheet.Content>
</Sheet.Root>
