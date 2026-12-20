<script lang="ts">
  import { Skeleton } from "@cinkbot/ui/skeleton";
</script>

<div
  role="status"
  class="min-h-72 overflow-hidden rounded-xl border transition-opacity delay-150 duration-100 starting:opacity-0"
>
  <span class="sr-only">Načítám seznam…</span>
  <div aria-hidden="true" class="divide-y">
    {#each [37, 58, 45, 50, 33] as width}
      <div class="flex h-14 items-center justify-between gap-6 px-4">
        <Skeleton class="h-4 motion-reduce:animate-none" style={"width: " + width + "%"} />
        <Skeleton class="h-4 w-16 motion-reduce:animate-none" />
      </div>
    {/each}
  </div>
</div>
