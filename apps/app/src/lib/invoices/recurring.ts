import { addOrder, type InvoiceOrder } from "./invoice-sorting.ts";
import { onMount } from "svelte";
import { invalidate } from "$app/navigation";
import { getWorkspace } from "../workspace.ts";

export function recurringUrl(path: string, search: string, offset = 0, order: InvoiceOrder = null) {
  const params = new URLSearchParams();
  if (search) params.set("q", search);
  addOrder(params, order);
  if (offset > 0) params.set("offset", String(offset));
  return params.size ? path + "?" + params : path;
}

// The worker can issue an invoice while the user is in another tab.
export function watchRecurring(busy?: () => boolean) {
  const workspace = getWorkspace();
  const refresh = () => invalidate("app:recurring", true);
  onMount(() => {
    const resume = () => {
      if (!busy?.()) void refresh();
    };
    workspace.refresh = resume;
    window.addEventListener("focus", resume);
    window.addEventListener("online", resume);
    return () => {
      delete workspace.refresh;
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", resume);
    };
  });
  return refresh;
}
