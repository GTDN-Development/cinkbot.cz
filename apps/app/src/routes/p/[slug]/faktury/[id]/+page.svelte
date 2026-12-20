<script lang="ts">
  import { goto, refreshAll } from "$app/navigation";
  import { onMount } from "svelte";
  import InvoiceDetail from "#lib/invoices/InvoiceDetail.svelte";
  import DeleteDraft from "#lib/invoices/DeleteDraft.svelte";
  import { showPdf } from "#lib/invoices/print.ts";
  import { viewHref } from "#lib/navigation.ts";
  import { getWorkspace } from "#lib/workspace.ts";
  import type { PageProps } from "./$types";
  let { data }: PageProps = $props();
  const workspace = getWorkspace();
  const invoice = $derived(data.detail.invoice);
  let printing = $state<"preview" | "download">();
  let deleting = $state(false);
  let problem = $state<string>();

  async function print(download: boolean) {
    if (printing) return;
    problem = undefined;
    printing = download ? "download" : "preview";
    try {
      problem = await showPdf(data.profile.slug, {
        id: invoice.id,
        download,
        version: invoice.number ? invoice.version : undefined,
      });
    } finally {
      printing = undefined;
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
    >{invoice.number ? "Faktura " + invoice.number : "Koncept faktury"} · {data.profile.name} · Cinkbot</title
  >
</svelte:head>
<InvoiceDetail
  profile={data.profile}
  detail={data.detail}
  payments={data.payments}
  {printing}
  {problem}
  onpreview={() => print(false)}
  ondownload={() => print(true)}
  ondelete={() => (deleting = true)}
/>
<DeleteDraft
  bind:open={deleting}
  organizationId={data.profile.id}
  id={invoice.id}
  version={invoice.version}
  onremoved={() => goto(viewHref(data.profile.slug, "invoices"), { replace: true })}
/>
