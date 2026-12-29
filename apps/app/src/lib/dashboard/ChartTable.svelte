<script lang="ts">
  import type { Snippet } from "svelte";
  import { ChevronDown } from "@lucide/svelte";

  let { children }: { children: Snippet } = $props();
</script>

<details
  class="group/table min-w-0 max-sm:[&_td]:px-1 max-sm:[&_th]:px-1 max-sm:[&_tr>:first-child]:pl-0 max-sm:[&_tr>:last-child]:pr-0"
>
  <summary
    class="flex w-fit cursor-pointer list-none items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground max-md:-my-2 max-md:min-h-11 [&::-webkit-details-marker]:hidden"
  >
    <ChevronDown class="size-4 group-open/table:rotate-180" />
    <span class="group-open/table:hidden">Zobrazit čísla v tabulce</span>
    <span class="hidden group-open/table:inline">Skrýt tabulku</span>
  </summary>
  {@render children()}
</details>
