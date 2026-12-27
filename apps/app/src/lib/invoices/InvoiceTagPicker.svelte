<script lang="ts">
  import { tick, untrack } from "svelte";
  import {
    ArrowRight,
    Check,
    ChevronDown,
    LoaderCircle,
    Pencil,
    Plus,
    Search,
    X,
  } from "@lucide/svelte";
  import { invoiceTagMaxLength } from "@cinkbot/core/invoice-tag-names";
  import { invoiceTagKey, type InvoiceTag } from "@cinkbot/core/invoice";
  import { Button } from "@cinkbot/ui/button";
  import { Checkbox } from "@cinkbot/ui/checkbox";
  import * as InputGroup from "@cinkbot/ui/input-group";
  import * as Popover from "@cinkbot/ui/popover";
  import { getInvoiceTags } from "../invoice-tags.remote.ts";
  import { documents } from "../dashboard/format.ts";
  import { assignTag, tagCounts, type TagTarget } from "./tag-actions.ts";
  import InvoiceTagBadge from "./InvoiceTagBadge.svelte";
  import InvoiceTagEditor from "./InvoiceTagEditor.svelte";

  let {
    organizationId,
    triggerId,
    editable = true,
    filter = "",
    onfilter,
    targets = [],
    anchor,
    create = false,
    refresh,
    onclose,
  }: {
    organizationId: string;
    triggerId?: string;
    editable?: boolean;
    filter?: string;
    onfilter?: (name: string) => void;
    targets?: TagTarget[];
    anchor?: HTMLElement;
    create?: boolean;
    refresh: (previous?: InvoiceTag, next?: InvoiceTag) => Promise<void>;
    onclose?: (restore: boolean) => void;
  } = $props();

  let open = $state(untrack(() => !!anchor));
  let editor = $state.raw<{ previous?: InvoiceTag } | undefined>(
    untrack(() => (create ? {} : undefined))
  );
  let pending = $state(false);
  let trigger = $state<HTMLButtonElement>(null!);
  let outside = false;
  let problem = $state("");
  let search = $state("");
  let searchInput = $state<HTMLInputElement>(null!);
  let list = $state<HTMLDivElement>(null!);
  const choices = $derived(getInvoiceTags({ organizationId }));
  const tags = $derived(choices.error ? [] : (choices.current?.tags ?? []));
  const selected = $derived(tags.find((item) => item.name === filter));
  const term = $derived(invoiceTagKey(search));
  const results = $derived(tags.filter((item) => invoiceTagKey(item.name).includes(term)));
  const exact = $derived(results.findIndex((item) => invoiceTagKey(item.name) === term));
  const canCreate = $derived(editable && exact === -1);
  const counts = $derived(tagCounts(targets));
  const title = $derived(
    onfilter
      ? "Filtrovat podle štítku"
      : targets.length === 1
        ? (targets[0].number ?? "Koncept")
        : documents(targets.length)
  );

  function select(name: string) {
    onfilter?.(name);
    open = false;
  }
  async function back() {
    editor = undefined;
    problem = "";
    await tick();
    searchInput?.focus({ preventScroll: true });
  }
  async function saved(next?: InvoiceTag) {
    await Promise.all([choices.refresh(), refresh(editor?.previous, next)]);
    search = "";
    if (!onfilter && (!editor?.previous || !anchor?.isConnected)) open = false;
    else await back();
  }

  async function toggle(tag: InvoiceTag, add: boolean) {
    if (pending || !targets.length) return;
    pending = true;
    let changed = false;
    try {
      problem = await assignTag(organizationId, targets, tag, add ? "add" : "remove");
      if (problem) return;
      changed = true;
      await Promise.all([choices.refresh(), refresh()]);
      if (!anchor?.isConnected) open = false;
    } catch {
      problem = changed
        ? "Uloženo. Pro aktuální výpis obnovte stránku."
        : "Uložení se nepodařilo ověřit. Obnovte stránku.";
    } finally {
      pending = false;
    }
  }

  function navigate(event: KeyboardEvent) {
    if (event.isComposing || pending) return;
    const items = Array.from(list.querySelectorAll<HTMLElement>("[data-option]"));
    const index = items.indexOf(event.target as HTMLElement);
    if (event.key === "Enter" && event.target === searchInput) {
      event.preventDefault();
      // Enter must never toggle an arbitrary first match when several names overlap.
      if (!term) return;
      if (exact !== -1) items[exact]?.click();
      else if (results.length === 1) items[0]?.click();
      else if (!results.length && canCreate && choices.current && !choices.error) editor = {};
      else items[0]?.focus();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      (
        items[index < 0 && direction < 0 ? items.length - 1 : index + direction] ?? searchInput
      ).focus();
    }
  }
</script>

<Popover.Root
  bind:open={
    () => open,
    (value) => {
      if (!pending) open = value;
    }
  }
  onOpenChangeComplete={(visible) => {
    if (!visible) {
      editor = undefined;
      search = "";
      problem = "";
      onclose?.(!outside);
    }
  }}
>
  {#if onfilter}
    <Popover.Trigger id={triggerId}>
      {#snippet child({ props })}
        <Button
          {...props}
          bind:ref={trigger}
          variant="outline"
          aria-label={"Filtrovat podle štítku · " + (filter || "Všechny štítky")}
          class="w-full min-w-0 justify-start font-normal max-md:h-11 max-[23rem]:gap-1 max-[23rem]:px-2 max-[23rem]:text-[13px]"
        >
          {#if selected}<InvoiceTagBadge tag={selected} dotOnly />{/if}
          <span class="truncate">{filter || "Všechny štítky"}</span><ChevronDown
            class="ml-auto text-muted-foreground"
          />
        </Button>
      {/snippet}
    </Popover.Trigger>
  {/if}
  <Popover.Content
    customAnchor={anchor}
    align={onfilter ? "start" : "end"}
    collisionPadding={10}
    onOpenAutoFocus={(e) => {
      outside = false;
      // Do not open the software keyboard over the list on a phone.
      if (!editor && matchMedia("(pointer: coarse)").matches) {
        e.preventDefault();
        list?.querySelector<HTMLElement>("[data-option]")?.focus({ preventScroll: true });
      }
    }}
    onCloseAutoFocus={(e) => {
      // WebKit does not necessarily focus a button when it is clicked.
      e.preventDefault();
      if (!outside) (anchor ?? trigger)?.focus({ preventScroll: true });
    }}
    onkeydown={(e) => {
      if (!editor) navigate(e);
    }}
    aria-label={onfilter ? "Filtr štítků" : "Štítky"}
    aria-busy={pending}
    class="max-h-[min(28rem,var(--bits-popover-content-available-height))] w-[min(20rem,calc(100vw-1.25rem))] gap-0 overflow-y-auto rounded-xl p-0 [overflow-anchor:none] data-closed:animate-none max-sm:data-open:animate-none"
    onEscapeKeydown={(e) => {
      if (pending || editor) {
        e.preventDefault();
        if (!pending) void back();
      }
    }}
    onInteractOutside={(e) => {
      if (pending) e.preventDefault();
      else outside = true;
    }}
  >
    {#if editor}
      <InvoiceTagEditor
        {organizationId}
        previous={editor.previous}
        initial={search.trim()}
        {tags}
        {targets}
        unused={!!editor.previous && !!choices.current?.unused.includes(editor.previous.name)}
        bind:pending
        onback={back}
        onsaved={saved}
      />
    {:else}
      {#if !onfilter}
        <div class="flex items-center justify-between gap-2 pt-1 pr-1 pl-3">
          <span class="truncate font-medium">Štítky · {title}</span>
          <Button
            size="icon-sm"
            class="max-md:size-10"
            variant="ghost"
            aria-label="Zavřít štítky"
            disabled={pending}
            onclick={() => (open = false)}
          >
            <X />
          </Button>
        </div>
      {/if}
      <div class="flex min-h-0 flex-col" role="group" aria-label={title}>
        <div class="shrink-0 p-2">
          <InputGroup.Root class="max-md:h-11">
            <InputGroup.Input
              type="search"
              aria-label="Hledat štítek"
              placeholder={editable ? "Hledat nebo vytvořit štítek" : "Hledat štítek"}
              autocomplete="off"
              maxlength={invoiceTagMaxLength}
              bind:value={search}
              bind:ref={searchInput}
            />
            <InputGroup.Addon>
              {#if pending}<LoaderCircle
                  class="animate-spin motion-reduce:animate-none"
                />{:else}<Search />{/if}
            </InputGroup.Addon>
          </InputGroup.Root>
        </div>
        <div bind:this={list} class="min-h-12 overflow-y-auto overscroll-contain px-1 pb-1">
          {#if onfilter && !term}
            <Button
              data-option
              variant="ghost"
              class="w-full justify-between px-2.5 font-normal max-md:h-11"
              aria-pressed={!filter}
              onclick={() => select("")}
            >
              Všechny štítky{#if !filter}<Check />{/if}
            </Button>
          {/if}
          {#if choices.error}
            <div role="alert" class="p-2">
              Štítky se nepodařilo načíst. <Button
                variant="link"
                onclick={() => choices.refresh().catch(() => {})}
              >
                Zkusit znovu
              </Button>
            </div>
          {:else if !choices.current}
            <p role="status" class="p-2">Načítám štítky…</p>
          {:else}
            {#each results as tag (tag.name)}
              {@const count = counts.get(tag.name) ?? 0}
              {@const mixed = count > 0 && count < targets.length}
              <div
                class="hover:bg-accent focus-within:bg-accent flex min-w-0 items-center rounded-md"
              >
                {#if onfilter}
                  <Button
                    data-option
                    variant="ghost"
                    class="min-w-0 flex-1 justify-start px-2.5 font-normal max-md:h-11"
                    aria-pressed={filter === tag.name}
                    onclick={() => select(tag.name)}
                  >
                    <InvoiceTagBadge {tag} dotOnly /><span class="truncate" title={tag.name}>
                      {tag.name}
                    </span>
                    {#if filter === tag.name}<Check class="ml-auto" />{/if}
                  </Button>
                {:else}
                  <label
                    class="flex min-h-9 min-w-0 flex-1 cursor-pointer items-center gap-2 pl-2.5 max-md:min-h-11"
                  >
                    <Checkbox
                      data-option
                      aria-disabled={pending}
                      bind:checked={() => count === targets.length, (value) => toggle(tag, value)}
                      bind:indeterminate={() => mixed, () => {}}
                    />
                    <InvoiceTagBadge {tag} dotOnly /><span class="truncate" title={tag.name}>
                      {tag.name}
                    </span>
                    {#if mixed}<span
                        class="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums"
                      >
                        {count} z {targets.length}
                      </span>{/if}
                  </label>
                {/if}
                {#if editable}
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    class="shrink-0 text-muted-foreground hover:bg-background max-md:size-11"
                    aria-label={"Upravit štítek " + tag.name}
                    title="Upravit název a barvu"
                    disabled={pending}
                    onclick={() => (editor = { previous: tag })}
                  >
                    <Pencil class="size-3.5" />
                  </Button>
                {/if}
              </div>
            {:else}
              <p class="p-2.5 text-sm text-muted-foreground" role="status">
                {term ? "Žádný štítek neodpovídá hledání." : "Zatím tu nejsou žádné štítky."}
              </p>
            {/each}
          {/if}
        </div>
      </div>
      {#if problem}<p role="alert" class="text-destructive px-3 py-1">{problem}</p>{/if}
      {#if canCreate && choices.current && !choices.error}
        <div class="shrink-0 border-t p-1">
          <Button
            variant="ghost"
            class="w-full justify-start px-2.5 max-md:h-11"
            disabled={pending}
            onclick={() => (editor = {})}
          >
            <Plus /><span class="truncate">
              {term ? "Vytvořit „" + search.trim() + "“" : "Nový štítek"}
            </span>
            {#if term}<ArrowRight class="ml-auto" />{/if}
          </Button>
        </div>
      {/if}
    {/if}
  </Popover.Content>
</Popover.Root>
