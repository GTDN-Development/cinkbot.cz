<script lang="ts">
  import { enhance, type SubmitFunction } from "$app/forms";
  import * as Alert from "@cinkbot/ui/alert";
  import { Button } from "@cinkbot/ui/button";
  import * as Field from "@cinkbot/ui/field";
  import { Input } from "@cinkbot/ui/input";
  import { ArrowRight, CircleCheck, MailOpen, CircleAlert, LoaderCircle } from "@lucide/svelte";
  import AuthShell from "./AuthShell.svelte";
  import PasswordField from "./PasswordField.svelte";
  import RegistrationCheck from "./RegistrationCheck.svelte";
  import type { Feedback } from "#lib/feedback.ts";

  let {
    data,
    form,
    submit,
    pending,
  }: {
    data: {
      recovered?: boolean;
      register: boolean;
      turnstileSiteKey?: string;
      invite: string | null;
      next: string | null;
    };
    form?: Feedback | null;
    submit: SubmitFunction;
    pending: boolean;
  } = $props();
  const id = $props.id();
  let token = $state("");
  let checking = $state(false);
  const siteKey = $derived(data.register ? data.turnstileSiteKey : undefined);
  const invalid = $derived(form?.field);
  const invite = $derived(data.invite ? "/" + encodeURIComponent(data.invite) : "");
  const signIn = $derived(invite ? "/pozvanka" + invite : "/");
  const next = $derived(data.next ? "next=" + encodeURIComponent(data.next) : "");
  const action = $derived((data.register ? "?/signUp" : "?/signIn") + (next ? "&" + next : ""));
  const alternate = $derived(
    (data.register ? signIn : "/registrace" + invite) + (next ? "?" + next : "")
  );
</script>

<AuthShell>
  {#key action + invite}
    <form
      method="POST"
      {action}
      use:enhance={submit}
      class="flex w-full max-w-xs flex-col gap-6"
      aria-describedby={form?.error && !invalid ? `error-${id}` : undefined}
    >
      <Field.Group class="max-md:gap-5">
        <div class="flex flex-col items-center gap-1 text-center">
          <h1 class="text-2xl font-bold tracking-tight">
            {data.register ? "Vytvořte si účet" : "Přihlášení"}
          </h1>
          {#if !data.invite}
            <p class="text-sm text-balance text-muted-foreground">
              {data.register
                ? "Fakturujte za sebe i za firmu s jedním přihlášením."
                : "Přihlaste se pomocí e-mailu a hesla."}
            </p>
          {/if}
        </div>

        {#if data.next}
          <input type="hidden" name="next" value={data.next} />
        {/if}
        {#if data.invite}
          <input type="hidden" name="invite" value={data.invite} />
          <Alert.Root role="note">
            <MailOpen />
            <Alert.Description>
              Pro přijetí pozvánky použijte e-mail, na který jste ji dostali.
            </Alert.Description>
          </Alert.Root>
        {/if}

        {#if data.recovered && !form?.error}
          <Alert.Root role="status">
            <CircleCheck />
            <Alert.Description>Heslo bylo změněno. Přihlaste se novým heslem.</Alert.Description>
          </Alert.Root>
        {/if}

        {#if form?.error && !invalid}
          <Alert.Root variant="destructive" id="error-{id}">
            <CircleAlert />
            <Alert.Description>{form.error}</Alert.Description>
          </Alert.Root>
        {/if}

        {#if data.register}
          <Field.Field data-invalid={invalid === "name"}>
            <Field.Label for="name-{id}">Jméno a příjmení</Field.Label>
            <Input
              id="name-{id}"
              name="name"
              aria-invalid={invalid === "name"}
              aria-describedby={invalid === "name" ? `error-${id}` : undefined}
              type="text"
              class="max-md:h-11"
              autocomplete="name"
              maxlength={100}
              required
              readonly={pending}
              value={form?.name}
            />
            {#if invalid === "name"}<Field.Error id="error-{id}">
                {form?.error}
              </Field.Error>{/if}
          </Field.Field>
        {/if}

        <Field.Field data-invalid={invalid === "email"}>
          <Field.Label for="email-{id}">E-mail</Field.Label>
          <Input
            id="email-{id}"
            name="email"
            aria-invalid={invalid === "email"}
            aria-describedby={invalid === "email" ? `error-${id}` : undefined}
            type="email"
            class="max-md:h-11"
            autocomplete="username"
            maxlength={254}
            required
            readonly={pending}
            value={form?.email}
          />
          {#if invalid === "email"}<Field.Error id="error-{id}">{form?.error}</Field.Error>{/if}
        </Field.Field>

        <PasswordField
          newPassword={data.register}
          {pending}
          error={invalid === "password" ? form?.error : undefined}
          forgot={data.register
            ? undefined
            : "/zapomenute-heslo" +
              (invite ? "?invite=" + encodeURIComponent(data.invite!) : next ? "?" + next : "")}
        />

        <Field.Field class="gap-0">
          {#if siteKey}
            {#key form}
              <RegistrationCheck {siteKey} bind:token bind:slow={checking} />
            {/key}
          {/if}
          <Button type="submit" class="max-md:h-11" disabled={pending || (!!siteKey && !token)}>
            {#if pending}
              <LoaderCircle class="animate-spin motion-reduce:animate-none" />
              {data.register ? "Vytvářím účet…" : "Přihlašuji…"}
            {:else if siteKey && checking}
              <LoaderCircle class="animate-spin motion-reduce:animate-none" />
              <span role="status">Probíhá ověření…</span>
            {:else}
              {data.register ? "Vytvořit účet" : "Přihlásit se"}
              <ArrowRight />
            {/if}
          </Button>
        </Field.Field>
        <Field.Description class="text-center">
          {data.register ? "Už máte účet?" : "Ještě nemáte účet?"}
          <a
            class="relative ml-1 font-semibold text-foreground max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-3"
            href={alternate}
          >
            {data.register ? "Přihlásit se" : "Vytvořit účet"}
          </a>
        </Field.Description>
      </Field.Group>
    </form>
  {/key}
</AuthShell>
