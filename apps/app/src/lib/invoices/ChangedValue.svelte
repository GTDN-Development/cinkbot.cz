<script lang="ts">
  import { ArrowRight } from "@lucide/svelte";
  import { displayValue } from "./source-changes.ts";
  let {
    change,
    bankAccountLabels,
  }: {
    change: { field: string; before: string | number; after: string | number };
    bankAccountLabels?: Record<string, string>;
  } = $props();
</script>

<span class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] wrap-anywhere">
  <span
    class="min-w-0 font-normal whitespace-pre-line text-muted-foreground"
    class:line-through={change.before !== ""}
  >
    <span class="sr-only">Původně </span>{displayValue(
      change.field,
      change.before,
      bankAccountLabels
    )}
  </span>
  <ArrowRight class="size-3.5 shrink-0 text-muted-foreground" />
  <span class="min-w-0 font-semibold whitespace-pre-line">
    <span class="sr-only">Nově </span>{change.after === ""
      ? "Vymazat údaj"
      : displayValue(change.field, change.after, bankAccountLabels)}
  </span>
</span>
