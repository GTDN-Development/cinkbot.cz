<script lang="ts">
  import { tick } from "svelte";
  import { enhance, type SubmitFunction } from "$app/forms";
  import {
    ArrowLeft,
    ArrowRight,
    CircleAlert,
    CircleCheck,
    LoaderCircle,
    MailCheck,
    KeyRound,
  } from "@lucide/svelte";
  import * as Alert from "@cinkbot/ui/alert";
  import { Button } from "@cinkbot/ui/button";
  import * as Field from "@cinkbot/ui/field";
  import { Input } from "@cinkbot/ui/input";
  import { InputOTP } from "@cinkbot/ui/input-otp";
  import AuthShell from "./AuthShell.svelte";
  import PasswordField from "./PasswordField.svelte";

  let {
    mode,
    data,
    form,
  }: {
    mode: "verify" | "forgot" | "reset";
    data: { email: string | null; query: string; login: string; forgot: string };
    form?: { email?: string; field?: string; error?: string; success?: string } | null;
  } = $props();

  const id = $props.id();
  const expired = $derived(mode !== "forgot" && !data.email);
  const title = $derived(
    expired
      ? "Platnost formuláře vypršela"
      : mode === "forgot"
        ? "Zapomenuté heslo"
        : mode === "reset"
          ? "Nové heslo"
          : "Ověřte svůj e-mail"
  );
  const button = $derived(
    mode === "forgot" ? "Poslat kód" : mode === "verify" ? "Ověřit e-mail" : "Uložit nové heslo"
  );
  let pending = $state<"submit" | "resend" | null>(null);
  let offline = $state(false);
  let code = $state("");
  const submit: SubmitFunction = ({ action, cancel }) => {
    if (pending) return cancel();
    pending = action.searchParams.has("/resend") ? "resend" : "submit";
    offline = false;
    return async ({ formElement, result, update }) => {
      try {
        if (!formElement.isConnected) return;
        if (result.type === "error" && !result.location) {
          offline = true;
          return;
        }
        if (result.type === "success" && pending === "resend") code = "";
        await update({ navigate: false });
        await tick();
        if (result.type === "failure")
          formElement.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
        if (result.type === "success") document.getElementById("otp-" + id)?.focus();
      } finally {
        pending = null;
      }
    };
  };
</script>

<svelte:head>
  <title>{title} · Cinkbot</title>
</svelte:head>

<AuthShell>
  <div class="grid w-full max-w-xs min-w-0 gap-6" aria-busy={!!pending}>
    <div class="grid justify-items-center gap-2 text-center">
      <div class="mb-1 grid size-11 place-items-center rounded-xl bg-muted">
        {#if mode === "verify"}<MailCheck class="size-5" />{:else}<KeyRound class="size-5" />{/if}
      </div>
      <h1 class="text-2xl font-bold tracking-tight text-balance">{title}</h1>
      <p class="min-w-0 text-sm text-balance wrap-anywhere text-muted-foreground">
        {#if expired}
          {mode === "verify"
            ? "Přihlaste se znovu a pošleme vám nový kód."
            : "Požádejte o nový kód pro změnu hesla."}
        {:else if mode === "forgot"}
          Zadejte e-mail, kterým se přihlašujete. Pošleme vám kód pro změnu hesla.
        {:else if mode === "reset"}
          Pokud máte účet na adrese <strong class="text-foreground">{data.email}</strong>, najdete v
          e-mailu kód pro změnu hesla.
        {:else}
          Zadejte kód z e-mailu pro <strong class="text-foreground">{data.email}</strong>.
        {/if}
      </p>
    </div>

    {#if offline || (form?.error && !form.field)}
      <Alert.Root variant="destructive">
        <CircleAlert />
        <Alert.Description>
          {offline ? "Server neodpověděl. Zkontrolujte připojení a zkuste to znovu." : form?.error}
        </Alert.Description>
      </Alert.Root>
    {:else if form?.success}
      <Alert.Root role="status">
        <CircleCheck /><Alert.Description>{form.success}</Alert.Description>
      </Alert.Root>
    {/if}

    {#if !expired}
      <form
        method="POST"
        action={(mode === "forgot" ? "?/request" : "?/confirm") + data.query}
        use:enhance={submit}
      >
        <Field.Group class="max-md:gap-5">
          {#if mode === "forgot"}
            <Field.Field data-invalid={form?.field === "email"}>
              <Field.Label for="email-{id}">E-mail</Field.Label>
              <Input
                type="email"
                name="email"
                id="email-{id}"
                autocomplete="username"
                required
                maxlength={254}
                readonly={!!pending}
                value={form?.email}
                class="max-md:h-11"
                aria-invalid={form?.field === "email"}
                aria-describedby={form?.field === "email" ? "error-" + id : undefined}
              />
              {#if form?.field === "email"}<Field.Error id="error-{id}">
                  {form.error}
                </Field.Error>{/if}
            </Field.Field>
          {:else}
            <Field.Field data-invalid={form?.field === "otp"}>
              <Field.Label for="otp-{id}">Ověřovací kód</Field.Label>
              <InputOTP
                id="otp-{id}"
                name="otp"
                readonly={!!pending}
                bind:value={code}
                invalid={form?.field === "otp"}
                describedBy={form?.field === "otp" ? "error-" + id : "hint-" + id}
              />
              {#if form?.field === "otp"}<Field.Error id="error-{id}">
                  {form.error}
                </Field.Error>{/if}
              <Field.Description id="hint-{id}">Šestimístný kód platí 10 minut.</Field.Description>
            </Field.Field>
            {#if mode === "reset"}
              <input type="hidden" name="email" autocomplete="username" value={data.email} />
              <PasswordField
                label="Nové heslo"
                newPassword
                pending={!!pending}
                error={form?.field === "password" ? form.error : undefined}
              />
            {/if}
          {/if}
          <Button type="submit" class="w-full max-md:h-11" disabled={!!pending}>
            {button}
            {#if pending === "submit"}<LoaderCircle
                class="animate-spin motion-reduce:animate-none"
              />{:else}<ArrowRight />{/if}
          </Button>
        </Field.Group>
      </form>
      {#if mode !== "forgot"}
        <form
          method="POST"
          action={"?/resend" + data.query}
          use:enhance={submit}
          class="-mt-3 text-center"
        >
          <Button type="submit" variant="link" disabled={!!pending} class="max-md:h-11">
            {#if pending === "resend"}<LoaderCircle
                class="animate-spin motion-reduce:animate-none"
              />{/if}
            Poslat nový kód
          </Button>
        </form>
      {/if}
    {/if}
    <div class="grid justify-items-center gap-3 text-center text-sm text-muted-foreground">
      {#if mode === "verify" && !expired}
        <p>
          <span class="max-md:block">Už máte účet?</span>
          <a
            class="font-semibold text-foreground underline-offset-4 hover:underline max-md:inline-flex max-md:min-h-11 max-md:items-center max-md:px-1"
            href={data.login}
          >
            Přihlaste se
          </a>
          nebo
          <a
            class="font-semibold text-foreground underline-offset-4 hover:underline max-md:inline-flex max-md:min-h-11 max-md:items-center max-md:pl-1"
            href={data.forgot}
          >
            obnovte heslo
          </a>.
        </p>
      {:else}
        <a
          class="inline-flex items-center gap-2 font-medium hover:text-foreground max-md:min-h-11"
          href={mode === "reset" ? data.forgot : data.login}
        >
          <ArrowLeft class="size-4" />
          {mode === "reset" ? "Zadat e-mail znovu" : "Zpět na přihlášení"}
        </a>
      {/if}
    </div>
  </div>
</AuthShell>
