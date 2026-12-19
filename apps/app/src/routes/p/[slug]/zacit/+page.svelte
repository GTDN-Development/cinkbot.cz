<script lang="ts">
  import SupplierPanel from "#lib/settings/SupplierPanel.svelte";
  import type { PageProps } from "./$types";
  let { data }: PageProps = $props();
</script>

<SupplierPanel {data} form={null} view="setup" />
