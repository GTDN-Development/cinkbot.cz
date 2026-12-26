<script lang="ts">
  import { ChevronDown, ChevronLeft, ChevronRight } from "@lucide/svelte";
  import { Button } from "@cinkbot/ui/button";
  import * as DropdownMenu from "@cinkbot/ui/dropdown-menu";
  import { pageSizes } from "../pagination.ts";

  let {
    label,
    offset,
    limit,
    total,
    busy,
    href,
    onpage,
    onresize,
  }: {
    label: string;
    offset: number;
    limit: number;
    total: number;
    busy: boolean;
    href?: (offset: number) => string;
    onpage?: (offset: number) => void;
    onresize: (size: number) => void;
  } = $props();
</script>

<div
  class="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-[13px] tabular-nums"
>
  <p class="text-muted-foreground" aria-live="polite">
    {offset + 1}–{Math.min(offset + limit, total)} z {total}
  </p>
  <div class="ml-auto flex items-center gap-2 noscript:hidden">
    <span class="text-muted-foreground">Na stránku</span>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <Button
            {...props}
            aria-label={"Záznamů na stránku · " + limit}
            class="w-18 justify-between font-normal max-md:h-11"
            variant="outline"
            size="sm"
            disabled={busy}
          >
            {limit}<ChevronDown class="text-muted-foreground" />
          </Button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end" side="top" class="min-w-24 rounded-lg">
        <DropdownMenu.RadioGroup
          value={String(limit)}
          onValueChange={(size) => onresize(Number(size))}
        >
          {#each pageSizes as size}
            <DropdownMenu.RadioItem
              value={String(size)}
              closeOnSelect
              class="min-h-9 tabular-nums max-md:min-h-11"
            >
              {size}
            </DropdownMenu.RadioItem>
          {/each}
        </DropdownMenu.RadioGroup>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  </div>
  {#if total > limit || offset}
    <nav class="flex gap-2 max-sm:basis-full max-sm:[&>*]:flex-1" aria-label={label}>
      {#each [-1, 1] as step}
        {@const previous = step < 0}
        {@const next = Math.max(0, offset + step * limit)}
        <Button
          size="sm"
          class="aria-disabled:opacity-50 max-md:h-11"
          variant="outline"
          href={href?.(next)}
          onclick={onpage ? () => onpage?.(next) : undefined}
          disabled={busy || (previous ? !offset : next >= total)}
        >
          {#if previous}<ChevronLeft />Předchozí{:else}Další<ChevronRight />{/if}
        </Button>
      {/each}
    </nav>
  {/if}
</div>
