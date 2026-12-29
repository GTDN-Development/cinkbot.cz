<script lang="ts">
  import { money } from "./format.ts";

  let {
    label,
    halere,
    total = false,
  }: { label: string; halere: number; total?: boolean } = $props();
</script>

<!-- Wrap a long figure onto its own line before splitting it between digits. -->
<div class="flex min-w-0 flex-wrap items-baseline gap-x-3">
  <dt class="text-muted-foreground">{label}</dt>
  <dd
    class={[
      "ml-auto text-right wrap-anywhere tabular-nums",
      total && "text-xl font-semibold tracking-tight",
    ]}
  >
    {money(halere)}
  </dd>
</div>
