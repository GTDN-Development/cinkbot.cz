<script lang="ts">
  import ProfileAddress from "#lib/settings/ProfileAddress.svelte";
  import SupplierPanel from "#lib/settings/SupplierPanel.svelte";
  import type { PageProps } from "./$types";
  let { data, form }: PageProps = $props();
</script>

<SupplierPanel {data} {form} view="supplier" />
{#key data.profile.slug}
  <ProfileAddress profile={data.profile} failure={form?.addressError ? form : undefined} />
{/key}
