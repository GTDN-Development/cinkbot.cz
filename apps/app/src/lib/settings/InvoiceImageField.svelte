<script lang="ts">
  import { onDestroy } from "svelte";
  import { ImageUp, LoaderCircle, Trash2, Undo2 } from "@lucide/svelte";
  import { logoMaxBytes, logoMaxPixels } from "@cinkbot/core/supplier";
  import { Button } from "@cinkbot/ui/button";
  import * as Field from "@cinkbot/ui/field";
  import { Input } from "@cinkbot/ui/input";
  import { saveErrors } from "../supplier-form.ts";
  import type { ImageKind, SupplierEditor } from "./editor.svelte.ts";

  let {
    kind,
    editor,
    preview,
    ready,
    onchange,
  }: {
    kind: ImageKind;
    editor: SupplierEditor;
    preview: string | null;
    ready: boolean;
    onchange: () => void;
  } = $props();

  const accept = "image/png,image/jpeg,image/webp,image/svg+xml";
  const title = $derived(kind === "logo" ? "Logo" : "Razítko a podpis");
  const name = $derived(kind === "logo" ? "logo" : "razítko a podpis");
  const remove = $derived(kind === "logo" ? "removeLogo" : "removeStamp");
  const saved = $derived(editor.draft.appearance[`${kind}Id`]);
  const reading = $derived(editor.readingImage === kind);
  const disabled = $derived(!!editor.readingImage || !!editor.pending);
  const action = $derived((preview ? "Změnit " : "Nahrát ") + name);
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
    editor.images[kind] = payload;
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
      error = "Obrázek je příliš velký. Vyberte soubor do 2 MB.";
      return;
    }
    if (!file.size || !accept.split(",").includes(file.type)) {
      error = "Vyberte obrázek ve formátu PNG, JPG, WebP nebo SVG.";
      return;
    }

    editor.readingImage = kind;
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
      if (destroyed || !reading) return;
      if (image.naturalWidth * image.naturalHeight > logoMaxPixels) {
        error = "Obrázek má příliš velké rozměry. Zmenšete ho prosím.";
        return;
      }
      change(url);
    } catch {
      if (!destroyed) error = saveErrors.invalid_logo;
    } finally {
      if (!destroyed) editor.readingImage = null;
    }
  }
</script>

<Field.Field class="min-w-0 gap-2" data-invalid={!!error}>
  <div class="flex min-h-8 flex-wrap items-center justify-between gap-2 max-md:min-h-11">
    <Field.Label for={kind}>{title}</Field.Label>
    {#if ready && preview}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        class="max-md:h-11"
        {disabled}
        onclick={() => change(saved ? null : undefined)}
      >
        <Trash2 />Odebrat <span class="sr-only">{name}</span>
      </Button>
    {:else if ready && editor.images[kind] === null}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        class="max-md:h-11"
        {disabled}
        onclick={() => change(undefined)}
      >
        <Undo2 />Vrátit <span class="sr-only">{name}</span>
      </Button>
    {/if}
  </div>
  <!-- Remount instead of modifying the file input's bound value so selecting the same file works. -->
  {#key pickerKey}
    <Input
      bind:ref={picker}
      type="file"
      name={kind}
      id={kind}
      class={ready ? "hidden" : "max-md:h-11"}
      {accept}
      {disabled}
      aria-describedby="{kind}-hint"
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
        "h-auto min-h-28 flex-col gap-2 border-dashed py-3",
        dragging && "border-primary bg-muted",
      ]}
      {disabled}
      aria-busy={reading}
      aria-label={action}
      aria-invalid={!!error}
      aria-describedby={error ? `${kind}-error` : `${kind}-hint`}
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
          alt="{title} na faktuře"
          class="pointer-events-none h-14 w-42 rounded bg-white object-contain p-1"
          onerror={() => (unavailable = true)}
        />
      {/if}
      <span class="pointer-events-none inline-flex items-center gap-2" aria-live="polite">
        {#if reading}
          <LoaderCircle aria-hidden="true" class="animate-spin motion-reduce:animate-none" />Načítám
          {name}…
        {:else}
          <ImageUp />{action}
        {/if}
      </span>
    </Button>
    {#if preview && unavailable}
      <Field.Error class="flex flex-wrap items-center gap-2">
        Obrázek se nepodařilo načíst.
        <Button
          type="button"
          variant="outline"
          class="text-foreground max-md:h-11"
          size="sm"
          {disabled}
          onclick={() => (unavailable = false)}
        >
          Načíst znovu
        </Button>
      </Field.Error>
    {/if}
  {:else if preview}
    <img
      src={preview}
      alt="{title} na faktuře"
      class="h-14 w-42 rounded bg-white object-contain p-1"
    />
    <Field.Label for={remove}>
      <input type="checkbox" id={remove} name={remove} value="yes" />
      Odebrat {name}
    </Field.Label>
  {/if}
  <Field.Description id="{kind}-hint" class="text-[13px]">
    {#if kind === "stamp"}
      Jeden obrázek podpisu, razítka nebo obojího. Ořízněte prázdné okraje.
    {:else}
      Logo se zobrazí v záhlaví faktury.
    {/if}
    Doporučený rozměr je 840 × 280 px. PNG, JPG, WebP nebo SVG do 2 MB.
  </Field.Description>
  {#if error}<Field.Error id="{kind}-error">{error}</Field.Error>{/if}
</Field.Field>
