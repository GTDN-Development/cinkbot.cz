<script lang="ts">
  import ProfileAddress from "#lib/settings/ProfileAddress.svelte";
  import SupplierPanel from "#lib/settings/SupplierPanel.svelte";
  import type { PageProps } from "./$types";
  let { data, form }: PageProps = $props();
  let addressForm = $state<ProfileAddress>();
</script>

<SupplierPanel {data} {form} {addressForm} view="supplier" />
{#key data.profile.slug}
  <ProfileAddress
    bind:this={addressForm}
    profile={data.profile}
    failure={form?.addressError ? form : undefined}
  />
{/key}
