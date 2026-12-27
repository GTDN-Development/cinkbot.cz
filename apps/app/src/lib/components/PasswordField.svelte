<script lang="ts">
  import { onMount } from "svelte";
  import { Eye, EyeOff } from "@lucide/svelte";
  import * as Field from "@cinkbot/ui/field";
  import * as InputGroup from "@cinkbot/ui/input-group";
  let {
    label = "Heslo",
    name = "password",
    newPassword = false,
    pending,
    error,
    forgot,
    newTab = false,
  }: {
    label?: string;
    name?: string;
    newPassword?: boolean;
    pending: boolean;
    error?: string;
    forgot?: string;
    newTab?: boolean;
  } = $props();
  const id = $props.id();
  let ready = $state(false);
  onMount(() => {
    ready = true;
  });
  let reveal = $state(false);
</script>

<Field.Field
  data-invalid={!!error}
  class={forgot ? "grid grid-cols-[auto_minmax(0,1fr)] items-baseline" : undefined}
>
  <Field.Label for="password-{id}">{label}</Field.Label>
  <InputGroup.Root class="col-span-full max-md:h-11">
    <InputGroup.Input
      class="max-md:h-full"
      id="password-{id}"
      {name}
      aria-invalid={!!error}
      aria-describedby={!!error ? `error-${id}` : newPassword ? `password-hint-${id}` : undefined}
      type={reveal ? "text" : "password"}
      autocomplete={newPassword ? "new-password" : "current-password"}
      minlength={newPassword ? 10 : undefined}
      maxlength={128}
      required
      readonly={pending}
    />
    <InputGroup.Addon align="inline-end" class="[@media(scripting:none)]:hidden">
      <InputGroup.Button
        type="button"
        size="icon-sm"
        disabled={!ready}
        class="text-muted-foreground hover:text-foreground max-md:size-11"
        aria-controls="password-{id}"
        aria-label={reveal ? "Skrýt znaky" : "Zobrazit znaky"}
        onclick={() => (reveal = !reveal)}
      >
        {#if reveal}<EyeOff />{:else}<Eye />{/if}
      </InputGroup.Button>
    </InputGroup.Addon>
  </InputGroup.Root>
  {#if newPassword}
    <Field.Description class="col-span-full" id="password-hint-{id}">
      10 až 128 znaků
    </Field.Description>
  {/if}
  {#if !!error}<Field.Error class="col-span-full" id="error-{id}">
      {error}
    </Field.Error>{/if}
  {#if forgot}
    <!-- Keep the password next in the tab order after the email field. -->
    <a
      class="relative col-start-2 row-start-1 w-fit! justify-self-end text-right text-sm underline-offset-4 hover:underline max-md:underline max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-3"
      href={forgot}
      target={newTab ? "_blank" : undefined}
      rel={newTab ? "noopener" : undefined}
    >
      Zapomněli jste heslo?
    </a>
  {/if}
</Field.Field>
