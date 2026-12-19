<script lang="ts">
  import { page } from "$app/state";
  import { CircleAlert, CircleCheck } from "@lucide/svelte";
  import * as Alert from "@cinkbot/ui/alert";
  import AppShell from "#lib/components/AppShell.svelte";
  import { connectWebMcp } from "#lib/webmcp.ts";
  import { setWorkspace } from "#lib/workspace.ts";
  import { labels } from "#lib/navigation.ts";
  import type { Feedback } from "#lib/feedback.ts";
  import type { SubmitFunction } from "$app/forms";
  import type { LayoutProps } from "./$types";

  let { data, children }: LayoutProps = $props();
  const userId = $derived(data.user.id);
  const profileId = $derived(data.profile.id);
  const form: Feedback | null = $derived(page.form);
  let pending = $state(false);
  const submit: SubmitFunction = async ({ cancel }) => {
    if (pending) return cancel();
    pending = true;
    if (workspace.canLeave && !(await workspace.canLeave())) {
      pending = false;
      return cancel();
    }
    return async ({ formElement, update }) => {
      try {
        if (formElement.isConnected) await update({ navigate: false });
      } finally {
        pending = false;
      }
    };
  };
  const workspace = setWorkspace({ submit });
  $effect(() => connectWebMcp(userId, profileId, () => workspace.refresh?.()));
</script>

<svelte:head>
  <title>{labels[data.view]} · {data.profile.name} · Cinkbot</title>
</svelte:head>

<div aria-busy={pending}>
  {#key userId + ":" + profileId}
    <AppShell {data} {submit} view={data.view}>
      {#if form?.error && !form.field}
        <Alert.Root class="mb-5" variant="destructive">
          <CircleAlert /><Alert.Description>{form.error}</Alert.Description>
        </Alert.Root>
      {:else if form?.success && !form.invitationUrl}
        <Alert.Root class="mb-5" role="status">
          <CircleCheck /><Alert.Description>{form.success}</Alert.Description>
        </Alert.Root>
      {/if}
      {@render children()}
    </AppShell>
  {/key}
</div>
