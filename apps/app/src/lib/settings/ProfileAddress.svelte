<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { enhance, type SubmitFunction } from "$app/forms";
  import { page } from "$app/state";
  import { LoaderCircle } from "@lucide/svelte";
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
  let pending = $state(false);
  let networkError = $state("");
  const error = $derived(
    networkError || (failure?.address === address ? failure.addressError : undefined)
  );

  // The address and billing settings have independent save buttons. A change of
  // address may still need confirmation for unsaved edits in the billing form.
  export function hasChanges() {
    return !pending && address.trim() !== profile.slug;
  }

  export function discard() {
    if (pending) return;
    address = profile.slug;
    networkError = "";
  }

  const submit: SubmitFunction = async (context) => {
    if (pending) return context.cancel();
    pending = true;
    networkError = "";
    const finish = await workspace.submit(context);
    if (!finish) {
      pending = false;
      return;
    }
    return async (response) => {
      try {
        await finish({
          ...response,
          update: async (options) => {
            if (response.result.type === "error" && !response.result.location) {
              networkError =
                "Změnu adresy se nepodařilo ověřit. Zkontrolujte připojení a zkuste to znovu.";
              return;
            }
            await response.update(options);
          },
        });
      } finally {
        pending = false;
      }
      await tick();
      if (error) context.formElement.querySelector<HTMLInputElement>("#profile-address")?.focus();
    };
  };
</script>

<form
  method="POST"
  action="?/changeAddress"
  use:enhance={submit}
  aria-busy={pending}
  class="min-w-0 rounded-xl border p-4"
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
          readonly={pending}
          oninput={() => (networkError = "")}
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
        disabled={ready && (pending || !address.trim() || address.trim() === profile.slug)}
      >
        {#if pending}
          <LoaderCircle aria-hidden="true" class="animate-spin motion-reduce:animate-none" />Měním
          adresu…
        {:else}
          Změnit adresu
        {/if}
      </Button>
    </div>
    {#if error}<Field.Error id="address-error" role="alert">{error}</Field.Error>{/if}
    <Field.Description id="address-help">
      Použijte malá písmena bez diakritiky, číslice a pomlčky. Změna názvu profilu adresu neovlivní.
      Starší odkazy budou fungovat dál.
    </Field.Description>
    {#if ready && hasChanges()}
      <Button
        type="button"
        class="w-fit self-start max-md:h-11"
        variant="ghost"
        size="sm"
        onclick={discard}
      >
        Vrátit původní adresu
      </Button>
    {/if}
  </Field.Field>
</form>
