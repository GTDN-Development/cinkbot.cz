import { onMount, untrack } from "svelte";
import { navigating } from "$app/state";
import type { RemoteQuery } from "$app/server";

// SvelteKit keeps old results across page and filter changes. Hydration already
// has fresh server data. Watch the query identity, never its own loading state.
export function refreshOnReuse(
  read: () => Pick<RemoteQuery<unknown>, "loading" | "refresh"> | undefined,
  preloaded?: () => boolean
) {
  let first = true;
  $effect(() => {
    const request = read();
    untrack(() => {
      const initialLoad = first && (!navigating.from || preloaded?.());
      first = false;
      if (!initialLoad && request && !request.loading)
        void request.refresh().catch(() => undefined);
    });
  });
}

// Returning to a tab can fire visibilitychange, focus and online in one burst.
// A restored document can also come from the browser's back/forward cache.
export function onResume(refresh: () => void) {
  onMount(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    let timer: number | undefined;
    function schedule() {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!document.hidden && navigator.onLine) refresh();
      }, 100);
    }
    document.addEventListener("visibilitychange", schedule, options);
    window.addEventListener("focus", schedule, options);
    window.addEventListener("online", schedule, options);
    window.addEventListener(
      "pageshow",
      (event) => {
        if (event.persisted) schedule();
      },
      options
    );
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  });
}
