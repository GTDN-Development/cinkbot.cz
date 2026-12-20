<script lang="ts">
  import { onDestroy } from "svelte";
  import { Download, Ellipsis, LoaderCircle } from "@lucide/svelte";
  import { buttonVariants } from "@cinkbot/ui/button";
  import * as DropdownMenu from "@cinkbot/ui/dropdown-menu";

  let {
    view,
    organizationId,
    archived,
    search,
    searching,
    total,
    problem = $bindable(),
  }: {
    view: "customers" | "catalog";
    organizationId: string;
    archived: boolean;
    search: string;
    searching: boolean;
    total: number;
    problem: string;
  } = $props();

  let exporting = $state(false);
  const controller = new AbortController();
  onDestroy(() => controller.abort());

  async function download(format: "csv" | "excel") {
    if (exporting || searching || !total) return;
    const { signal } = controller;
    exporting = true;
    problem = "";
    const query = new URLSearchParams({
      business: organizationId,
      view,
      archived: String(archived),
      search,
      format,
    });
    const filename =
      "cinkbot-" +
      (view === "customers" ? "kontakty" : "cenik") +
      (archived ? "-archiv" : "") +
      ".csv";
    try {
      const response = await fetch("/directory.csv?" + query, { redirect: "error", signal });
      if (!response.ok) {
        problem = [413, 503].includes(response.status)
          ? "Pro export zúžte výběr pomocí vyhledávání."
          : "Soubor se nepodařilo stáhnout.";
        return;
      }
      const file = await response.blob();
      if (signal.aborted) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(file);
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    } catch {
      if (signal.aborted) return;
      problem = "Soubor se nepodařilo stáhnout. Zkontrolujte připojení.";
    } finally {
      exporting = false;
    }
  }
</script>

<DropdownMenu.Root>
  <DropdownMenu.Trigger
    class={buttonVariants({ variant: "outline", size: "icon", class: "max-md:size-11" })}
    disabled={exporting || searching || !total}
    title={!searching && !total ? "Ve výběru nejsou žádné záznamy k exportu." : undefined}
    aria-busy={exporting}
    aria-label={view === "customers" ? "Export kontaktů" : "Export ceníku"}
  >
    {#if exporting}<LoaderCircle class="animate-spin motion-reduce:animate-none" />{:else}<Download
        class="sm:hidden"
      /><Ellipsis class="max-sm:hidden" />{/if}
  </DropdownMenu.Trigger>
  <DropdownMenu.Content align="start" class="w-56">
    <DropdownMenu.Group>
      <DropdownMenu.Label>Export výběru ({total})</DropdownMenu.Label>
      <DropdownMenu.Item class="max-md:min-h-11" onSelect={() => download("csv")}>
        <Download />Stáhnout CSV
      </DropdownMenu.Item>
      <DropdownMenu.Item class="max-md:min-h-11" onSelect={() => download("excel")}>
        <Download />Stáhnout pro Excel
      </DropdownMenu.Item>
    </DropdownMenu.Group>
  </DropdownMenu.Content>
</DropdownMenu.Root>
