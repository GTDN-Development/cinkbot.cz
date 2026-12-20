<script lang="ts">
  import { onNavigate } from "$app/navigation";
  import { page } from "$app/state";
  import { getWorkspace } from "#lib/workspace.ts";
  import DirectoryPage from "#lib/directory/DirectoryPage.svelte";
  import type { PageProps } from "./$types";
  let { data }: PageProps = $props();
  const workspace = getWorkspace();

  // Remember this tab's filters without adding list state to the contact URL.
  onNavigate(({ to }) => {
    if (to?.route.id !== "/p/[slug]/kontakty/[id]") return;
    const url = page.shallow?.url ?? page.url;
    workspace.customerReturn = { detail: to.url.pathname, list: url.pathname + url.search };
  });
</script>

<DirectoryPage profile={data.profile} view="customers" />
