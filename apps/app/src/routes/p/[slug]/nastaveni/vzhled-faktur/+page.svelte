<script lang="ts">
  import SupplierPanel from "#lib/settings/SupplierPanel.svelte";
  import type { PageProps } from "./$types";
  let { data, form }: PageProps = $props();
</script>

<SupplierPanel {data} {form} view="appearance" />
