<script lang="ts">
  import WorkspacePage from "#lib/components/WorkspacePage.svelte";
  import type { PageProps } from "./$types";
  let { data }: PageProps = $props();
</script>

<WorkspacePage {data} />
