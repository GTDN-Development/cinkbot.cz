import { onResume } from "../refresh.svelte.ts";

// The same queued message can be visible in the detail or in a quick action.
// Wait for each read to finish and slow down if delivery takes longer.
export function watchDelivery(
  pendingId: () => string | undefined,
  loading: () => boolean,
  refresh: () => Promise<void>
) {
  const pending = $derived(pendingId());
  const started = $derived(pending ? Date.now() : 0);

  function update() {
    if (pending && !loading() && !document.hidden && navigator.onLine) void refresh();
  }

  onResume(update);
  $effect(() => {
    if (!pending || loading()) return;
    const elapsed = Date.now() - started;
    const timer = setTimeout(update, elapsed < 30_000 ? 2500 : elapsed < 120_000 ? 10_000 : 30_000);
    return () => clearTimeout(timer);
  });
}
