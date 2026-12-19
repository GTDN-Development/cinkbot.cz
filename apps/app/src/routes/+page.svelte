<script lang="ts">
  import { enhance, type SubmitFunction } from "$app/forms";
  import { ArrowRight, CircleAlert, CircleCheck, LogOut, MailOpen } from "@lucide/svelte";
  import * as Alert from "@cinkbot/ui/alert";
  import { Badge } from "@cinkbot/ui/badge";
  import { Button } from "@cinkbot/ui/button";
  import * as Card from "@cinkbot/ui/card";
  import * as Field from "@cinkbot/ui/field";
  import { Input } from "@cinkbot/ui/input";
  import logo from "@cinkbot/ui/brand/logo.svg";
  import symbol from "@cinkbot/ui/brand/symbol.svg";
  import SignIn from "../lib/components/SignIn.svelte";
  import AppShell from "../lib/components/AppShell.svelte";
  import DirectoryPage from "../lib/directory/DirectoryPage.svelte";
  import WorkspacePage from "../lib/components/WorkspacePage.svelte";
  import { connectWebMcp } from "../lib/webmcp.ts";
  import SettingsPage from "../lib/settings/SettingsPage.svelte";
  import { labels } from "../lib/navigation.ts";
  import { directoryAccess, roles } from "../lib/roles.ts";
  import type { PageProps } from "./$types";
  import "../app.css";

  let { data, form }: PageProps = $props();
  const creating = $derived(!data.profile || data.adding);
  const title = $derived(
    !data.user
      ? data.register
        ? "Registrace"
        : "Přihlášení"
      : data.invite
        ? "Pozvánka"
        : creating
          ? "Nový fakturační profil"
          : labels[data.view] + " · " + data.profile?.name
  );

  let settingsPage = $state<SettingsPage>();
  let directory = $state<DirectoryPage>();
  const currentUser = $derived(data.user?.id);
  const currentProfile = $derived(!creating && !data.invite ? data.profile?.id : null);
  $effect(() => {
    if (currentUser && currentProfile) {
      return connectWebMcp(currentUser, currentProfile, () => void directory?.refresh());
    }
  });
  let pending = $state(false);
  const submit: SubmitFunction = async ({ cancel }) => {
    if (pending) return cancel();
    pending = true;
    if (settingsPage && !(await settingsPage.canLeave())) {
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
</script>

<svelte:head>
  <title>{title} · Cinkbot</title>
  <link rel="icon" href={symbol} type="image/svg+xml" />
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
    <SignIn {data} {form} {submit} />
  {:else if data.profile && !creating && !data.invite}
    <AppShell {data} {submit} view={data.view}>
      {#key data.profile.id + ":" + data.view}
        {#if ["supplier", "bank", "team", "account", "integrations"].includes(data.view)}
          <SettingsPage {data} {form} {submit} bind:this={settingsPage} />
        {:else}
          {#if form?.error && !form.field}
            <div class="mb-5">{@render feedback()}</div>
          {/if}
          {#if data.view === "customers" || data.view === "catalog"}
            <DirectoryPage view={data.view} profile={data.profile} bind:this={directory} />
          {:else}
            <WorkspacePage {data} />
          {/if}
        {/if}
      {/key}
    </AppShell>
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

      {#if data.invite}
        <main class="mx-auto my-auto w-full max-w-md px-5 py-12">
          <Card.Root>
            <Card.Header>
              <MailOpen class="mb-2 size-6" />
              <Card.Title><h1 class="text-xl font-semibold">Pozvánka k fakturaci</h1></Card.Title>
              <Card.Description>Váš účet · {data.user.email}</Card.Description>
            </Card.Header>
            <Card.Content class="grid gap-5">
              {@render feedback()}
              {#if data.preview}
                <div class="flex items-center justify-between gap-3 rounded-lg bg-muted p-4">
                  <strong class="font-medium">{data.preview.name}</strong>
                  <Badge variant="outline">{roles[data.preview.role]}</Badge>
                </div>
                <p class="text-sm text-muted-foreground">
                  {directoryAccess[data.preview.role]} Pozvánka platí jen pro tento profil.
                </p>
                <form
                  method="POST"
                  action={"?/acceptInvitation&invite=" + encodeURIComponent(data.invite)}
                  use:enhance={submit}
                >
                  <input type="hidden" name="invite" value={data.invite} />
                  <Button type="submit" class="w-full" disabled={pending}>Přijmout pozvánku</Button>
                </form>
              {:else if !form?.error}
                <p>Pozvánka už neplatí nebo je určená pro jiný e-mail.</p>
              {/if}
              <form method="POST" action="?/signOut" use:enhance={submit} class="grid gap-1">
                <input type="hidden" name="invite" value={data.invite} />
                <Button type="submit" variant="outline">Použít jiný účet</Button>
                <Button href="/" variant="link">Pokračovat bez pozvánky</Button>
              </form>
            </Card.Content>
          </Card.Root>
        </main>
      {:else if creating}
        {@const back = data.profile && "?business=" + encodeURIComponent(data.profile.id)}
        {@const nameError = form?.field === "name" ? form.error : null}
        <main class="mx-auto my-auto w-full max-w-sm px-6 py-12">
          <form
            method="POST"
            action={"?/createBusiness" + (back ? "&new=1&" + back.slice(1) : "")}
            use:enhance={submit}
          >
            <Field.Group>
              <div class="flex flex-col gap-1 text-center">
                <h1 class="text-2xl font-bold tracking-tight">
                  {back ? "Přidat fakturační profil" : "Za koho budete fakturovat?"}
                </h1>
                <p class="text-sm text-balance text-muted-foreground">
                  {back
                    ? "Nový profil bude mít vlastní doklady i přístupy."
                    : "Jako OSVČ stačí vaše jméno. Pokud fakturujete za firmu, zadejte její název."}
                </p>
              </div>
              {@render feedback()}
              <Field.Field data-invalid={!!nameError}>
                <Field.Label for="profile-name">Jméno nebo název firmy</Field.Label>
                <Input
                  id="profile-name"
                  name="name"
                  class="max-md:h-11"
                  required
                  maxlength={100}
                  autocomplete="organization"
                  value={form?.action === "createBusiness"
                    ? form.name
                    : back
                      ? undefined
                      : data.user.name}
                  aria-invalid={!!nameError}
                  aria-describedby={nameError ? "profile-error" : "profile-hint"}
                />
                {#if nameError}
                  <Field.Error id="profile-error">{nameError}</Field.Error>
                {/if}
                <Field.Description id="profile-hint">
                  Přístup budete mít jen vy. Další lidi můžete pozvat později.
                </Field.Description>
              </Field.Field>
              <Field.Field>
                <Button type="submit" disabled={pending} class="max-md:h-11">
                  {back ? "Vytvořit profil" : "Pokračovat"}<ArrowRight />
                </Button>
                {#if back}
                  <Button href={back} variant="ghost">Zpět</Button>
                {:else}
                  <Field.Description class="text-center">
                    Máte pozvánku? Otevřete odkaz, který vám přišel.
                  </Field.Description>
                {/if}
              </Field.Field>
            </Field.Group>
          </form>
        </main>
      {/if}
    </div>
  {/if}
</div>
