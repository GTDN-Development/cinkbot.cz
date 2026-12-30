<script lang="ts">
  import { page } from "$app/state";
  import { invalidate } from "$app/navigation";
  import { CircleAlert, CircleCheck } from "@lucide/svelte";
  import * as Alert from "@cinkbot/ui/alert";
  import type { ProfileColor } from "@cinkbot/core/profile-colors";
  import AppShell from "#lib/components/AppShell.svelte";
  import { connectWebMcp } from "#lib/webmcp.ts";
  import { preloadLists } from "#lib/list-navigation.svelte.ts";
  import { setWorkspace } from "#lib/workspace.ts";
  import { viewLabel } from "#lib/navigation.ts";
  import type { Feedback } from "#lib/feedback.ts";
  import { applyAction, type SubmitFunction } from "$app/forms";
  import type { LayoutProps } from "./$types";

  let { data, children }: LayoutProps = $props();
  const userId = $derived(data.user.id);
  const profileId = $derived(data.profile.id);
  const profileRole = $derived(data.profile.role);
  const form: Feedback | null = $derived(page.form);
  let pending = $state.raw<{
    form: HTMLFormElement;
    signingOut: boolean;
    switchingTo: string;
    departing?: boolean;
  } | null>(null);
  const submit: SubmitFunction = async ({ action, formData, formElement, cancel }) => {
    if (pending?.form.isConnected) return cancel();
    const signingOut = action.searchParams.has("/signOut");
    const switchingTo = action.searchParams.has("/switchBusiness")
      ? String(formData.get("organizationId") ?? "")
      : "";
    pending = { form: formElement, signingOut, switchingTo };
    if ((workspace.canLeave && !(await workspace.canLeave())) || !formElement.isConnected) {
      if (pending?.form === formElement) pending = null;
      return cancel();
    }
    // Discard approval lasts only for this submission. A failed sign-out or
    // profile switch leaves the mounted editor and its navigation guard intact.
    if (signingOut || switchingTo)
      pending = { form: formElement, signingOut, switchingTo, departing: true };
    return async ({ result, update }) => {
      try {
        if (!formElement.isConnected) return;
        if ((signingOut || switchingTo) && result.type === "error" && !result.location) {
          await applyAction({
            type: "failure",
            location: action.pathname,
            status: 503,
            data: {
              action: signingOut ? "signOut" : "switchBusiness",
              error: signingOut
                ? "Odhlášení se nepodařilo potvrdit. Zkontrolujte připojení a zkuste to znovu."
                : "Profil se nepodařilo přepnout. Zkontrolujte připojení a zkuste to znovu.",
            },
          });
        } else {
          await update({ navigate: false });
        }
      } finally {
        if (pending?.form === formElement) pending = null;
      }
    };
  };
  let previewColor = $state<ProfileColor>();
  const workspace = setWorkspace({
    previewProfileColor(color) {
      previewColor = color;
    },
    listPreloaded: preloadLists(() => data),
    get compactHint() {
      return data.compactHint;
    },
    submit,
    get departing() {
      return !!pending?.departing;
    },
  });
  $effect(() => {
    // Replace the registered tools if another session changed our role.
    void profileRole;
    return connectWebMcp(userId, profileId, (name) => {
      workspace.refresh?.();
      if (
        ["update_billing_profile", "update_invoice_settings", "update_preferences"].includes(name)
      )
        void invalidate("app:profiles", true);
    });
  });
</script>

<svelte:head>
  <title
    >{viewLabel(data.view, data.profile.role === "owner")} · {data.profile.name} · Cinkbot</title
  >
</svelte:head>

<div aria-busy={!!pending} data-profile-color={previewColor ?? data.profile.profileColor}>
  {#key userId + ":" + profileId}
    <AppShell
      {data}
      {submit}
      view={data.view}
      signingOut={pending?.signingOut ?? false}
      switchingTo={pending?.switchingTo ?? ""}
    >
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
