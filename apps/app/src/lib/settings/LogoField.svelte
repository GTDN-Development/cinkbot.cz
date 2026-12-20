<script lang="ts">
  import { onDestroy } from "svelte";
  import { ImageUp, LoaderCircle, Trash2, Undo2 } from "@lucide/svelte";
  import { logoMaxBytes, logoMaxPixels } from "@cinkbot/core/supplier";
  import { Button } from "@cinkbot/ui/button";
  import * as Field from "@cinkbot/ui/field";
  import { Input } from "@cinkbot/ui/input";
  import { saveErrors } from "../supplier-form.ts";
  import type { SupplierEditor } from "./editor.svelte.ts";

  let {
    editor,
    preview,
    ready,
    onchange,
  }: {
    editor: SupplierEditor;
    preview: string | null;
    ready: boolean;
    onchange: () => void;
  } = $props();

  const accept = "image/png,image/jpeg,image/webp,image/svg+xml";
  const logoId = $derived(editor.draft.appearance.logoId);
  const disabled = $derived(editor.readingLogo || !!editor.pending);
  let picker = $state<HTMLInputElement | null>(null);
  let pickerKey = $state(0);
  let dragging = $state(false);
  let error = $state("");
  let unavailable = $state(false);
  let destroyed = false;
  onDestroy(() => {
    destroyed = true;
  });

  function change(payload: string | null | undefined) {
    editor.logoDataUrl = payload;
    if (editor.problem === "invalid_logo" || editor.problem === "storage") editor.problem = null;
    error = "";
    unavailable = false;
    onchange();
  }

  async function select(files: FileList | null) {
    if (!files?.length || disabled) return;
    if (files.length !== 1) {
      error = "Vyberte jeden obrázek.";
      return;
    }
    const file = files[0];
    if (file.size > logoMaxBytes) {
      error = "Logo je příliš velké. Vyberte soubor do 2 MB.";
      return;
    }
    if (!file.size || !accept.split(",").includes(file.type)) {
      error = "Vyberte obrázek ve formátu PNG, JPG, WebP nebo SVG.";
      return;
    }

    editor.readingLogo = true;
    error = "";
    try {
      const url = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      // Keep local SVG in an image context. Never insert its contents into the page.
      const image = new Image();
      image.src = url;
      await image.decode();
      if (destroyed || !editor.readingLogo) return;
      if (image.naturalWidth * image.naturalHeight > logoMaxPixels) {
        error = "Obrázek má příliš velké rozměry. Zmenšete ho prosím.";
        return;
      }
      change(url);
    } catch {
      if (!destroyed) error = saveErrors.invalid_logo;
    } finally {
      if (!destroyed) editor.readingLogo = false;
    }
  }
</script>

<Field.Field class="min-w-0 gap-2" data-invalid={!!error}>
  <div class="flex flex-wrap items-center justify-between gap-2">
    <Field.Label for="logo">Logo</Field.Label>
    {#if ready && preview}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        class="max-md:h-11"
        {disabled}
        onclick={() => change(logoId ? null : undefined)}
      >
        <Trash2 />Odebrat logo
      </Button>
    {:else if ready && editor.logoDataUrl === null}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        class="max-md:h-11"
        {disabled}
        onclick={() => change(undefined)}
      >
        <Undo2 />Vrátit logo
      </Button>
    {/if}
  </div>
  <!-- Remount instead of modifying the file input's bound value so selecting the same file works. -->
  {#key pickerKey}
    <Input
      bind:ref={picker}
      type="file"
      name="logo"
      id="logo"
      class={ready ? "hidden" : "max-md:h-11"}
      {accept}
      {disabled}
      aria-describedby="logo-hint"
      onchange={(event) => {
        void select(event.currentTarget.files);
        pickerKey++;
      }}
    />
  {/key}
  {#if ready}
    <Button
      type="button"
      variant="outline"
      class={[
        "h-auto min-h-24 flex-wrap gap-3 border-dashed py-4",
        dragging && "border-primary bg-muted",
      ]}
      {disabled}
      aria-busy={editor.readingLogo}
      aria-label={preview ? "Změnit logo" : "Nahrát logo"}
      aria-invalid={!!error}
      aria-describedby={error ? "logo-error" : "logo-hint"}
      onclick={() => picker?.click()}
      ondragover={(event) => {
        event.preventDefault();
        dragging = true;
      }}
      ondragleave={() => (dragging = false)}
      ondrop={(event) => {
        event.preventDefault();
        dragging = false;
        void select(event.dataTransfer?.files ?? null);
      }}
    >
      {#if preview && !unavailable}
        <img
          src={preview}
          alt="Logo na faktuře"
          class="pointer-events-none h-14 w-42 rounded bg-white object-contain p-1"
          onerror={() => (unavailable = true)}
        />
      {/if}
      <span class="pointer-events-none inline-flex items-center gap-2" aria-live="polite">
        {#if editor.readingLogo}
          <LoaderCircle aria-hidden="true" class="animate-spin motion-reduce:animate-none" />Načítám
          logo…
        {:else}
          <ImageUp />{preview ? "Změnit logo" : "Nahrát logo"}
        {/if}
      </span>
    </Button>
    {#if preview && unavailable}
      <Field.Error class="flex flex-wrap items-center gap-2">
        Logo se nepodařilo načíst.
        <Button
          type="button"
          variant="outline"
          class="text-foreground max-md:h-11"
          size="sm"
          {disabled}
          onclick={() => (unavailable = false)}
        >
          Načíst logo znovu
        </Button>
      </Field.Error>
    {/if}
  {:else if preview}
    <img
      src={preview}
      alt="Logo na faktuře"
      class="h-14 w-42 rounded bg-white object-contain p-1"
    />
    <Field.Label for="removeLogo">
      <input type="checkbox" id="removeLogo" name="removeLogo" value="yes" />
      Odebrat logo
    </Field.Label>
  {/if}
  <Field.Description id="logo-hint" class="text-[13px]">
    PNG, JPG, WebP nebo SVG do 2 MB. Doporučený rozměr je 840 × 280 px.
  </Field.Description>
  {#if error}<Field.Error id="logo-error">{error}</Field.Error>{/if}
</Field.Field>
