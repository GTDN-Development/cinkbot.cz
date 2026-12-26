import { addOrder, type InvoiceOrder } from "./invoice-sorting.ts";
import { onMount } from "svelte";
import { invalidate } from "$app/navigation";
import { addPagination } from "../pagination.ts";
import { onResume } from "../refresh.svelte.ts";
import { getWorkspace } from "../workspace.ts";

export function recurringUrl(
  path: string,
  search: string,
  limit: number,
  offset = 0,
  order: InvoiceOrder = null
) {
  const params = new URLSearchParams();
  if (search) params.set("q", search);
  addOrder(params, order);
  addPagination(params, offset, limit);
  return params.size ? path + "?" + params : path;
}

// The worker can issue an invoice while the user is in another tab.
export function watchRecurring(busy?: () => boolean) {
  const workspace = getWorkspace();
  const refresh = () => invalidate("app:recurring", true);
  const resume = () => {
    if (!busy?.()) void refresh();
  };
  onResume(resume);
  onMount(() => {
    workspace.refresh = resume;
    return () => {
      if (workspace.refresh === resume) delete workspace.refresh;
    };
  });
  return refresh;
}
