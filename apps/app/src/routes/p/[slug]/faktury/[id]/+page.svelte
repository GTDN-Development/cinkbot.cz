<script lang="ts">
  import { goto, refreshAll } from "$app/navigation";
  import { onMount } from "svelte";
  import { creditTitle } from "@cinkbot/core/invoice";
  import InvoiceDetail from "#lib/invoices/InvoiceDetail.svelte";
  import DeleteDraft from "#lib/invoices/DeleteDraft.svelte";
  import { showPdf } from "#lib/invoices/print.ts";
  import { viewHref } from "#lib/navigation.ts";
  import { getWorkspace } from "#lib/workspace.ts";
  import type { PageProps } from "./$types";
  let { data }: PageProps = $props();
  const workspace = getWorkspace();
  const invoice = $derived(data.detail.invoice);
  let printing = $state(false);
  let deleting = $state(false);
  let problem = $state<string>();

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
    return () => {
      delete workspace.refresh;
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
  profile={data.profile}
  detail={data.detail}
  payments={data.payments}
  {printing}
  {problem}
  onprint={print}
  ondelete={() => (deleting = true)}
/>
<DeleteDraft
  bind:open={deleting}
  organizationId={data.profile.id}
  id={invoice.id}
  version={invoice.version}
  onremoved={() => goto(viewHref(data.profile.slug, "invoices"), { replace: true })}
/>
