<script lang="ts">
  import { goto, invalidate, refreshAll } from "$app/navigation";
  import { onMount } from "svelte";
  import { creditTitle } from "@cinkbot/core/invoice";
  import InvoiceDetail from "#lib/invoices/InvoiceDetail.svelte";
  import { trackInvoiceReturn } from "#lib/invoices/list-context.ts";
  import DeleteDraft from "#lib/invoices/DeleteDraft.svelte";
  import { showPdf } from "#lib/invoices/print.ts";
  import { viewHref } from "#lib/navigation.ts";
  import { getWorkspace } from "#lib/workspace.ts";
  import type { PageProps } from "./$types";
  let { data }: PageProps = $props();
  const workspace = getWorkspace();
  const origin = trackInvoiceReturn();
  const list = $derived(origin?.list ?? viewHref(data.profile.slug, "invoices"));
  const invoice = $derived(data.detail.invoice);
  let printing = $state(false);
  let deleting = $state(false);
  let problem = $state<string>();
  let refreshFailed = $state(false);

  async function print() {
    if (printing) return;
    problem = undefined;
    printing = true;
    try {
      problem = await showPdf(data.profile.slug, { invoice });
    } finally {
      printing = false;
    }
  }
  onMount(() => {
    workspace.refresh = () => void refreshAll();
    // An agent or another tab can change this document while we're away.
    // Let open forms finish against their original version.
    const resume = async () => {
      if (
        !navigator.onLine ||
        printing ||
        deleting ||
        document.querySelector('[role="dialog"], [role="alertdialog"], #internal-note')
      )
        return;
      try {
        await invalidate("app:invoice", true);
        refreshFailed = false;
      } catch {
        refreshFailed = true;
      }
    };
    window.addEventListener("focus", resume);
    window.addEventListener("online", resume);
    return () => {
      delete workspace.refresh;
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", resume);
    };
  });
</script>

<svelte:head>
  <title
    >{invoice.number
      ? (invoice.credit ? creditTitle(invoice) : "Faktura") + " " + invoice.number
      : "Koncept faktury"} · {data.profile.name} · Cinkbot</title
  >
</svelte:head>
<InvoiceDetail
  {list}
  fromCustomer={!!origin?.customer}
  profile={data.profile}
  detail={data.detail}
  payments={data.payments}
  {printing}
  problem={problem ??
    (refreshFailed ? "Detail se nepodařilo aktualizovat. Obnovte stránku." : undefined)}
  onprint={print}
  ondelete={() => (deleting = true)}
/>
<DeleteDraft
  bind:open={deleting}
  organizationId={data.profile.id}
  id={invoice.id}
  version={invoice.version}
  onremoved={() => goto(list, { replace: true })}
/>
