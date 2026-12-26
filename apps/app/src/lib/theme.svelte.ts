import { createContext, onMount } from "svelte";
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
  const systemDark = new MediaQuery("(prefers-color-scheme: dark)");
  $effect(() => {
    const root = document.documentElement;
    root.dataset.theme = value;
    root.classList.toggle("dark", value === "system" ? systemDark.current : value === "dark");
  });
  onMount(() => {
    function sync() {
      try {
        value = preference(localStorage.getItem(key));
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
      return value;
    },
    select(mode) {
      value = mode;
      try {
        localStorage.setItem(key, mode);
      } catch {
        // Storage can be disabled. The choice still lasts for this page.
      }
    },
  });
}
