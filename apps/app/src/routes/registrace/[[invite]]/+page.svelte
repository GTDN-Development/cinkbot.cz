<script lang="ts">
  import AccountPage from "#lib/components/AccountPage.svelte";
  import type { PageProps } from "./$types";
  let { data, form }: PageProps = $props();
</script>

<AccountPage {data} {form} />
