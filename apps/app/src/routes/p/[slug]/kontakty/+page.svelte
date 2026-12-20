<script lang="ts">
  import DirectoryPage from "#lib/directory/DirectoryPage.svelte";
  import type { PageProps } from "./$types";
  let { data }: PageProps = $props();
</script>

<DirectoryPage profile={data.profile} view="customers" />
