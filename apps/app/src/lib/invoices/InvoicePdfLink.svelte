<script lang="ts">
  import type { Snippet } from "svelte";
  import { FileText, LoaderCircle, Paperclip } from "@lucide/svelte";
  import { openPdf } from "./print.ts";

  let {
    href,
    class: className,
    attachment = false,
    children,
  }: {
    href: string;
    class: string;
    attachment?: boolean;
    children: Snippet;
  } = $props();

  let busy = $state(false);
  let problem = $state<string>();

  async function preview(event: MouseEvent) {
    // Keep the original URL available for copying and browser shortcuts.
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (busy) return;
    busy = true;
    problem = undefined;
    try {
      problem = await openPdf(href);
    } finally {
      busy = false;
    }
  }
</script>

<a {href} class={className} target="_blank" rel="noopener" onclick={preview} aria-busy={busy}>
  {#if busy}
    <LoaderCircle class="animate-spin motion-reduce:animate-none" />
  {:else if attachment}
    <Paperclip />
  {:else}
    <FileText />
  {/if}
  {@render children()}
</a>
{#if problem}
  <p role="alert" class="text-destructive col-span-full min-w-0 basis-full text-sm wrap-anywhere">
    {problem}
  </p>
{/if}
