<script lang="ts">
  import { onDestroy } from "svelte";
  import { enhance, type SubmitFunction } from "$app/forms";
  import { ImageUp, Mail, Trash2, Undo2 } from "@lucide/svelte";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Field from "@cinkbot/ui/field";
  import { Input } from "@cinkbot/ui/input";
  import { Separator } from "@cinkbot/ui/separator";
  import { logoMaxBytes } from "@cinkbot/core/supplier";
  import PasswordField from "#lib/components/PasswordField.svelte";
  import PersonalAvatar from "#lib/components/PersonalAvatar.svelte";
  import type { Feedback } from "#lib/feedback.ts";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
  const user = $derived(data.user);
  const feedback: Feedback | null = $derived(form);
  let name = $derived(user.name);
  let input: HTMLInputElement;
  let preview = $state<string | null>(null);
  let removed = $state(false);
  let issue = $state("");
  let pending = $state(false);
  const accept = "image/png,image/jpeg,image/webp";
  const picture = $derived(removed ? null : (preview ?? user.avatar));
  const dirty = $derived(removed || !!preview || name !== user.name);

  function resetPhoto(remove = false) {
    if (preview) URL.revokeObjectURL(preview);
    input.value = "";
    preview = null;
    removed = remove;
    issue = "";
  }

  function choosePhoto() {
    const file = input.files?.[0];
    if (!file || !file.size || file.size > logoMaxBytes || !accept.split(",").includes(file.type)) {
      resetPhoto();
      issue = "Vyberte soubor JPG, PNG nebo WebP do 2 MB.";
      return;
    }
    if (preview) URL.revokeObjectURL(preview);
    preview = URL.createObjectURL(file);
    removed = false;
    issue = "";
  }

  onDestroy(() => {
    if (preview) URL.revokeObjectURL(preview);
  });

  const submit: SubmitFunction = ({ cancel, formElement }) => {
    if (pending) return cancel();
    pending = true;
    return async ({ result, update }) => {
      try {
        if (!formElement.isConnected) return;
        await update({ navigate: false, reset: false });
        if (result.type === "success" && formElement.isConnected) {
          resetPhoto();
          name = user.name;
        } else if (result.type === "redirect") formElement.reset();
      } finally {
        pending = false;
      }
    };
  };
</script>

<div class="mx-auto grid max-w-2xl min-w-0 gap-6 pb-6">
  <header>
    <h1 class="text-2xl font-semibold tracking-tight">Můj profil</h1>
    <p class="mt-1 text-sm text-muted-foreground">
      Osobní údaje platí pro všechny vaše fakturační profily.
    </p>
  </header>
  <form
    method="POST"
    action="?/saveProfile"
    enctype="multipart/form-data"
    use:enhance={submit}
    class="grid min-w-0 gap-5"
  >
    <input type="hidden" name="userId" value={user.id} />
    <input type="hidden" name="originalName" value={user.name} />
    <input type="hidden" name="originalAvatar" value={user.avatar ?? ""} />
    <div class="flex flex-wrap items-center gap-5">
      <PersonalAvatar name={name || user.name} src={picture} large />
      <div class="min-w-0 flex-1 basis-52 space-y-2">
        <div class="flex flex-wrap items-center gap-2">
          <input
            type="file"
            id="avatar"
            name="avatar"
            {accept}
            class="peer sr-only"
            bind:this={input}
            onchange={choosePhoto}
            disabled={pending}
          />
          <label
            for="avatar"
            class={buttonVariants({
              variant: "outline",
              class:
                "peer-focus-visible:ring-ring cursor-pointer peer-focus-visible:ring-2 max-md:h-11",
            })}
          >
            <ImageUp />{picture ? "Změnit fotku" : "Nahrát fotku"}
          </label>
          {#if removed}<input type="hidden" name="removeAvatar" value="yes" />{/if}
          {#if preview || removed}
            <Button
              type="button"
              variant="ghost"
              class="max-md:h-11"
              disabled={pending}
              onclick={() => resetPhoto()}
            >
              <Undo2 />Vrátit změnu
            </Button>
          {:else if user.avatar}
            <Button
              type="button"
              variant="ghost"
              class="max-md:h-11 noscript:hidden"
              disabled={pending}
              onclick={() => resetPhoto(true)}
            >
              <Trash2 />Odebrat fotku
            </Button>
            <label class="hidden text-sm noscript:block">
              <input type="checkbox" name="removeAvatar" value="yes" /> Odebrat fotku
            </label>
          {/if}
        </div>
        <p class="text-sm text-muted-foreground">
          JPG, PNG nebo WebP do 2 MB. Fotku ořízneme na čtverec.
        </p>
        {#if issue}<p role="alert" class="text-destructive text-sm">{issue}</p>{/if}
      </div>
    </div>
    <Field.Field class="gap-2">
      <Field.Label for="name">Jméno a příjmení</Field.Label>
      <Input
        id="name"
        name="name"
        autocomplete="name"
        bind:value={name}
        required
        maxlength={100}
        readonly={pending}
        class="max-md:h-11"
        aria-invalid={feedback?.field === "name"}
      />
      {#if feedback?.field === "name"}<Field.Error>{feedback.error}</Field.Error>{/if}
    </Field.Field>
    <div class="flex flex-wrap items-center justify-between gap-4">
      <div class="min-w-0 text-sm">
        <p class="font-medium">Přihlašovací e-mail</p>
        <p class="mt-1 flex items-center gap-2 wrap-anywhere text-muted-foreground">
          <Mail class="size-4 shrink-0" />{user.email}
        </p>
      </div>
      <div class="ml-auto flex flex-wrap gap-2">
        {#if dirty}
          <Button
            type="button"
            variant="ghost"
            class="max-md:h-11"
            disabled={pending}
            onclick={() => {
              name = user.name;
              resetPhoto();
            }}
          >
            Zrušit změny
          </Button>
        {/if}
        <Button type="submit" class="max-md:h-11" disabled={pending}>Uložit profil</Button>
      </div>
    </div>
  </form>
  <Separator />
  <form method="POST" action="?/changePassword" use:enhance={submit} class="grid min-w-0 gap-5">
    <input type="hidden" name="userId" value={user.id} />
    <input type="hidden" autocomplete="username" value={user.email} />
    <div>
      <h2 class="text-lg font-semibold tracking-tight">Změna hesla</h2>
      <p class="mt-1 text-sm text-muted-foreground">
        Po změně hesla vás odhlásíme na ostatních zařízeních.
      </p>
    </div>
    {#if data.passwordChanged && !feedback}<p role="status" class="text-sm font-medium">
        Heslo bylo změněno.
      </p>{/if}
    <div class="grid items-start gap-4 sm:grid-cols-2">
      <PasswordField
        name="currentPassword"
        label="Současné heslo"
        {pending}
        error={feedback?.field === "password" ? feedback.error : undefined}
      />
      <PasswordField name="newPassword" label="Nové heslo" newPassword {pending} />
    </div>
    {#if dirty}<p class="text-sm text-muted-foreground">
        Nejprve uložte nebo zrušte změny profilu.
      </p>{/if}
    <Button
      type="submit"
      variant="outline"
      class="justify-self-end max-md:h-11"
      disabled={pending || dirty}
    >
      Změnit heslo
    </Button>
  </form>
</div>
