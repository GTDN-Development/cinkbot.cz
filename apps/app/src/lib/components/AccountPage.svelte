<script lang="ts">
  import type { Snippet } from "svelte";
  import { enhance, type SubmitFunction } from "$app/forms";
  import { CircleAlert, CircleCheck, LogOut } from "@lucide/svelte";
  import * as Alert from "@cinkbot/ui/alert";
  import { Button } from "@cinkbot/ui/button";
  import logo from "@cinkbot/ui/brand/logo.svg";
  import type { Feedback } from "#lib/feedback.ts";
  import SignIn from "./SignIn.svelte";

  let {
    data,
    form,
    children,
  }: {
    data: {
      user: { email: string } | null;
      register: boolean;
      invite: string | null;
      next: string | null;
    };
    form?: Feedback | null;
    children?: Snippet<[SubmitFunction, boolean, Snippet]>;
  } = $props();

  const title = $derived(
    !data.user
      ? data.register
        ? "Registrace"
        : "Přihlášení"
      : data.invite
        ? "Pozvánka"
        : "Nový fakturační profil"
  );

  let pending = $state(false);
  const submit: SubmitFunction = ({ cancel }) => {
    if (pending) return cancel();
    pending = true;
    return async ({ formElement, update }) => {
      try {
        if (formElement.isConnected) await update({ navigate: false });
      } finally {
        pending = false;
      }
    };
  };
</script>

<svelte:head>
  <title>{title} · Cinkbot</title>
</svelte:head>

{#snippet feedback()}
  {#if form?.error && !form.field}
    <Alert.Root variant="destructive">
      <CircleAlert />
      <Alert.Description>{form.error}</Alert.Description>
    </Alert.Root>
  {:else if form?.success && !form.invitationUrl}
    <Alert.Root role="status">
      <CircleCheck />
      <Alert.Description>{form.success}</Alert.Description>
    </Alert.Root>
  {/if}
{/snippet}

<div aria-busy={pending}>
  {#if !data.user}
    <SignIn {data} {form} {submit} {pending} />
  {:else}
    <div class="flex min-h-dvh flex-col">
      <header class="border-b">
        <div class="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 sm:px-6">
          <img src={logo} alt="Cinkbot" width="112" class="mr-auto" />
          <span class="hidden max-w-60 truncate text-muted-foreground sm:block">
            {data.user.email}
          </span>
          <form method="POST" action="?/signOut" use:enhance={submit}>
            {#if data.invite}<input type="hidden" name="invite" value={data.invite} />{/if}
            <Button type="submit" variant="ghost" disabled={pending}><LogOut />Odhlásit se</Button>
          </form>
        </div>
      </header>

      {@render children?.(submit, pending, feedback)}
    </div>
  {/if}
</div>
