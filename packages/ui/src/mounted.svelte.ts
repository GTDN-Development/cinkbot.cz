import { onMount } from "svelte";

// A rendered JS-only action cannot handle the first click until Svelte
// attaches its handlers. Native links and submit buttons work immediately.
export function useMounted() {
  let mounted = $state(false);
  onMount(() => {
    mounted = true;
  });
  return () => mounted;
}
