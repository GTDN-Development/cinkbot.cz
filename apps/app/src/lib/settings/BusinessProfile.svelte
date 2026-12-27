<script lang="ts">
  import { page } from "$app/state";
  import { fruitPalette, paletteKeys, profileColorFor } from "@cinkbot/core/profile-colors";
  import * as Field from "@cinkbot/ui/field";
  import * as InputGroup from "@cinkbot/ui/input-group";
  import { colorLabels, legacySlate } from "../colors.ts";
  import ColorPicker from "../components/ColorPicker.svelte";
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
  const presets = paletteKeys.map((key) => ({
    key,
    value: profileColorFor(key),
    label: fruitPalette[key].name + (key === "plum" ? " (výchozí)" : ""),
  }));
  const slate = {
    value: "slate",
    label: colorLabels.slate,
    hex: legacySlate.day,
    nightHex: legacySlate.night,
  } as const;
  const choices = $derived(editor.savedProfileColor === "slate" ? [...presets, slate] : presets);
  const selected = $derived(choices.find((choice) => choice.value === editor.profileColor));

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
      <span
        aria-hidden="true"
        class="ml-1 inline-flex min-w-[13.25em] items-center justify-between gap-2 font-normal text-muted-foreground noscript:hidden"
      >
        {selected?.label}
        <span class="flex h-4 items-end gap-1" title="Barvy grafů">
          {#each [[10, 7], [14, 11], [12, 9], [16, 13]] as pair}
            <span class="flex items-end gap-px">
              <span class="bg-chart-1 w-1 rounded-[1px]" style:height={pair[0] + "px"}></span>
              <span class="bg-chart-2 w-1 rounded-[1px]" style:height={pair[1] + "px"}></span>
            </span>
          {/each}
        </span>
      </span>
    </Field.Legend>
    <ColorPicker
      name="profileColor"
      label="Barva profilu"
      value={editor.profileColor}
      options={choices}
      disabled={!!editor.pending}
      onchange={(value) => {
        const choice = choices.find((item) => item.value === value);
        if (choice) editor.profileColor = choice.value;
      }}
    />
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
