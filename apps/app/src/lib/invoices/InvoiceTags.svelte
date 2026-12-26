<script lang="ts">
  import type { InvoiceTag } from "@cinkbot/core/invoice";
  import { Badge, badgeVariants } from "@cinkbot/ui/badge";

  let { tags, compact = false }: { tags: InvoiceTag[]; compact?: boolean } = $props();
  let expanded = $state(false);
  const shown = $derived(compact && !expanded ? tags.slice(0, 2) : tags);
</script>

{#if tags.length}
  <div class="flex min-w-0 flex-wrap items-center gap-1">
    {#each shown as tag (tag.name)}
      <Badge
        variant="outline"
        title={tag.name}
        class={[
          "max-w-full gap-1.5 border-transparent",
          !compact && "h-auto min-h-5 rounded-xl whitespace-normal",
        ]}
        style="background-color:color-mix(in srgb,{tag.color} 12%,transparent)"
      >
        <span
          class="size-2 shrink-0 rounded-full ring-1 ring-foreground/15"
          style:background-color={tag.color}
        ></span>
        <span class={compact ? "truncate" : "wrap-anywhere"}>{tag.name}</span>
      </Badge>
    {/each}
    {#if compact && tags.length > 2}
      <button
        type="button"
        class={badgeVariants({
          variant: "outline",
          class: "relative z-1 cursor-pointer hover:bg-muted",
        })}
        aria-expanded={expanded}
        aria-label={expanded ? "Sbalit štítky" : "Zobrazit další štítky"}
        title={expanded
          ? "Sbalit štítky"
          : tags
              .slice(2)
              .map((tag) => tag.name)
              .join(", ")}
        onclick={() => (expanded = !expanded)}
      >
        {expanded ? "Méně" : "+" + (tags.length - 2)}
      </button>
    {/if}
  </div>
{/if}
