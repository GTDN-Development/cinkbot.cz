<script lang="ts">
  import { page } from "$app/state";
  import { Check } from "@lucide/svelte";
  import { profileColors, type ProfileColor } from "@cinkbot/core/profile-colors";
  import * as Field from "@cinkbot/ui/field";
  import * as InputGroup from "@cinkbot/ui/input-group";
  import AvatarField from "../components/AvatarField.svelte";
  import { businessAvatarUrl, viewHref } from "../navigation.ts";
  import { getWorkspace } from "../workspace.ts";
  import type { SupplierEditor } from "./editor.svelte.ts";

  let {
    editor,
    profile,
  }: {
    editor: SupplierEditor;
    profile: { name: string; slug: string; avatarId: string | null; userId: string };
  } = $props();
  const error = $derived(editor.addressProblem);
  const workspace = getWorkspace();
  const colorNames: Record<ProfileColor, string> = {
    default: "Švestková (výchozí)",
    blue: "Modrá",
    teal: "Tyrkysová",
    green: "Zelená",
    amber: "Jantarová",
    rose: "Růžová",
    violet: "Fialová",
  };

  $effect(() => {
    if (!editor.colorChanged) return;
    workspace.previewProfileColor(editor.profileColor);
    return () => workspace.previewProfileColor();
  });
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
      Obrázek a barvu profilu uvidí celý tým. Logo a barvu dokladů nastavíte ve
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
  <input type="hidden" name="originalProfileColor" value={editor.savedProfileColor} />
  <Field.Set class="min-w-0 gap-1" disabled={!!editor.pending}>
    <Field.Legend variant="label" class="mb-1">
      Barva profilu
      <span aria-hidden="true" class="ml-1 font-normal text-muted-foreground noscript:hidden">
        {colorNames[editor.profileColor]}
      </span>
    </Field.Legend>
    <div class="-mx-1.5 grid max-w-[19.25rem] grid-cols-7">
      {#each profileColors as color (color)}
        <label class="relative grid h-11 place-items-center" title={colorNames[color]}>
          <input
            type="radio"
            name="profileColor"
            value={color}
            bind:group={editor.profileColor}
            aria-label={colorNames[color]}
            class="peer absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-wait"
          />
          <span
            data-profile-swatch={color}
            class="dark:bg-primary dark:text-primary-foreground pointer-events-none grid size-8 place-items-center rounded-full bg-(--profile-swatch) text-plum peer-checked:outline-2 peer-checked:outline-offset-2 peer-checked:outline-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-foreground peer-focus-visible:ring-offset-4 peer-focus-visible:ring-offset-background max-[23rem]:size-7 peer-not-checked:[&>svg]:hidden"
          >
            <Check aria-hidden="true" class="size-4" strokeWidth={3} />
          </span>
        </label>
      {/each}
    </div>
  </Field.Set>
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
