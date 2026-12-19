<script lang="ts">
  import type { CatalogItem, Customer } from "@cinkbot/core/directory";
  import { Button } from "@cinkbot/ui/button";
  import { Input } from "@cinkbot/ui/input";
  import DirectoryDetails from "./DirectoryDetails.svelte";

  let {
    view,
    params,
    result,
  }: {
    view: "customers" | "catalog";
    params: {
      organizationId: string;
      archived: boolean;
      search: string;
      offset: number;
      limit: number;
    };
    result?: { items: (Customer | CatalogItem)[]; total: number };
  } = $props();

  function href(offset: number, archived = params.archived) {
    return (
      "/?" +
      new URLSearchParams({
        business: params.organizationId,
        view,
        search: params.search,
        archived: String(archived),
        offset: String(offset),
      })
    );
  }
</script>

<section class="grid gap-4">
  <p class="text-muted-foreground">Pro úpravy zapněte JavaScript.</p>
  <div class="flex flex-wrap gap-2">
    <Button href={href(0, false)} variant={params.archived ? "outline" : "default"}>Aktivní</Button>
    <Button href={href(0, true)} variant={params.archived ? "default" : "outline"}>Archiv</Button>
  </div>
  <form method="get" class="flex gap-2">
    <input type="hidden" name="business" value={params.organizationId} />
    <input type="hidden" name="view" value={view} />
    <input type="hidden" name="archived" value={String(params.archived)} />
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
        <h2 class="font-semibold">{row.name}</h2>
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
