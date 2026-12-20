<script lang="ts">
  import type { Snippet } from "svelte";
  import { Download, LoaderCircle } from "@lucide/svelte";
  import { invoiceDownloadHref, openPdf } from "./print.ts";

  let {
    path,
    version,
    class: className,
    children,
  }: {
    path: string;
    version: number;
    class: string;
    children: Snippet;
  } = $props();

  const href = $derived(invoiceDownloadHref(path, version));
  let busy = $state(false);
  let problem = $state<string>();

  async function download(event: MouseEvent) {
    // Keep the original URL available for copying and browser shortcuts.
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (busy) return;
    busy = true;
    problem = undefined;
    try {
      problem = await openPdf(href, true);
    } finally {
      busy = false;
    }
  }
</script>

<a {href} class={className} download title="Stáhnout PDF" onclick={download} aria-busy={busy}>
  {#if busy}
    <LoaderCircle class="animate-spin motion-reduce:animate-none" />
  {:else}
    <Download />
  {/if}
  {@render children()}
</a>
{#if problem}
  <p role="alert" class="text-destructive col-span-full min-w-0 basis-full text-sm wrap-anywhere">
    {problem}
  </p>
{/if}
