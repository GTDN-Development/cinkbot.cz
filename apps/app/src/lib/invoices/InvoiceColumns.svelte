<script lang="ts" module>
  export const defaultColumns = {
    symbol: false,
    issueDate: true,
    dueDate: true,
    itemCount: true,
    saved: true,
    amount: true,
    status: true,
    description: true,
    tags: true,
  };
  type Key = keyof typeof defaultColumns;
  const labels = {
    symbol: "Variabilní symbol",
    issueDate: "Vystaveno",
    dueDate: "Splatnost",
    itemCount: "Položky",
    saved: "Naposledy uloženo",
    amount: "Částka",
    status: "Stav",
    description: "První položka",
    tags: "Štítky",
  } satisfies Record<Key, string>;
</script>

<script lang="ts">
  import { onMount } from "svelte";
  import { Columns3, RotateCcw } from "@lucide/svelte";
  import { Button } from "@cinkbot/ui/button";
  import * as DropdownMenu from "@cinkbot/ui/dropdown-menu";

  let {
    columns = $bindable(),
    userId,
    profileId,
    drafts,
    customer,
  }: {
    columns: typeof defaultColumns;
    userId: string;
    profileId: string;
    drafts: boolean;
    customer: boolean;
  } = $props();

  const storageKey = $derived("cinkbot:invoice-columns:v1:" + userId + ":" + profileId);
  const fields: Key[] = $derived(
    drafts
      ? ["itemCount", "saved", "amount"]
      : ["symbol", "issueDate", "dueDate", "amount", "status"]
  );
  const reset = $derived(
    Object.keys(defaultColumns).some((key) => columns[key as Key] !== defaultColumns[key as Key])
  );

  onMount(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null");
      if (!saved) return;
      const next = { ...defaultColumns };
      for (const key of Object.keys(defaultColumns) as Key[]) {
        if (typeof saved[key] === "boolean") next[key] = saved[key];
      }
      columns = next;
    } catch {
      // The list remains usable when local storage is unavailable or malformed.
    }
  });

  function update(next: typeof defaultColumns) {
    columns = next;
    try {
      if (next === defaultColumns) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Restricted browsers keep the current selection in memory.
    }
  }
</script>

{#snippet option(key: Key)}
  <DropdownMenu.CheckboxItem
    checked={columns[key]}
    onCheckedChange={(checked) => update({ ...columns, [key]: checked })}
  >
    {labels[key]}
  </DropdownMenu.CheckboxItem>
{/snippet}

<DropdownMenu.Root>
  <DropdownMenu.Trigger>
    {#snippet child({ props })}
      <Button {...props} variant="outline" class="justify-self-end max-[54rem]:hidden">
        <Columns3 />Sloupce
      </Button>
    {/snippet}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content align="end" class="w-56">
    <DropdownMenu.Group>
      <DropdownMenu.GroupHeading>Viditelné sloupce</DropdownMenu.GroupHeading>
      {#each fields as key (key)}
        {@render option(key)}
      {/each}
    </DropdownMenu.Group>
    <DropdownMenu.Separator />
    <DropdownMenu.Group>
      <DropdownMenu.GroupHeading>
        {customer ? "Pod první položkou" : "Pod odběratelem"}
      </DropdownMenu.GroupHeading>
      {#if !customer}{@render option("description")}{/if}
      {@render option("tags")}
    </DropdownMenu.Group>
    <DropdownMenu.Separator />
    <DropdownMenu.Item disabled={!reset} onSelect={() => update(defaultColumns)}>
      <RotateCcw />Obnovit výchozí
    </DropdownMenu.Item>
  </DropdownMenu.Content>
</DropdownMenu.Root>
