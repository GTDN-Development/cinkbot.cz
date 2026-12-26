<script lang="ts">
  import { tick, type Snippet } from "svelte";
  import { applyAction, enhance, type SubmitFunction } from "$app/forms";
  import { CircleAlert, CircleCheck, LoaderCircle, LogOut } from "@lucide/svelte";
  import * as Alert from "@cinkbot/ui/alert";
  import { Button } from "@cinkbot/ui/button";
  import Brand from "./Brand.svelte";
  import ThemeSwitcher from "./ThemeSwitcher.svelte";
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
      turnstileSiteKey?: string;
      recovered?: boolean;
      invite: string | null;
      next: string | null;
    };
    form?: Feedback | null;
    children?: Snippet<[SubmitFunction, "signOut" | "submit" | null, Snippet]>;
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

  let pending = $state<"signOut" | "submit" | null>(null);
  const submit: SubmitFunction = ({ action, formData, cancel }) => {
    if (pending) return cancel();
    pending = action.searchParams.has("/signOut") ? "signOut" : "submit";
    return async ({ formElement, result, update }) => {
      try {
        if (!formElement.isConnected) return;
        // A transport failure should leave the form in place, without copying passwords into page state.
        if (result.type === "error" && !result.location) {
          await applyAction({
            type: "failure",
            location: action.pathname,
            status: 503,
            data: {
              action: action.searchParams.keys().next().value?.slice(1),
              error: "Server neodpověděl. Zkontrolujte připojení a zkuste to znovu.",
              email: formData.get("email"),
              name: formData.get("name"),
            },
          });
        } else {
          await update({ navigate: false });
          if (result.type === "failure") {
            await tick();
            formElement.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
          }
        }
      } finally {
        pending = null;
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

<div aria-busy={!!pending}>
  {#if !data.user}
    <SignIn {data} {form} {submit} pending={!!pending} />
  {:else}
    <div class="flex min-h-dvh flex-col">
      <header class="border-b">
        <div class="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 sm:px-6">
          <div class="mr-auto max-[25rem]:hidden"><Brand /></div>
          <div class="mr-auto min-[25rem]:hidden"><Brand compact width={26} /></div>
          <ThemeSwitcher />
          <span class="hidden max-w-60 truncate text-muted-foreground md:block">
            {data.user.email}
          </span>
          <form method="POST" action="?/signOut" use:enhance={submit}>
            {#if data.invite}<input type="hidden" name="invite" value={data.invite} />{/if}
            <Button
              type="submit"
              variant="ghost"
              disabled={!!pending}
              class="max-md:h-11 max-sm:w-11"
            >
              {#if pending === "signOut"}
                <LoaderCircle class="animate-spin motion-reduce:animate-none" /><span
                  class="max-sm:sr-only"
                >
                  Odhlašuji…
                </span>
              {:else}
                <LogOut /><span class="max-sm:sr-only">Odhlásit se</span>
              {/if}
            </Button>
          </form>
        </div>
      </header>

      {@render children?.(submit, pending, feedback)}
    </div>
  {/if}
</div>
