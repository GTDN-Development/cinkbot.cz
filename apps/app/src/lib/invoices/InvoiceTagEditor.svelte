<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { ArrowLeft, Check, LoaderCircle, Trash2 } from "@lucide/svelte";
  import { invoiceTagMaxLength } from "@cinkbot/core/invoice-tag-names";
  import { invoiceTag, invoiceTagKey, type InvoiceTag } from "@cinkbot/core/invoice";
  import { tagColors } from "@cinkbot/core/supplier";
  import { Button } from "@cinkbot/ui/button";
  import { Input } from "@cinkbot/ui/input";
  import * as Field from "@cinkbot/ui/field";
  import { deleteInvoiceTag, saveInvoiceTag } from "../invoice-tags.remote.ts";
  import { assignTag, type TagTarget } from "./tag-actions.ts";
  import { colorLabels } from "./templates.ts";

  let {
    organizationId,
    previous,
    initial,
    tags,
    unused,
    targets,
    pending = $bindable(false),
    onback,
    onsaved,
  }: {
    organizationId: string;
    previous?: InvoiceTag;
    initial: string;
    tags: InvoiceTag[];
    unused: boolean;
    targets: TagTarget[];
    pending: boolean;
    onback: () => void;
    onsaved: (next?: InvoiceTag) => Promise<void>;
  } = $props();

  const palette = Object.keys(tagColors) as (keyof typeof tagColors)[];
  const spectrum = [
    tagColors.pink,
    tagColors.orange,
    tagColors.green,
    tagColors.blue,
    tagColors.violet,
    tagColors.pink,
  ];
  const id = $props.id();
  let name = $state(untrack(() => previous?.name ?? initial));
  let color = $state(untrack(() => previous?.color ?? tagColors.blue));
  let input = $state<HTMLInputElement>(null!);
  let problem = $state("");
  let deleting = $state(false);
  let cancelDelete = $state<HTMLButtonElement>(null!);
  let trash = $state<HTMLButtonElement>(null!);
  async function confirmDelete(show: boolean) {
    deleting = show;
    problem = "";
    await tick();
    (show ? cancelDelete : trash)?.focus();
  }
  const assign = $derived(!previous && targets.length > 0);
  const duplicate = $derived(
    tags.some(
      (tag) => tag.name !== previous?.name && invoiceTagKey(tag.name) === invoiceTagKey(name)
    )
  );
  const parsed = $derived(invoiceTag.safeParse({ name, color }));
  const unchanged = $derived(previous && previous.name === name.trim() && previous.color === color);
  onMount(() => {
    input.focus({ preventScroll: true });
    input.select();
  });

  async function save(remove = false) {
    const tag = remove ? previous : parsed.data;
    if (!tag || pending || (remove ? !unused : duplicate || unchanged)) return;
    pending = true;
    problem = "";
    let saved = false;
    try {
      if (assign) {
        problem = await assignTag(organizationId, targets, tag, "create");
        if (problem) return;
      } else {
        const result =
          remove && previous
            ? await deleteInvoiceTag({ organizationId, tag: previous })
            : await saveInvoiceTag({ organizationId, tag, previous });
        if (!result.ok) {
          problem =
            result.reason === "duplicate"
              ? "Tento název už používá jiný štítek."
              : result.reason === "conflict"
                ? "Štítek se mezitím změnil nebo ho někdo přiřadil. Obnovte seznam."
                : "Změnu se nepodařilo uložit. Zkontrolujte oprávnění.";
          return;
        }
      }
      saved = true;
      await onsaved(remove ? undefined : tag);
    } catch {
      problem = saved
        ? "Uloženo. Pro aktuální výpis obnovte stránku."
        : "Uložení se nepodařilo ověřit. Obnovte stránku.";
    } finally {
      pending = false;
    }
  }
</script>

<form
  class="grid min-w-0 gap-3 p-3"
  onsubmit={(e) => {
    e.preventDefault();
    if (!deleting) void save();
  }}
>
  <div class="flex items-center gap-1">
    <Button
      size="icon-sm"
      class="-ml-1.5 max-md:size-10"
      variant="ghost"
      aria-label="Zpět na štítky"
      disabled={pending}
      onclick={onback}
    >
      <ArrowLeft />
    </Button>
    <strong class="font-semibold">{previous ? "Upravit štítek" : "Nový štítek"}</strong>
  </div>
  {#if deleting && previous}
    <p class="wrap-anywhere">Smazat nepoužitý štítek „{previous.name}“ z profilu?</p>
    <div class="flex justify-end gap-2">
      <Button
        bind:ref={cancelDelete}
        variant="outline"
        disabled={pending}
        onclick={() => confirmDelete(false)}
      >
        Zrušit
      </Button>
      <Button variant="destructive" disabled={pending} onclick={() => save(true)}>
        Smazat štítek
      </Button>
    </div>
  {:else}
    <Field.Field class="min-w-0 gap-1.5">
      <Field.Label for={id}>Název</Field.Label>
      <Input
        {id}
        bind:ref={input}
        bind:value={name}
        maxlength={invoiceTagMaxLength}
        placeholder="Např. Servis"
        autocomplete="off"
        disabled={pending}
        class="max-md:h-11"
        aria-invalid={duplicate || (!!name.trim() && !parsed.success)}
        oninput={() => (problem = "")}
      />
      {#if duplicate}<Field.Error role="alert">Tento název už používá jiný štítek.</Field.Error>
      {:else if name.trim() && !parsed.success}<Field.Error role="alert">
          Zkontrolujte název štítku.
        </Field.Error>{/if}
    </Field.Field>
    <fieldset disabled={pending} class="flex min-w-0 items-center justify-between">
      <legend class="mb-1 text-sm font-medium">Barva</legend>
      {#each palette as key (key)}
        {@const value = tagColors[key]}
        {@const label = colorLabels[key]}
        <label
          class="has-focus-visible:ring-ring relative grid h-9 flex-1 cursor-pointer place-items-center rounded-full has-focus-visible:ring-2 max-md:h-11"
          title={label}
        >
          <input
            type="radio"
            class="absolute inset-0 size-full cursor-pointer opacity-0"
            aria-label={label}
            {value}
            bind:group={color}
            name="color"
          />
          <span
            class="pointer-events-none grid size-6 place-items-center rounded-full text-white"
            style:background-color={value}
          >
            {#if color === value}<Check class="size-4" strokeWidth={3} />{/if}
          </span>
        </label>
      {/each}
      <label
        title="Vlastní barva"
        class="has-focus-visible:ring-ring relative grid h-9 flex-1 cursor-pointer place-items-center rounded-full has-focus-visible:ring-2 max-md:h-11"
      >
        <input
          type="color"
          aria-label="Vlastní barva"
          class="absolute inset-0 size-full cursor-pointer opacity-0"
          bind:value={color}
        />
        <span
          class="ring-border pointer-events-none size-6 rounded-full border-2 border-background ring-1"
          style:background={palette.some((key) => tagColors[key] === color)
            ? "conic-gradient(" + spectrum.join(",") + ")"
            : color}
        ></span>
      </label>
    </fieldset>
    {#if previous}<p class="text-xs text-muted-foreground">
        {unused
          ? "Tento štítek zatím nemá žádný doklad."
          : "Změna se projeví na všech dokladech v tomto profilu."}
      </p>{/if}
    <div class="flex items-center justify-end gap-2">
      {#if previous && unused}
        <Button
          size="icon-sm"
          variant="ghost"
          class="text-destructive mr-auto max-md:size-11"
          aria-label="Smazat nepoužitý štítek"
          title="Smazat nepoužitý štítek"
          disabled={pending}
          bind:ref={trash}
          onclick={() => confirmDelete(true)}
        >
          <Trash2 />
        </Button>
      {/if}
      <Button variant="outline" size="sm" class="max-md:h-11" disabled={pending} onclick={onback}>
        Zrušit
      </Button>
      <Button
        type="submit"
        size="sm"
        class="max-md:h-11"
        disabled={pending || duplicate || !parsed.success || unchanged}
      >
        {#if pending}<LoaderCircle class="animate-spin motion-reduce:animate-none" />{/if}
        {previous ? "Uložit" : assign ? "Vytvořit a přiřadit" : "Vytvořit"}
      </Button>
    </div>
  {/if}
  {#if problem}<Field.Error role="alert">{problem}</Field.Error>{/if}
</form>
