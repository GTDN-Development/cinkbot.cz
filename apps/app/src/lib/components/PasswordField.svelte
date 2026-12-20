<script lang="ts">
  import { onMount } from "svelte";
  import { Eye, EyeOff } from "@lucide/svelte";
  import * as Field from "@cinkbot/ui/field";
  import * as InputGroup from "@cinkbot/ui/input-group";
  let {
    label = "Heslo",
    newPassword = false,
    pending,
    error,
    forgot,
    newTab = false,
  }: {
    label?: string;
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

<Field.Field data-invalid={!!error} class="relative">
  <Field.Label for="password-{id}">{label}</Field.Label>
  <InputGroup.Root class="max-md:h-11">
    <InputGroup.Input
      class="max-md:h-full"
      id="password-{id}"
      name="password"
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
        class="text-muted-foreground hover:text-foreground max-md:size-10"
        aria-controls="password-{id}"
        aria-label={reveal ? "Skrýt znaky" : "Zobrazit znaky"}
        onclick={() => (reveal = !reveal)}
      >
        {#if reveal}<EyeOff />{:else}<Eye />{/if}
      </InputGroup.Button>
    </InputGroup.Addon>
  </InputGroup.Root>
  {#if newPassword}
    <Field.Description id="password-hint-{id}">10 až 128 znaků</Field.Description>
  {/if}
  {#if !!error}<Field.Error id="error-{id}">
      {error}
    </Field.Error>{/if}
  {#if forgot}
    <a
      class="absolute top-0 right-0 text-sm underline-offset-4 hover:underline"
      href={forgot}
      target={newTab ? "_blank" : undefined}
      rel={newTab ? "noopener" : undefined}
    >
      Zapomněli jste heslo?
    </a>
  {/if}
</Field.Field>
