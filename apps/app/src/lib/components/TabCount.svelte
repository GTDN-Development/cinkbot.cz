<script lang="ts">
  let {
    value,
    scope,
    failed,
  }: {
    value: number | undefined;
    scope: string;
    failed: boolean;
  } = $props();

  // Invoice counts depend on the search text. Directory counts cover the entire
  // profile. Keep only the most recent count for this tab's current scope.
  let previous = $state.raw<{ scope: string; value: number }>();
  $effect(() => {
    if (failed || (value === undefined && previous?.scope !== scope)) previous = undefined;
    else if (value !== undefined) previous = { scope, value };
  });
  const count = $derived(value ?? (previous?.scope === scope ? previous.value : undefined));
</script>

<span
  class="min-w-[2ch] truncate text-muted-foreground tabular-nums"
  aria-hidden={failed || count === undefined}
>
  {failed ? "—" : (count ?? "…")}
</span>
