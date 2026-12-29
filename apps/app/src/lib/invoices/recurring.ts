import { addOrder, type InvoiceOrder } from "./invoice-sorting.ts";
import { onMount } from "svelte";
import { createSubscriber } from "svelte/reactivity";
import { pragueTime } from "@cinkbot/core/recurring";
import { invalidate } from "$app/navigation";
import { addPagination } from "../pagination.ts";
import { onResume } from "../refresh.svelte.ts";
import { getWorkspace } from "../workspace.ts";
import { today } from "./format.ts";

// Keep a long-open editor or a paused template accurate across a scheduled
// minute. The server independently decides when to issue and queue the PDF.
const minute = createSubscriber((update) => {
  let timer: number;
  function schedule() {
    timer = window.setTimeout(
      () => {
        update();
        schedule();
      },
      60_000 - (Date.now() % 60_000)
    );
  }
  schedule();
  return () => window.clearTimeout(timer);
});

export function recurringClock() {
  minute();
  return { day: today(), time: pragueTime() };
}

export function deliveryProblem(issues?: { field: string; code: string }[]) {
  for (const { field, code } of issues ?? []) {
    if (field === "expectedRecipient" && code === "changed")
      return "E-mail odběratele se změnil. Před odesíláním zkontrolujte novou adresu.";
    if (field === "customerId" && code === "missing_email")
      return "Odběratel nemá e-mail. Doplňte ho v kontaktu nebo vypněte odesílání.";
    if (field === "sendTime" && code === "missing_reply_to")
      return "Ve fakturačním profilu chybí e-mail pro odpovědi. Doplňte ho nebo vypněte odesílání.";
    if (field === "sendTime" && code === "mail_unavailable")
      return "Odesílání e-mailů není na serveru nastavené. Šablonu můžete uložit bez odesílání.";
  }
}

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
