<script lang="ts">
  import type { InvoiceTag } from "@cinkbot/core/invoice";
  import { Badge } from "@cinkbot/ui/badge";
  import { fixedPalette } from "../colors.ts";

  let {
    tag,
    compact = false,
    dotOnly = false,
  }: { tag: InvoiceTag; compact?: boolean; dotOnly?: boolean } = $props();

  const palette = $derived({
    "data-palette": tag.paletteKey ?? "custom",
    style: tag.paletteKey ? undefined : fixedPalette(tag.color),
  });
</script>

{#snippet dot()}
  <span
    data-tag-dot
    aria-hidden="true"
    class={["bg-primary ring-border shrink-0 rounded-full ring-1", dotOnly ? "size-2.5" : "size-2"]}
    {...dotOnly ? palette : {}}
  ></span>
{/snippet}

{#if dotOnly}
  {@render dot()}
{:else}
  <Badge
    variant="secondary"
    title={tag.name}
    class={["max-w-full gap-1.5", !compact && "h-auto min-h-5 rounded-xl whitespace-normal"]}
    {...palette}
  >
    {@render dot()}
    <span class={compact ? "truncate" : "wrap-anywhere"}>{tag.name}</span>
  </Badge>
{/if}
