<script lang="ts">
  import type { Attachment } from "svelte/attachments";
  import { ArrowDown, ArrowUp, GripVertical } from "@lucide/svelte";
  import { Button } from "@cinkbot/ui/button";
  import * as Popover from "@cinkbot/ui/popover";

  let {
    id,
    handleRef,
    row,
    count,
    disabled,
    onmove,
  }: {
    id: string;
    handleRef: Attachment<Element>;
    row: number;
    count: number;
    disabled: boolean;
    onmove: (offset: -1 | 1) => void;
  } = $props();

  let open = $state(false);
  const label = $derived("Přesunout položku " + row);

  function move(offset: -1 | 1) {
    open = false;
    onmove(offset);
  }

  function keydown(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    move(event.key === "ArrowUp" ? -1 : 1);
  }
</script>

<Popover.Root bind:open>
  <Popover.Trigger {id} {disabled}>
    {#snippet child({ props })}
      <Button
        {...props}
        {@attach handleRef}
        variant="ghost"
        size="icon"
        class="-ml-1.5 size-8 shrink-0 cursor-grab touch-none text-muted-foreground select-none active:cursor-grabbing max-md:-ml-2 max-md:size-11"
        aria-label={label}
        aria-keyshortcuts="ArrowUp ArrowDown"
        title="Přetáhněte položku nebo ji posuňte šipkami nahoru a dolů"
        onkeydowncapture={keydown}
      >
        <GripVertical />
      </Button>
    {/snippet}
  </Popover.Trigger>
  <Popover.Content align="start" class="grid w-auto p-1" aria-label={label}>
    <Button
      variant="ghost"
      class="justify-start max-md:h-11"
      disabled={disabled || row === 1}
      onclick={() => move(-1)}
    >
      <ArrowUp />Posunout nahoru
    </Button>
    <Button
      variant="ghost"
      class="justify-start max-md:h-11"
      disabled={disabled || row === count}
      onclick={() => move(1)}
    >
      <ArrowDown />Posunout dolů
    </Button>
  </Popover.Content>
</Popover.Root>
