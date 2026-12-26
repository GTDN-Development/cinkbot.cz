<script lang="ts">
  import { page } from "$app/state";
  import { defaultPageSize } from "../pagination.ts";
  import type { CatalogItem, Customer } from "@cinkbot/core/directory";
  import { Button } from "@cinkbot/ui/button";
  import { Input } from "@cinkbot/ui/input";
  import { customerHref } from "../navigation.ts";
  import DirectoryDetails from "./DirectoryDetails.svelte";
  import { directoryHref, type DirectoryFilters } from "./filters.ts";

  let {
    params,
    result,
  }: {
    params: DirectoryFilters;
    result?: { items: (Customer | CatalogItem)[]; total: number };
  } = $props();

  function href(offset: number, archived = params.archived) {
    return directoryHref(page.url.pathname, { ...params, archived, offset });
  }
</script>

<section class="grid gap-4">
  <p class="text-muted-foreground">Pro úpravy zapněte JavaScript.</p>
  <div class="flex flex-wrap gap-2">
    <Button href={href(0, false)} variant={params.archived ? "outline" : "default"}>Aktivní</Button>
    <Button href={href(0, true)} variant={params.archived ? "default" : "outline"}>Archiv</Button>
  </div>
  <form method="get" class="flex gap-2">
    {#if params.limit !== defaultPageSize}<input
        type="hidden"
        name="limit"
        value={params.limit}
      />{/if}
    {#if params.archived}<input type="hidden" name="archived" value="true" />{/if}
    <Input
      type="search"
      name="search"
      maxlength={200}
      aria-label="Hledat v seznamu"
      value={params.search}
    />
    <Button type="submit" variant="outline">Hledat</Button>
  </form>
  {#if result}
    {#each result.items as row}
      <section class="grid min-w-0 gap-2 rounded-xl border p-4">
        <h2 class="font-semibold">
          {#if "ico" in row}
            <a class="underline" href={customerHref(page.params.slug!, row.id)}>{row.name}</a>
          {:else}{row.name}{/if}
        </h2>
        <DirectoryDetails {row} />
      </section>
    {:else}
      <p>Žádné záznamy.</p>
    {/each}
    <nav class="flex flex-wrap gap-2" aria-label="Stránky seznamu">
      {#if params.offset}
        <Button href={href(Math.max(0, params.offset - params.limit))} variant="outline">
          Předchozí
        </Button>
      {/if}
      {#if result.total > params.offset + params.limit}
        <Button href={href(params.offset + params.limit)} variant="outline">Další</Button>
      {/if}
    </nav>
  {:else}
    <p role="alert">Seznam se nepodařilo načíst. Obnovte stránku.</p>
  {/if}
</section>
