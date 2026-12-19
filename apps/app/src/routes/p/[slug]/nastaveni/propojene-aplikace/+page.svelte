<script lang="ts">
  import Connections from "#lib/settings/Connections.svelte";
  import type { PageProps } from "./$types";
  let { data }: PageProps = $props();
</script>

<Connections profile={data.profile} />
