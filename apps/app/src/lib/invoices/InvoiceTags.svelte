<script lang="ts">
  import type { InvoiceTag } from "@cinkbot/core/invoice";
  import { badgeVariants } from "@cinkbot/ui/badge";
  import InvoiceTagBadge from "./InvoiceTagBadge.svelte";

  let {
    tags,
    compact = false,
    onedit,
  }: { tags: InvoiceTag[]; compact?: boolean; onedit?: (trigger: HTMLElement) => void } = $props();
  let expanded = $state(false);
  const shown = $derived(compact && !expanded ? tags.slice(0, 2) : tags);
</script>

{#if tags.length}
  <div class="flex min-w-0 flex-wrap items-center gap-1">
    {#each shown as tag (tag.name)}
      {#if onedit}
        <button
          type="button"
          class="hover:ring-ring focus-visible:ring-ring relative z-1 inline-flex max-w-full cursor-pointer items-center rounded-full hover:ring-1 focus-visible:ring-2"
          aria-haspopup="dialog"
          title="Upravit štítky"
          onclick={(e) => onedit(e.currentTarget)}
        >
          <InvoiceTagBadge {tag} {compact} />
        </button>
      {:else}
        <InvoiceTagBadge {tag} {compact} />
      {/if}
    {/each}
    {#if compact && tags.length > 2}
      <button
        type="button"
        class="relative z-1 inline-flex cursor-pointer items-center rounded-full focus-visible:ring-2"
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
        <span class={badgeVariants({ variant: "outline", class: "hover:bg-muted" })}>
          {expanded ? "Méně" : "+" + (tags.length - 2)}
        </span>
      </button>
    {/if}
  </div>
{/if}
