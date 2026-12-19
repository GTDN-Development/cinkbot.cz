<script lang="ts">
  import InvoiceList from "#lib/invoices/InvoiceList.svelte";
  import type { PageProps } from "./$types";
  let { data }: PageProps = $props();
</script>

<InvoiceList profile={data.profile} />
