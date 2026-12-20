<script lang="ts">
  import { enhance, type SubmitFunction } from "$app/forms";
  import { onMount } from "svelte";
  import * as Alert from "@cinkbot/ui/alert";
  import { Button } from "@cinkbot/ui/button";
  import * as Field from "@cinkbot/ui/field";
  import { Input } from "@cinkbot/ui/input";
  import * as InputGroup from "@cinkbot/ui/input-group";
  import { ArrowRight, Eye, EyeOff, MailOpen, CircleAlert, LoaderCircle } from "@lucide/svelte";
  import logo from "@cinkbot/ui/brand/logo.svg";
  import inverse from "@cinkbot/ui/brand/logo-inverse.svg";
  import symbol from "@cinkbot/ui/brand/symbol.svg";
  import type { Feedback } from "#lib/feedback.ts";

  let {
    data,
    form,
    submit,
    pending,
  }: {
    data: { register: boolean; invite: string | null; next: string | null };
    form?: Feedback | null;
    submit: SubmitFunction;
    pending: boolean;
  } = $props();
  const id = $props.id();
  let ready = $state(false);
  onMount(() => {
    ready = true;
  });
  let reveal = $state(false);
  const invalid = $derived(form?.field);
  const invite = $derived(data.invite ? "/" + encodeURIComponent(data.invite) : "");
  const signIn = $derived(invite ? "/pozvanka" + invite : "/");
  const next = $derived(data.next ? "next=" + encodeURIComponent(data.next) : "");
  const action = $derived((data.register ? "?/signUp" : "?/signIn") + (next ? "&" + next : ""));
  const alternate = $derived(
    (data.register ? signIn : "/registrace" + invite) + (next ? "?" + next : "")
  );
</script>

<main class="grid min-h-dvh md:grid-cols-2">
  <aside class="relative hidden overflow-hidden bg-plum md:grid md:place-items-center">
    <img src={inverse} alt="Cinkbot" width="144" class="absolute top-12 left-[9%]" />
    <div class="my-28 w-[86%] max-w-[500px]">
      <svg aria-hidden="true" viewBox="0 0 480 365" class="w-full" fill="none">
        <g stroke="#634d6b">
          <circle cx="240" cy="177" r="151" />
          <circle cx="240" cy="177" r="196" stroke-dasharray="3 8" />
        </g>
        <g transform="rotate(-10 230 180)">
          <path d="M111 160 219 71 Q232 61 245 71 L354 160V296H111Z" fill="#856790" />
          <rect x="141" y="46" width="182" height="232" rx="12" fill="white" />
          <image href={symbol} x="159" y="65" width="30" height="28" />
          <path
            d="M260 79H303M161 117H303M161 139H303M161 161H227"
            stroke="#ded7e1"
            stroke-width="8"
            stroke-linecap="round"
          />
          <path d="M111 160 288 249 122 312 Q111 311 111 299Z" fill="#bdaac6" />
          <path d="M354 160 192 245 343 312 Q354 311 354 299Z" fill="#d5c7db" />
          <path
            d="M112 303 220 222 Q232 213 244 222L353 303 Q352 313 342 313 H123 Q113 313 112 303Z"
            fill="#eee7f1"
          />
        </g>
        <g stroke="#f4eaf8" stroke-width="3" stroke-linecap="round">
          <path d="m75 157-20-4m23-12-10-9m319-43 21-7m-26-6 10-15" />
        </g>
        <rect x="259" y="128" width="151" height="46" rx="23" fill="var(--lime)" />
        <path
          d="m277 151 6 6 12-13"
          stroke="var(--plum)"
          stroke-width="3"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        <text x="304" y="157" fill="var(--plum)" font-size="18" font-weight="650">Zaplaceno</text>
      </svg>
      <p
        class="mt-4 text-center text-[clamp(1.6rem,3vw,2.5rem)] font-semibold tracking-tight text-white"
      >
        Vystavit. Poslat. Cink!
      </p>
    </div>
  </aside>

  <div class="flex flex-col gap-6 p-6 sm:p-10">
    <img src={logo} alt="Cinkbot" width="128" class="md:hidden" />
    <div class="flex flex-1 items-center justify-center">
      {#key action + invite}
        <form
          method="POST"
          {action}
          use:enhance={submit}
          class="flex w-full max-w-xs flex-col gap-6"
          aria-describedby={form?.error && !invalid ? `error-${id}` : undefined}
        >
          <Field.Group>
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

            <Field.Field data-invalid={invalid === "password"}>
              <Field.Label for="password-{id}">Heslo</Field.Label>
              <InputGroup.Root class="max-md:h-11">
                <InputGroup.Input
                  class="max-md:h-full"
                  id="password-{id}"
                  name="password"
                  aria-invalid={invalid === "password"}
                  aria-describedby={invalid === "password"
                    ? `error-${id}`
                    : data.register
                      ? `password-hint-${id}`
                      : undefined}
                  type={reveal ? "text" : "password"}
                  autocomplete={data.register ? "new-password" : "current-password"}
                  minlength={data.register ? 10 : undefined}
                  maxlength={128}
                  required
                  readonly={pending}
                />
                <InputGroup.Addon align="inline-end" class="[@media(scripting:none)]:hidden">
                  <InputGroup.Button
                    type="button"
                    size="icon-sm"
                    disabled={!ready}
                    class="text-muted-foreground hover:text-foreground max-md:size-10"
                    aria-controls="password-{id}"
                    aria-label={reveal ? "Skrýt znaky" : "Zobrazit znaky"}
                    onclick={() => (reveal = !reveal)}
                  >
                    {#if reveal}<EyeOff />{:else}<Eye />{/if}
                  </InputGroup.Button>
                </InputGroup.Addon>
              </InputGroup.Root>
              {#if data.register}
                <Field.Description id="password-hint-{id}">10 až 128 znaků</Field.Description>
              {/if}
              {#if invalid === "password"}<Field.Error id="error-{id}">
                  {form?.error}
                </Field.Error>{/if}
            </Field.Field>

            <Field.Field>
              <Button type="submit" class="max-md:h-11" disabled={pending}>
                {#if pending}
                  <LoaderCircle class="animate-spin motion-reduce:animate-none" />
                  {data.register ? "Vytvářím účet…" : "Přihlašuji…"}
                {:else}
                  {data.register ? "Vytvořit účet" : "Přihlásit se"}
                  <ArrowRight />
                {/if}
              </Button>
            </Field.Field>
            <Field.Description class="text-center">
              {data.register ? "Už máte účet?" : "Ještě nemáte účet?"}
              <a
                class="ml-1 font-semibold text-foreground"
                href={alternate}
                onclick={() => (reveal = false)}
              >
                {data.register ? "Přihlásit se" : "Vytvořit účet"}
              </a>
            </Field.Description>
          </Field.Group>
        </form>
      {/key}
    </div>
  </div>
</main>
