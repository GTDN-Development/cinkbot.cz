<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { ImageUp, LoaderCircle, Trash2, Undo2 } from "@lucide/svelte";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import { avatarAccept, avatarMaxMB, prepareAvatar } from "../avatar-upload.ts";
  import ProfileAvatar from "./ProfileAvatar.svelte";

  let {
    name,
    src,
    pending,
    business = false,
  }: {
    name: string;
    src: string | null;
    pending: boolean;
    business?: boolean;
  } = $props();
  const id = $derived(business ? "business-avatar" : "avatar");
  const noun = $derived(business ? "obrázek" : "fotku");
  let input: HTMLInputElement;
  let preview = $state<string | null>(null);
  let prepared: File | undefined;
  let removed = $state(false);
  let preparing = $state(false);
  let issue = $state("");
  let selection = 0;
  const picture = $derived(removed ? null : (preview ?? src));

  export function hasChanges() {
    return preparing || removed || !!preview;
  }

  export function busy() {
    return preparing;
  }

  export function apply(form: FormData) {
    if (prepared) form.set("avatar", prepared);
  }

  export function change() {
    return removed ? null : prepared;
  }

  export function reset(remove = false) {
    selection++;
    if (preview) URL.revokeObjectURL(preview);
    input.value = "";
    preview = null;
    prepared = undefined;
    preparing = false;
    removed = remove;
    issue = "";
  }

  async function choose() {
    const file = input.files?.[0];
    if (!file) return;
    // Keep the original out of the multipart body, even if the form is submitted by Enter.
    reset();
    const current = selection;
    preparing = true;
    try {
      const photo = await prepareAvatar(file);
      if (current !== selection) return;
      prepared = photo;
      preview = URL.createObjectURL(photo);
    } catch (error) {
      if (current === selection)
        issue = error instanceof Error ? error.message : "Obrázek se nepodařilo načíst.";
    } finally {
      if (current === selection) preparing = false;
    }
  }

  // A file chosen before hydration must also enable the profile's save actions.
  onMount(() => {
    if (input.files?.length) void choose();
  });

  onDestroy(() => {
    selection++;
    if (preview) URL.revokeObjectURL(preview);
  });
</script>

<div class="flex flex-wrap items-center gap-3 sm:gap-5" aria-busy={preparing}>
  <ProfileAvatar {business} {name} src={picture} large />
  <div class="min-w-0 flex-1 basis-44 space-y-2">
    <div class="flex flex-wrap items-center gap-2">
      <input
        type="file"
        {id}
        name="avatar"
        accept={avatarAccept}
        class="peer sr-only"
        bind:this={input}
        onchange={choose}
        disabled={pending || preparing}
        aria-describedby={id + "-help"}
      />
      <label
        for={id}
        class={buttonVariants({
          variant: "outline",
          class:
            "peer-focus-visible:ring-ring cursor-pointer peer-focus-visible:ring-2 peer-disabled:opacity-60 max-md:h-11",
        })}
      >
        {#if preparing}
          <LoaderCircle class="animate-spin motion-reduce:animate-none" /> Zmenšuji…
        {:else}
          <ImageUp />{picture ? "Změnit" : "Nahrát"} {noun}
        {/if}
      </label>
      {#if removed}<input type="hidden" name="removeAvatar" value="yes" />{/if}
      {#if hasChanges()}
        <Button
          type="button"
          variant="ghost"
          class="max-md:h-11"
          disabled={pending}
          onclick={() => reset()}
        >
          <Undo2 />Vrátit změnu
        </Button>
      {:else if src}
        <Button
          type="button"
          variant="ghost"
          class="max-md:h-11 noscript:hidden"
          disabled={pending}
          onclick={() => reset(true)}
        >
          <Trash2 />Odebrat {noun}
        </Button>
        <label class="hidden text-sm noscript:block">
          <input type="checkbox" name="removeAvatar" value="yes" /> Odebrat {noun}
        </label>
      {/if}
    </div>
    <p id={id + "-help"} class="text-[13px] text-muted-foreground">
      JPG, PNG nebo WebP <span class="noscript:hidden">
        do {avatarMaxMB} MB. Ořízneme na čtverec.
      </span>
      <span class="hidden noscript:inline">do 2 MB a 16 Mpx. Obrázek ořízneme na čtverec.</span>
    </p>
    {#if issue}<p role="alert" class="text-destructive text-sm">{issue}</p>{/if}
  </div>
</div>
