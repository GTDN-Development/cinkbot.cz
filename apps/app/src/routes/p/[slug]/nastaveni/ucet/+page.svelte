<script lang="ts">
  import ProfileInfo from "#lib/settings/ProfileInfo.svelte";
  import type { PageProps } from "./$types";
  let { data }: PageProps = $props();
</script>

<ProfileInfo {data} />
