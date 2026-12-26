<script lang="ts">
  import { onMount, tick } from "svelte";
  import { LoaderCircle, Pencil, Plus } from "@lucide/svelte";
  import type { Invoice } from "@cinkbot/core/invoice";
  import { Button } from "@cinkbot/ui/button";
  import * as Card from "@cinkbot/ui/card";
  import { Textarea } from "@cinkbot/ui/textarea";
  import UnsavedChanges from "../components/UnsavedChanges.svelte";
  import { getInvoiceNotes, saveNote } from "../invoices.remote.ts";

  let { invoice }: { invoice: Invoice } = $props();
  const key = $derived({ organizationId: invoice.organizationId, id: invoice.id });
  const notes = $derived(getInvoiceNotes(key));
  const time = new Intl.DateTimeFormat("cs-CZ", {
    timeZone: "Europe/Prague",
    dateStyle: "medium",
    timeStyle: "short",
  });
  let input = $state<HTMLTextAreaElement | null>(null);
  let trigger: HTMLElement;
  type Entry = { id: string; version: number; text: string };
  let editor = $state<Entry>();
  let original = $state("");
  let saving = $state.raw<Promise<void> | null>(null);
  const pending = $derived(!!saving);
  let problem = $state("");

  function reload() {
    return notes.refresh().catch(() => {
      // The list shows a retry button on error.
    });
  }

  onMount(() => {
    if (notes.ready) void reload();
    const refresh = () => {
      if (!pending && !notes.loading) void reload();
    };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  });

  async function start(button: HTMLElement, note?: Entry) {
    trigger = button;
    problem = "";
    original = note?.text ?? "";
    editor = { id: note?.id ?? crypto.randomUUID(), version: note?.version ?? 0, text: original };
    await tick();
    input?.focus();
  }

  async function close() {
    editor = undefined;
    problem = "";
    await tick();
    trigger?.focus({ preventScroll: true });
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (pending || !editor || !editor.text.trim()) return;
    saving = persist(editor).finally(() => {
      saving = null;
    });
  }

  async function persist(entry: Entry) {
    problem = "";
    try {
      const result = await saveNote({
        ...key,
        noteId: entry.id,
        text: entry.text.trim(),
        version: entry.version,
      });
      if (!result.ok) {
        problem =
          result.reason === "conflict"
            ? "Poznámka se mezitím změnila. Uloženou verzi najdete níže. Zkopírujte si text a otevřete úpravu znovu."
            : "Poznámku nelze uložit. Zkontrolujte obsah a svůj přístup k dokladu.";
      }
      await reload();
      if (result.ok) await close();
    } catch {
      problem =
        "Uložení se nepodařilo ověřit. Zkontrolujte připojení a zkuste poznámku uložit znovu.";
    }
  }
</script>

<Card.Root size="sm" role="region" aria-labelledby="notes-title" class="min-w-0 print:hidden">
  <Card.Header>
    <div class="flex flex-wrap items-center justify-between gap-2">
      <Card.Title class="flex items-center gap-1.5">
        <h2 id="notes-title">Interní poznámky</h2>
        {#if !notes.ready && !notes.error}
          <span role="status" class="noscript:hidden">
            <LoaderCircle class="size-3.5 animate-spin motion-reduce:animate-none" />
            <span class="sr-only">Načítám poznámky…</span>
          </span>
        {/if}
      </Card.Title>
      <Button
        size="sm"
        variant="outline"
        class="max-md:h-11 noscript:hidden"
        disabled={!!editor}
        onclick={(event) => start(event.currentTarget)}
      >
        <Plus />Přidat poznámku
      </Button>
    </div>
    <Card.Description>
      Poznámky vidí členové týmu. Do PDF, e-mailů ani exportů se nepřidávají.
      <noscript>Pro načtení poznámek zapněte JavaScript.</noscript>
    </Card.Description>
  </Card.Header>
  {#if editor || notes.error || (notes.ready && notes.current.items.length)}
    <Card.Content class="grid min-w-0 gap-3 wrap-anywhere" aria-busy={pending}>
      {#if editor}
        <form class="grid min-w-0 gap-2" onsubmit={submit}>
          <label for="internal-note" class="font-medium">
            {editor.version ? "Upravit poznámku" : "Nová interní poznámka"}
          </label>
          <Textarea
            id="internal-note"
            bind:ref={input}
            bind:value={editor.text}
            class="max-h-60 min-h-24"
            maxlength={2000}
            required
            readonly={pending}
          />
          {#if problem}<p role="alert" class="text-destructive text-sm">{problem}</p>{/if}
          <div class="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              class="max-md:h-11"
              variant="outline"
              disabled={pending}
              onclick={close}
            >
              Zrušit
            </Button>
            <Button type="submit" class="max-md:h-11" disabled={pending || !editor.text.trim()}>
              {#if pending}<LoaderCircle class="animate-spin motion-reduce:animate-none" />{/if}
              Uložit poznámku
            </Button>
          </div>
        </form>
      {/if}
      {#if notes.error}
        <div role="alert" class="text-destructive flex flex-wrap items-center gap-2 text-sm">
          Poznámky se nepodařilo načíst.
          <Button
            size="sm"
            variant="outline"
            class="max-md:h-11"
            disabled={notes.loading}
            onclick={reload}
          >
            Načíst znovu
          </Button>
        </div>
      {:else if notes.ready && notes.current.items.length}
        <ul class="grid min-w-0 divide-y">
          {#each notes.current.items as item (item.id)}
            <li class="min-w-0 py-3 first:pt-0 last:pb-0">
              <div class="flex flex-wrap items-center justify-between gap-1">
                <p class="text-[13px] text-muted-foreground">
                  <strong class="font-medium text-foreground">{item.author}</strong>
                  · <time datetime={item.createdAt}>{time.format(new Date(item.createdAt))}</time>
                  {#if item.version > 1}
                    · upraveno <time datetime={item.updatedAt}>
                      {time.format(new Date(item.updatedAt))}
                    </time>
                  {/if}
                </p>
                {#if item.own}
                  <Button
                    size="sm"
                    variant="ghost"
                    class="gap-1 text-[13px] max-md:h-11 noscript:hidden"
                    disabled={!!editor}
                    onclick={(event) => start(event.currentTarget, item)}
                  >
                    <Pencil />Upravit poznámku
                  </Button>
                {/if}
              </div>
              <p class="mt-1 whitespace-pre-wrap">{item.text}</p>
            </li>
          {/each}
        </ul>
      {/if}
    </Card.Content>
  {/if}
</Card.Root>

<UnsavedChanges
  dirty={!!editor && editor.text !== original}
  pending={saving}
  ondiscard={() => (editor = undefined)}
/>
