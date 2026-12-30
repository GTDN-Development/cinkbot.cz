import { createContext, onMount } from "svelte";
import { page } from "$app/state";
import { MediaQuery } from "svelte/reactivity";

type Theme = "system" | "light" | "dark";
const key = "cinkbot-theme";
const [getTheme, setTheme] = createContext<{
  readonly value: Theme;
  select(value: Theme): void;
}>();
export { getTheme };

function preference(value: string | null | undefined): Theme {
  return value === "dark" || value === "light" ? value : "system";
}

export function initTheme() {
  // The head script already applied the preference, even if hydration is delayed.
  let value = $state<Theme>(preference(globalThis.document?.documentElement.dataset.theme));
  const fallback = $derived(preference((page.data as { defaultTheme?: Theme }).defaultTheme));
  let local = $state(true);
  const selected = $derived(local ? value : fallback);
  const systemDark = new MediaQuery("(prefers-color-scheme: dark)");
  $effect(() => {
    const root = document.documentElement;
    const dark = selected === "system" ? systemDark.current : selected === "dark";
    root.dataset.theme = selected;
    if (root.classList.contains("dark") === dark) return;

    root.setAttribute("data-theme-changing", "");
    root.classList.toggle("dark", dark);
    // Resolve the new colors with transitions disabled before restoring hover and focus.
    void getComputedStyle(document.body).color;
    root.removeAttribute("data-theme-changing");
  });
  onMount(() => {
    function sync() {
      try {
        const saved = localStorage.getItem(key);
        local = saved !== null;
        value = preference(saved);
      } catch {
        // Keep the in-memory preference if storage is blocked.
      }
    }
    function changed(event: StorageEvent) {
      if (event.key === key || event.key === null) sync();
    }
    window.addEventListener("storage", changed);
    window.addEventListener("pageshow", sync);
    // Another tab can change the preference between first paint and hydration.
    sync();
    return () => {
      window.removeEventListener("storage", changed);
      window.removeEventListener("pageshow", sync);
    };
  });
  setTheme({
    get value() {
      return selected;
    },
    select(mode) {
      local = true;
      value = mode;
      try {
        localStorage.setItem(key, mode);
      } catch {
        // Storage can be disabled. The choice still lasts for this page.
      }
    },
  });
}
