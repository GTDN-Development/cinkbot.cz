<script lang="ts" module>
  import type { InvoiceTag } from "@cinkbot/core/invoice";
  import type { BatchAction } from "./InvoiceBatchDialog.svelte";
  import type { InvoiceRow } from "./list-rows.ts";

  type Rows = InvoiceRow[];
  export type ManageKind = "tags" | "new-tag" | "export" | "numbers" | BatchAction;
  export type ManagementActions = {
    tags: InvoiceTag[];
    busy: boolean;
    open: (kind: ManageKind, targets: Rows, trigger?: HTMLElement) => void;
    assign: (targets: Rows, tag: InvoiceTag, add: boolean) => void;
  };
</script>

<script lang="ts">
  import {
    Download,
    Hash,
    LockKeyhole,
    LockKeyholeOpen,
    Plus,
    Search,
    Tags,
    Trash2,
  } from "@lucide/svelte";
  import { MediaQuery } from "svelte/reactivity";
  import * as DropdownMenu from "@cinkbot/ui/dropdown-menu";
  import { canRenumber } from "./InvoiceNumberDialog.svelte";
  import { tagCounts } from "./tag-actions.ts";

  let {
    management,
    targets,
    editable,
    canLock,
    bulk = false,
  }: {
    management: ManagementActions;
    targets: Rows;
    editable: boolean;
    canLock: boolean;
    bulk?: boolean;
  } = $props();

  // Two adjacent menus need room even when the action trigger sits at the edge.
  const narrow = new MediaQuery("(width < 40rem)", true);
  const counts = $derived(tagCounts(targets));
  const issued = $derived(targets.filter((row) => row.status === "issued"));
  const lock = $derived(issued.filter((row) => !row.lockedAt));
  const unlock = $derived(targets.filter((row) => row.lockedAt));
  const drafts = $derived(targets.filter((row) => row.status === "draft"));
  const renumber = $derived(targets.filter(canRenumber));
</script>

{#snippet subset(size: number)}
  {#if size < targets.length}<span class="ml-auto text-xs tabular-nums">
      {size} z {targets.length}
    </span>{/if}
{/snippet}

{#if bulk && issued.length}
  <DropdownMenu.Item
    class="min-h-9 max-md:min-h-11"
    onSelect={() => management.open("export", issued)}
  >
    <Download />Exportovat výběr {@render subset(issued.length)}
  </DropdownMenu.Item>
  <DropdownMenu.Separator />
{/if}
{#if editable}
  {#if narrow.current}
    <DropdownMenu.Item class="min-h-11" onSelect={() => management.open("tags", targets)}>
      <Tags />Štítky
    </DropdownMenu.Item>
  {:else}
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger class="min-h-9 max-md:min-h-11">
        <Tags />Štítky
      </DropdownMenu.SubTrigger>
      <DropdownMenu.SubContent
        class="max-h-[min(22rem,var(--bits-dropdown-menu-content-available-height))] w-60 overflow-y-auto rounded-lg"
        collisionPadding={8}
      >
        {#if management.tags.length}
          <DropdownMenu.Item
            class="min-h-9"
            onSelect={() => management.open("tags", targets)}
            disabled={management.busy}
          >
            <Search />Hledat a upravit štítky
          </DropdownMenu.Item>
          <DropdownMenu.Separator />
        {/if}
        {#each management.tags as tag (tag.name)}
          {@const assigned = counts.get(tag.name) ?? 0}
          {@const mixed = assigned > 0 && assigned < targets.length}
          <DropdownMenu.CheckboxItem
            class="min-h-9 max-md:min-h-11"
            disabled={management.busy}
            bind:checked={
              () => assigned === targets.length, (add) => management.assign(targets, tag, add)
            }
            bind:indeterminate={() => mixed, () => {}}
          >
            <span
              class="size-2.5 shrink-0 rounded-full ring-1 ring-foreground/15"
              style:background-color={tag.color}
            ></span>
            <span class="truncate" title={tag.name}>{tag.name}</span>
            {#if mixed}<span class="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
                {assigned} z {targets.length}
              </span>{/if}
          </DropdownMenu.CheckboxItem>
        {/each}
        {#if management.tags.length}<DropdownMenu.Separator />{/if}
        <DropdownMenu.Item
          class="min-h-9 max-md:min-h-11"
          onSelect={() => management.open("new-tag", targets)}
          disabled={management.busy}
        >
          <Plus />Nový štítek
        </DropdownMenu.Item>
      </DropdownMenu.SubContent>
    </DropdownMenu.Sub>
  {/if}
  {#if renumber.length}
    <DropdownMenu.Item
      class="min-h-9 max-md:min-h-11"
      onSelect={() => management.open("numbers", targets)}
    >
      <Hash />Číslo a VS {@render subset(renumber.length)}
    </DropdownMenu.Item>
  {/if}
{/if}
{#if canLock && (lock.length || unlock.length)}
  {#if editable}<DropdownMenu.Separator />{/if}
  {#if lock.length}
    <DropdownMenu.Item
      class="min-h-9 max-md:min-h-11"
      onSelect={() => management.open("lock", lock)}
    >
      <LockKeyhole />Zamknout {@render subset(lock.length)}
    </DropdownMenu.Item>
  {/if}
  {#if unlock.length}
    <DropdownMenu.Item
      class="min-h-9 max-md:min-h-11"
      onSelect={() => management.open("unlock", unlock)}
    >
      <LockKeyholeOpen />Odemknout {@render subset(unlock.length)}
    </DropdownMenu.Item>
  {/if}
{/if}
{#if editable && (drafts.length || bulk)}
  <DropdownMenu.Separator />
  {#if drafts.length}
    <DropdownMenu.Item
      class="min-h-9 max-md:min-h-11"
      variant="destructive"
      onSelect={() => management.open("delete", drafts)}
    >
      <Trash2 />{drafts.length === 1 ? "Smazat koncept" : "Smazat koncepty"}
      {@render subset(drafts.length)}
    </DropdownMenu.Item>
  {:else}
    <p class="px-2 py-1.5 text-xs text-muted-foreground">Smazat lze jen koncepty.</p>
  {/if}
{/if}
