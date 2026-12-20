<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { enhance } from "$app/forms";
  import { page } from "$app/state";
  import { Button } from "@cinkbot/ui/button";
  import * as Field from "@cinkbot/ui/field";
  import * as InputGroup from "@cinkbot/ui/input-group";
  import { getWorkspace } from "../workspace.ts";

  let {
    profile,
    failure,
  }: {
    profile: { id: string; slug: string };
    failure?: { address: string; addressError: string };
  } = $props();

  const workspace = getWorkspace();
  let ready = $state(false);
  onMount(() => {
    ready = true;
  });
  let address = $state(untrack(() => failure?.address ?? profile.slug));
  const error = $derived(failure?.address === address ? failure.addressError : undefined);
</script>

<form
  method="POST"
  action="?/changeAddress"
  use:enhance={workspace.submit}
  class="rounded-xl border p-4"
>
  <input type="hidden" name="organizationId" value={profile.id} />
  <Field.Field data-invalid={!!error}>
    <Field.Label for="profile-address">Adresa profilu</Field.Label>
    <div class="grid min-w-0 items-center gap-2 @min-[32rem]/panel:grid-cols-[minmax(0,1fr)_auto]">
      <InputGroup.Root class="max-md:h-11">
        <InputGroup.Input
          id="profile-address"
          name="slug"
          bind:value={address}
          required
          maxlength={64}
          autocomplete="off"
          autocapitalize="none"
          spellcheck={false}
          aria-invalid={!!error}
          aria-describedby={error ? "address-help address-error" : "address-help"}
        />
        <InputGroup.Addon>
          <InputGroup.Text class="gap-0">
            <span class="max-sm:hidden">{page.url.host}</span>/p/
          </InputGroup.Text>
        </InputGroup.Addon>
      </InputGroup.Root>
      <Button
        type="submit"
        variant="outline"
        class="max-md:h-11"
        disabled={ready && (!address.trim() || address.trim() === profile.slug)}
      >
        Změnit adresu
      </Button>
    </div>
    {#if error}<Field.Error id="address-error" role="alert">{error}</Field.Error>{/if}
    <Field.Description id="address-help">
      Použijte malá písmena bez diakritiky, číslice a pomlčky. Změna názvu profilu adresu neovlivní.
      Starší odkazy budou fungovat dál.
    </Field.Description>
  </Field.Field>
</form>
