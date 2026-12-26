<script lang="ts">
  import { onMount } from "svelte";
  import { Check, LoaderCircle } from "@lucide/svelte";
  import {
    invoiceTagKey,
    invoiceTagName,
    invoiceTagLimit,
    type InvoiceTag,
  } from "@cinkbot/core/invoice";
  import { Button } from "@cinkbot/ui/button";
  import { Checkbox } from "@cinkbot/ui/checkbox";
  import * as Dialog from "@cinkbot/ui/dialog";
  import * as Field from "@cinkbot/ui/field";
  import { Input } from "@cinkbot/ui/input";
  import { documents } from "../dashboard/format.ts";
  import { changeInvoiceTags, getInvoiceTags } from "../invoice-tags.remote.ts";

  let {
    organizationId,
    targets,
    onclose,
    refresh,
  }: {
    organizationId: string;
    targets: { id: string; number: string | null; tags: InvoiceTag[] }[];
    onclose: () => void;
    refresh: () => Promise<void>;
  } = $props();

  const palette = [
    ["#2563eb", "Modrá"],
    ["#7c3aed", "Fialová"],
    ["#db2777", "Růžová"],
    ["#dc2626", "Červená"],
    ["#ea580c", "Oranžová"],
    ["#059669", "Zelená"],
    ["#64748b", "Šedá"],
  ];
  let name = $state("");
  let color = $state(palette[0][0]);
  let pending = $state(false);
  let saved = $state(false);
  let open = $state(true);
  let problem = $state("");
  const choices = $derived(getInvoiceTags({ organizationId }));
  const counts = $derived.by(() => {
    const result = new Map<string, number>();
    for (const target of targets) {
      for (const tag of target.tags) result.set(tag.name, (result.get(tag.name) ?? 0) + 1);
    }
    return result;
  });
  const tags = $derived(choices.error ? [] : (choices.current?.tags ?? []));
  // Send only intentional changes. A mixed checkbox left alone must keep
  // the existing per-document assignments, even when adding another label.
  let changes = $state.raw(new Map<string, boolean>());
  function toggle(label: string, value: boolean) {
    const count = counts.get(label) ?? 0;
    const updated = new Map(changes);
    if ((value && count === targets.length) || (!value && !count)) updated.delete(label);
    else updated.set(label, value);
    changes = updated;
    problem = "";
  }
  const duplicate = $derived(tags.some((tag) => invoiceTagKey(tag.name) === invoiceTagKey(name)));
  const invalid = $derived(!!name.trim() && !invoiceTagName.safeParse(name).success);
  const exceedsLimit = $derived.by(() => {
    const removed = [...changes.values()].filter((value) => !value).length;
    const added = changes.size - removed + (name.trim() ? 1 : 0);
    return (
      removed > invoiceTagLimit ||
      targets.some(
        (target) =>
          target.tags.filter(({ name }) => !changes.has(name)).length + added > invoiceTagLimit
      )
    );
  });
  const canSave = $derived(
    !pending &&
      !saved &&
      !choices.error &&
      !!choices.current &&
      !duplicate &&
      !invalid &&
      !exceedsLimit &&
      (!!name.trim() || changes.size > 0)
  );

  function reload() {
    void choices.refresh().catch(() => {});
  }
  onMount(() => {
    if (choices.error || choices.ready) reload();
  });

  async function save() {
    if (!canSave) return;
    pending = true;
    problem = "";
    try {
      const add: { name: string; color?: string }[] = [];
      const remove: string[] = [];
      for (const [label, active] of changes) {
        if (active) add.push({ name: label });
        else remove.push(label);
      }
      if (name.trim()) add.push({ name: name.trim(), color });
      const result = await changeInvoiceTags({
        organizationId,
        ids: targets.map((target) => target.id),
        add,
        remove,
      });
      if (!result.ok) {
        problem =
          result.reason === "invalid_input"
            ? `Doklad může mít nejvýše ${invoiceTagLimit} štítků.`
            : "Štítky se nepodařilo uložit. Zkontrolujte přístup k vybraným dokladům.";
        return;
      }
      saved = true;
      await Promise.all([choices.refresh(), refresh()]);
      open = false;
    } catch {
      problem = saved
        ? "Štítky jsou uložené. Pro aktuální výpis obnovte stránku."
        : "Uložení se nepodařilo ověřit. Obnovte stránku a zkontrolujte štítky.";
    } finally {
      pending = false;
    }
  }
</script>

<Dialog.Root
  bind:open={
    () => open,
    (value) => {
      if (!pending) open = value;
    }
  }
  onOpenChangeComplete={(visible) => {
    if (!visible) onclose();
  }}
>
  <Dialog.Content
    class="max-h-[calc(100dvh-2rem)] gap-4 overflow-auto max-sm:p-4"
    showCloseButton={!!choices.error || !choices.current}
    onEscapeKeydown={(event) => {
      if (pending) event.preventDefault();
    }}
    onInteractOutside={(event) => {
      if (pending || changes.size || name.trim()) event.preventDefault();
    }}
  >
    <Dialog.Header class="text-left">
      <Dialog.Title>Štítky</Dialog.Title>
      <Dialog.Description class="wrap-anywhere">
        {targets.length === 1 ? (targets[0].number ?? "Koncept") : documents(targets.length)}
        · Štítky se na PDF netisknou.
      </Dialog.Description>
    </Dialog.Header>
    {#if saved && problem}
      <p role="alert">{problem}</p>
      <Dialog.Footer>
        <Button variant="outline" class="max-md:h-11" onclick={() => (open = false)}>Zavřít</Button>
      </Dialog.Footer>
    {:else if choices.error}
      <div role="alert">
        Štítky se nepodařilo načíst.
        <Button variant="link" onclick={reload}>Zkusit znovu</Button>
      </div>
    {:else if !choices.current}
      <p role="status">Načítám štítky…</p>
    {:else}
      <form
        class="grid min-w-0 gap-4"
        onsubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {#if tags.length}
          <div class="grid max-h-52 gap-1 overflow-y-auto rounded-lg border p-1">
            {#each tags as tag, i (tag.name)}
              {@const count = counts.get(tag.name) ?? 0}
              {@const changed = changes.get(tag.name)}
              {@const mixed = changed === undefined && count > 0 && count < targets.length}
              <Field.Label
                class="min-h-9 w-full cursor-pointer rounded-md px-2 py-1 hover:bg-muted max-md:min-h-11"
                for={"tag-" + i}
              >
                <Checkbox
                  id={"tag-" + i}
                  disabled={pending}
                  checked={changed ?? count === targets.length}
                  indeterminate={mixed}
                  onCheckedChange={(active) => toggle(tag.name, active)}
                />
                <span
                  class="size-2.5 shrink-0 rounded-full ring-1 ring-black/10"
                  style:background-color={tag.color}
                ></span>
                <span class="grow wrap-anywhere">{tag.name}</span>
                {#if mixed}
                  <span class="shrink-0 text-xs text-muted-foreground">
                    {count} z {targets.length}
                  </span>
                {/if}
              </Field.Label>
            {/each}
          </div>
        {/if}
        <Field.Field class="min-w-0 gap-2" data-invalid={duplicate || invalid}>
          <Field.Label for="new-tag">Nový štítek</Field.Label>
          <Input
            id="new-tag"
            bind:value={name}
            maxlength={40}
            placeholder="Např. Archivace"
            autocomplete="off"
            disabled={pending}
            class="max-md:h-11"
            aria-invalid={duplicate || invalid}
            aria-describedby={duplicate || invalid ? "new-tag-error" : undefined}
            oninput={() => (problem = "")}
          />
          {#if duplicate}
            <Field.Error id="new-tag-error">
              Tento štítek už existuje. Vyberte ho nahoře.
            </Field.Error>
          {:else if invalid}
            <Field.Error id="new-tag-error">Zkontrolujte název štítku.</Field.Error>
          {/if}
          {#if !tags.length || name.trim()}
            <fieldset disabled={pending} class="flex flex-wrap gap-1">
              <legend class="sr-only">Barva štítku</legend>
              {#each palette as [value, label]}
                <label
                  class="has-focus-visible:ring-ring relative grid size-9 cursor-pointer place-items-center rounded-full has-focus-visible:ring-2"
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
                    class="pointer-events-none grid size-7 place-items-center rounded-full text-white"
                    style:background-color={value}
                  >
                    {#if color === value}<Check class="size-4" strokeWidth={3} />{/if}
                  </span>
                </label>
              {/each}
            </fieldset>
          {/if}
        </Field.Field>
        {#if exceedsLimit}<Field.Error role="alert">
            Na jeden doklad se vejde nejvýše {invoiceTagLimit} štítků. Najednou lze odebrat nejvýše {invoiceTagLimit}
            různých štítků.
          </Field.Error>
        {:else if problem}<Field.Error role="alert">{problem}</Field.Error>{/if}
        <Dialog.Footer class="flex-row justify-end">
          <Button
            variant="outline"
            class="max-md:h-11"
            disabled={pending}
            onclick={() => (open = false)}
          >
            Zrušit
          </Button>
          <Button type="submit" class="max-md:h-11" disabled={!canSave}>
            {#if pending}<LoaderCircle class="animate-spin motion-reduce:animate-none" />{/if}
            Uložit štítky
          </Button>
        </Dialog.Footer>
      </form>
    {/if}
  </Dialog.Content>
</Dialog.Root>
