<script lang="ts">
  import ProfileInfo from "#lib/settings/ProfileInfo.svelte";
  import Team from "#lib/components/Team.svelte";
  import { getWorkspace } from "#lib/workspace.ts";
  import type { PageProps } from "./$types";
  let { data, form }: PageProps = $props();
  const { submit } = getWorkspace();
</script>

{#if data.profile.role === "owner"}
  <Team {data} {form} {submit} />
{:else}
  <ProfileInfo {data} />
{/if}
