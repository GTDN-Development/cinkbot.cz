<script lang="ts">
  import { page } from "$app/state";
  import * as Field from "@cinkbot/ui/field";
  import * as InputGroup from "@cinkbot/ui/input-group";
  import AvatarField from "../components/AvatarField.svelte";
  import { businessAvatarUrl, viewHref } from "../navigation.ts";
  import type { SupplierEditor } from "./editor.svelte.ts";

  let {
    editor,
    profile,
  }: {
    editor: SupplierEditor;
    profile: { name: string; slug: string; avatarId: string | null; userId: string };
  } = $props();
  const error = $derived(editor.addressProblem);
</script>

<section
  id="fakturacni-profil"
  aria-labelledby="business-name"
  class="grid min-w-0 scroll-mt-[var(--settings-offset,6rem)] gap-4 sm:gap-5"
>
  <input type="hidden" name="userId" value={profile.userId} />
  <input type="hidden" name="originalAvatar" value={profile.avatarId ?? ""} />
  <div>
    <h2
      id="business-name"
      class="text-lg font-semibold tracking-tight wrap-anywhere @max-[48rem]/section:sr-only"
    >
      Fakturační profil
    </h2>
    <p class="mt-1 text-sm text-muted-foreground">
      Obrázek uvidí celý tým. Logo na dokladech upravíte ve
      <a
        class="underline underline-offset-4 max-md:-my-2 max-md:inline-block max-md:py-2"
        href={viewHref(profile.slug, "appearance")}
      >
        Vzhledu faktur
      </a>.
    </p>
  </div>
  <AvatarField
    bind:this={editor.avatar}
    business
    name={profile.name}
    src={businessAvatarUrl(profile.avatarId)}
    pending={!!editor.pending}
  />
  <Field.Field data-invalid={!!error} class="min-w-0 gap-2">
    <Field.Label for="profile-address">Adresa profilu</Field.Label>
    <InputGroup.Root class="max-md:h-11">
      <InputGroup.Input
        id="profile-address"
        name="slug"
        bind:value={editor.address}
        readonly={!!editor.pending}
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
    {#if error}<Field.Error id="address-error" role="alert">{error}</Field.Error>{/if}
    <Field.Description id="address-help">
      Použijte malá písmena bez diakritiky, číslice a pomlčky. Starší odkazy budou fungovat dál.
    </Field.Description>
  </Field.Field>
</section>
