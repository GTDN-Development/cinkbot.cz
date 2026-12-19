<script lang="ts">
  import { ArrowRight, LoaderCircle, Search } from "@lucide/svelte";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Dialog from "@cinkbot/ui/dialog";
  import { lookupSupplier } from "../ares.remote.ts";
  import type { SupplierEditor } from "./editor.svelte.ts";

  let { editor }: { editor: SupplierEditor } = $props();

  type Result = Awaited<ReturnType<typeof lookupSupplier>>;
  const fields = [
    ["name", "Jméno nebo název"],
    ["street", "Ulice a číslo"],
    ["postalCode", "PSČ"],
    ["city", "Obec"],
    ["dic", "DIČ"],
  ] as const;

  const organizationId = $derived(editor.draft.organizationId);
  const ico = $derived(editor.draft.ico);
  // A new IČO or profile invalidates even a request that later resolves out of order.
  const target = $derived({ organizationId, ico });
  let attempt = $state.raw<{ target: typeof target; result?: Result }>();
  const current = $derived(attempt?.target === target ? attempt : undefined);
  const pending = $derived(current !== undefined && !current.result);
  const enabled = $derived(/^\d{8}$/.test(ico) && !pending);
  const supplier = $derived(current?.result?.status === "found" ? current.result : null);
  const changes = $derived.by(() => {
    if (!supplier) return [];
    return fields.flatMap(([key, label]) => {
      const before = editor.draft[key];
      const after = supplier[key];
      return after && after !== before ? [{ key, label, before, after }] : [];
    });
  });
  const message = $derived(
    current?.result?.status === "not_found"
      ? "V ARESu jsme toto IČO nenašli. Zkontrolujte ho nebo vyplňte údaje ručně."
      : current?.result?.status === "unavailable"
        ? "Údaje z ARESu se nepodařilo načíst. Zkuste to znovu nebo je vyplňte ručně."
        : ""
  );
  let open = $state(false);
  let trigger = $state<HTMLElement | null>(null);

  async function lookup() {
    if (!enabled) return;
    const input = target;
    attempt = { target: input };
    let result: Result;
    try {
      const query = lookupSupplier(input);
      await query.refresh();
      result = await query;
    } catch {
      result = { status: "unavailable" };
    }
    if (input !== target) return;
    if (result.status === "found" && result.ico !== ico) result = { status: "unavailable" };
    attempt = { target: input, result };
    open = result.status === "found";
  }

  function apply() {
    if (!supplier || supplier.ico !== editor.draft.ico) return;
    for (const { key, after } of changes) editor.draft[key] = after;
    open = false;
  }
</script>

<Button
  bind:ref={trigger}
  type="button"
  variant="outline"
  class="max-md:h-11 noscript:hidden"
  aria-haspopup="dialog"
  aria-busy={pending}
  disabled={!enabled}
  onclick={lookup}
>
  {#if pending}
    <LoaderCircle aria-hidden="true" class="animate-spin motion-reduce:animate-none" />
  {:else}
    <Search aria-hidden="true" />
  {/if}
  Načíst z ARESu
</Button>
<p aria-live="polite" class={message ? "text-destructive basis-full text-sm" : "sr-only"}>
  {pending ? "Vyhledávám údaje v ARESu…" : message}
</p>

{#if supplier}
  <Dialog.Root bind:open>
    <Dialog.Content
      showCloseButton={false}
      class="max-h-[calc(100dvh-2rem)] overflow-y-auto wrap-anywhere"
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        trigger?.focus();
      }}
    >
      <Dialog.Header>
        <Dialog.Title>Údaje z ARESu</Dialog.Title>
        <Dialog.Description>{supplier.name} · IČO {supplier.ico}</Dialog.Description>
      </Dialog.Header>
      {#if changes.length}
        <dl class="grid gap-3">
          {#each changes as change (change.key)}
            <div>
              <dt class="text-xs text-muted-foreground">{change.label}</dt>
              <dd class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                {#if change.before}
                  <span class="sr-only">Původně</span>
                  <s class="text-muted-foreground">{change.before}</s>
                  <ArrowRight class="size-4 text-muted-foreground" aria-hidden="true" />
                {/if}
                <span class="sr-only">Nově</span>
                <span class="font-medium">{change.after}</span>
              </dd>
            </div>
          {/each}
        </dl>
      {:else}
        <p>Údaje v profilu se shodují s údaji z ARESu.</p>
      {/if}
      <Dialog.Footer>
        <Dialog.Close class={buttonVariants({ variant: "outline" })}>
          {changes.length ? "Zrušit" : "Zavřít"}
        </Dialog.Close>
        {#if changes.length}
          <Button type="button" onclick={apply}>Použít údaje</Button>
        {/if}
      </Dialog.Footer>
    </Dialog.Content>
  </Dialog.Root>
{/if}
