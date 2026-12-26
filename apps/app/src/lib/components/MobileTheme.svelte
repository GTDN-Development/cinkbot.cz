<script lang="ts">
  import { ArrowLeft, ChevronRight } from "@lucide/svelte";
  import { buttonVariants } from "@cinkbot/ui/button";
  import * as Sheet from "@cinkbot/ui/sheet";
  import ThemeSwitcher, { type themeChoices } from "./ThemeSwitcher.svelte";

  let trigger: HTMLButtonElement | null = $state(null);
  let { current }: { current: (typeof themeChoices)[number] } = $props();
</script>

<Sheet.Root>
  <Sheet.Trigger
    bind:ref={trigger}
    class={buttonVariants({
      variant: "ghost",
      class: "h-12 w-full justify-start gap-3 px-3",
    })}
  >
    <current.icon aria-hidden="true" class="size-[18px] text-muted-foreground" />
    Vzhled
    <span class="ml-auto text-[13px] font-normal text-muted-foreground">{current.label}</span>
    <ChevronRight class="text-muted-foreground" aria-hidden="true" />
  </Sheet.Trigger>
  <Sheet.Content
    side="bottom"
    showCloseButton={false}
    onCloseAutoFocus={(event) => {
      // WebKit can leave the previously focused link active on a pointer click.
      if (trigger?.isConnected) {
        event.preventDefault();
        trigger.focus({ preventScroll: true });
      }
    }}
    class="mx-auto max-h-[90dvh] max-w-lg gap-0 rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))]"
  >
    <Sheet.Header class="flex-row items-center gap-2 border-b p-2">
      <Sheet.Close
        aria-label="Zpět do nabídky"
        class={buttonVariants({ variant: "ghost", size: "icon", class: "size-11" })}
      >
        <ArrowLeft class="size-5" />
      </Sheet.Close>
      <Sheet.Title class="text-base font-semibold">Vzhled</Sheet.Title>
      <Sheet.Description class="sr-only">Vyberte barevný režim aplikace.</Sheet.Description>
    </Sheet.Header>
    <div class="overflow-y-auto overscroll-contain px-3 pt-2">
      <ThemeSwitcher list />
    </div>
  </Sheet.Content>
</Sheet.Root>
