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
  import { checkColor, colorLabels } from "../colors.ts";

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
    tagColors.raspberry,
    tagColors.orange,
    tagColors.green,
    tagColors.blue,
    tagColors.violet,
    tagColors.raspberry,
  ];
  const id = $props.id();
  let name = $state(untrack(() => previous?.name ?? initial));
  // The color input uses lowercase. Keep the original tag intact for the server's version check.
  let color = $state(untrack(() => previous?.color.toLowerCase() ?? tagColors.blue));
  const selected = $derived(palette.find((key) => tagColors[key] === color));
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
  const unchanged = $derived(
    previous && previous.name === name.trim() && previous.color.toLowerCase() === color
  );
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
  class="grid min-w-0 gap-3 p-3 max-md:gap-2 max-md:py-2"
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
    <Field.Field
      class="min-w-0 gap-1.5 max-md:grid max-md:grid-cols-[auto_1fr] max-md:items-center max-md:[&>[role=alert]]:col-span-2"
    >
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
    <fieldset disabled={pending} class="min-w-0">
      <legend class="mb-1 text-sm font-medium">
        Barva
        <span aria-hidden="true" class="ml-1 font-normal text-muted-foreground">
          {selected ? colorLabels[selected] : color.toUpperCase()}
        </span>
      </legend>
      <div class="-mx-1.5 grid grid-cols-7">
        {#each palette as key (key)}
          {@const value = tagColors[key]}
          {@const label = colorLabels[key]}
          <label
            class="relative grid h-10 cursor-pointer place-items-center max-md:h-11"
            title={label}
          >
            <input
              type="radio"
              class="peer absolute inset-0 size-full cursor-pointer opacity-0"
              aria-label={label}
              {value}
              bind:group={color}
              name="color"
            />
            <span
              class="pointer-events-none grid size-7 place-items-center rounded-full border border-foreground/15 peer-checked:outline-2 peer-checked:outline-offset-2 peer-checked:outline-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-foreground peer-focus-visible:ring-offset-4 peer-focus-visible:ring-offset-background"
              style:background-color={value}
            >
              {#if color === value}<Check
                  aria-hidden="true"
                  color={checkColor(key)}
                  class="size-4"
                  strokeWidth={3}
                />{/if}
            </span>
          </label>
        {/each}
        <label
          title="Vlastní barva"
          class="relative grid h-10 cursor-pointer place-items-center max-md:h-11"
        >
          <input
            type="color"
            aria-label="Vlastní barva"
            class="peer absolute inset-0 size-full cursor-pointer opacity-0"
            bind:value={color}
          />
          <span
            class={[
              "pointer-events-none size-7 rounded-full border border-foreground/15 peer-focus-visible:ring-2 peer-focus-visible:ring-foreground peer-focus-visible:ring-offset-4 peer-focus-visible:ring-offset-background",
              !selected && "outline-2 outline-offset-2 outline-foreground",
            ]}
            style:background={selected ? "conic-gradient(" + spectrum.join(",") + ")" : color}
          ></span>
        </label>
      </div>
    </fieldset>
    {#if previous}<p class="text-xs text-muted-foreground">
        {unused
          ? "Tento štítek zatím nemá žádný doklad."
          : "Štítek se změní na všech dokladech v profilu."}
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
