<script lang="ts">
  import { goto, invalidate, refreshAll } from "$app/navigation";
  import { onMount } from "svelte";
  import { creditTitle } from "@cinkbot/core/invoice";
  import InvoiceDetail from "#lib/invoices/InvoiceDetail.svelte";
  import { trackInvoiceReturn } from "#lib/invoices/list-context.ts";
  import DeleteDraft from "#lib/invoices/DeleteDraft.svelte";
  import { showPdf } from "#lib/invoices/print.ts";
  import { viewHref } from "#lib/navigation.ts";
  import { onResume } from "#lib/refresh.svelte.ts";
  import { getWorkspace } from "#lib/workspace.ts";
  import type { PageProps } from "./$types";
  let { data }: PageProps = $props();
  const workspace = getWorkspace();
  const origin = trackInvoiceReturn();
  const list = $derived(origin?.list ?? viewHref(data.profile.slug, "invoices"));
  const invoice = $derived(data.detail.invoice);
  let printing = $state(false);
  let deletion = $state<{
    open: boolean;
    organizationId: string;
    id: string;
    version: number;
    description: string;
  }>();
  let problem = $state<string>();
  let refreshFailed = $state(false);

  function confirmDelete() {
    const saved = new Date(invoice.updatedAt).toLocaleString("cs-CZ", {
      timeZone: "Europe/Prague",
    });
    deletion = {
      open: true,
      organizationId: data.profile.id,
      id: invoice.id,
      version: invoice.version,
      description: (invoice.customer?.fields.name || "Bez odběratele") + " · uloženo " + saved,
    };
  }

  // A WebMCP write or navigation to another draft invalidates the consent.
  $effect(() => {
    if (
      deletion &&
      (deletion.organizationId !== data.profile.id ||
        deletion.id !== invoice.id ||
        deletion.version !== invoice.version ||
        invoice.status !== "draft")
    )
      deletion = undefined;
  });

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
  // An agent or another tab can change this document while we're away.
  // Let open forms finish against their original version.
  onResume(async () => {
    if (
      printing ||
      deletion?.open ||
      document.querySelector('[role="dialog"], [role="alertdialog"], #internal-note')
    )
      return;
    try {
      await invalidate("app:invoice", true);
      refreshFailed = false;
    } catch {
      refreshFailed = true;
    }
  });
  onMount(() => {
    workspace.refresh = refreshAll;
    return () => {
      if (workspace.refresh === refreshAll) delete workspace.refresh;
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
  bankAccountLabels={data.bankAccountLabels}
  payments={data.payments}
  {printing}
  problem={problem ??
    (refreshFailed ? "Detail se nepodařilo aktualizovat. Obnovte stránku." : undefined)}
  onprint={print}
  ondelete={confirmDelete}
/>
{#if deletion}
  <DeleteDraft
    bind:open={deletion.open}
    organizationId={deletion.organizationId}
    id={deletion.id}
    version={deletion.version}
    description={deletion.description}
    onremoved={() => goto(list, { replace: true })}
  />
{/if}
