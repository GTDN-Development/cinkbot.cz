<script lang="ts" generics="T extends object">
  import { fitDialog } from "../components/viewport.ts";
  import { onMount, tick, type Snippet } from "svelte";
  import { beforeNavigate, goto } from "$app/navigation";
  import { CircleAlert, LoaderCircle, X } from "@lucide/svelte";
  import * as Alert from "@cinkbot/ui/alert";
  import * as AlertDialog from "@cinkbot/ui/alert-dialog";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Sheet from "@cinkbot/ui/sheet";
  import { compactLayout, getWorkspace } from "../workspace.ts";
  import type { Review } from "./changes.ts";
  import ReviewDialog from "./ReviewDialog.svelte";

  const errors = {
    invalid_input: "Zkontrolujte zadané údaje.",
    duplicate: "Toto IČO už je v kontaktech. Podívejte se také do archivu.",
    conflict: "Údaje mezitím někdo změnil. Před uložením je porovnejte.",
    not_found: "Záznam už není dostupný. Po zavření se údaje obnoví.",
    access_denied: "K úpravám v tomto profilu nemáte oprávnění.",
    rate_limited: "Příliš mnoho požadavků. Zkuste to později.",
    network: "Nepodařilo se ověřit uložení. Zkontrolujte připojení a obsah seznamu.",
  };
  type Result = { ok: true; record: T } | { ok: false; reason: keyof typeof errors };
  let {
    title,
    description,
    submitLabel,
    dirty,
    short = false,
    waiting = false,
    save,
    compare,
    onsaved,
    onclose,
    onrefresh,
    children,
  }: {
    title: string;
    description: string;
    submitLabel: string;
    dirty: boolean;
    short?: boolean;
    waiting?: boolean;
    save: () => PromiseLike<Result> | undefined;
    compare?: () => Promise<Review | null>;
    onsaved: (record: T) => void;
    onclose: () => void;
    onrefresh?: () => void;
    children: Snippet;
  } = $props();

  const phone = compactLayout("(width < 40rem)");
  const workspace = getWorkspace();
  let open = $state(true);
  let confirmDiscard = $state(false);
  let saving = $state(false);
  let problem = $state<keyof typeof errors | null>(null);
  let review = $state.raw<Promise<Review | null>>();
  let reviewed = $state(false);
  const stale = $derived(
    problem === "conflict" || problem === "not_found" || problem === "access_denied"
  );
  let saved: T | undefined;
  let form: HTMLFormElement;
  let destination: URL | undefined;

  function startReview() {
    review = compare?.();
  }

  // The keyboard can shrink the sheet after focus has already moved.
  function keepFieldVisible(body: HTMLElement) {
    const observer = new ResizeObserver(() => {
      const input = body.querySelector("input:focus, textarea:focus");
      if (!input) return;
      const field = input.closest('[data-slot="field"]');
      const target = field && field.clientHeight <= body.clientHeight ? field : input;
      target.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    observer.observe(body);
    return () => observer.disconnect();
  }

  // Creating a contact from an invoice puts one guarded form inside another.
  onMount(() => {
    if (!workspace.canLeave) return;
    workspace.nestedEditorOpen = true;
    return () => {
      delete workspace.nestedEditorOpen;
    };
  });

  beforeNavigate((navigation) => {
    if (workspace.nestedEditorOpen && !navigation.willUnload) {
      navigation.cancel();
      if (open) changeOpen(false);
      return;
    }
    if (!open || (!dirty && !saving)) return;
    navigation.cancel();
    if (navigation.willUnload || saving) return;
    destination = navigation.to?.url;
    confirmDiscard = true;
  });

  // Guard every dismissal, including Enter and Space on either close button.
  function changeOpen(value: boolean) {
    if (saving) return;
    if (!value && dirty) confirmDiscard = true;
    else open = value;
  }

  function finish(visible: boolean) {
    if (visible) return;
    if (saved) return onsaved(saved);
    if (stale || reviewed || problem === "network") onrefresh?.();
    onclose();
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    // Let the user keep editing while registry data is loading, but never submit the old values.
    if (waiting || saving || stale || !open) return;
    problem = null;
    try {
      const request = save();
      if (!request) {
        await tick();
        form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
        return;
      }
      saving = true;
      const result = await request;
      if (result.ok) {
        saved = result.record;
        open = false;
      } else {
        problem = result.reason;
      }
    } catch {
      problem = "network";
    } finally {
      saving = false;
    }
  }
</script>

<Sheet.Root bind:open={() => open, changeOpen} onOpenChangeComplete={finish}>
  <Sheet.Content
    {@attach fitDialog}
    side={short && phone.current ? "bottom" : "right"}
    showCloseButton={false}
    class="gap-0 overflow-hidden data-[side=bottom]:max-h-[92dvh] data-[side=bottom]:rounded-t-2xl data-[side=right]:h-dvh data-[side=right]:w-full data-[side=right]:sm:max-w-[30rem]"
  >
    <form
      bind:this={form}
      class="grid min-h-0 min-w-0 flex-1 grid-rows-[minmax(0,1fr)_auto]"
      method="POST"
      novalidate
      aria-busy={saving}
      onsubmit={submit}
    >
      <div
        {@attach keepFieldVisible}
        class="relative min-w-0 scroll-py-4 overflow-y-auto overscroll-contain p-4 sm:p-6"
      >
        <Sheet.Header class="mb-5 p-0 pr-10">
          <Sheet.Title class="text-lg font-semibold">{title}</Sheet.Title>
          <Sheet.Description>{description}</Sheet.Description>
        </Sheet.Header>
        <fieldset class="min-w-0" disabled={saving}>
          {@render children()}
        </fieldset>
        <Sheet.Close
          type="button"
          class={buttonVariants({
            variant: "ghost",
            size: "icon-sm",
            class: "absolute top-3 right-3 max-md:top-2 max-md:right-2 max-md:size-11",
          })}
          aria-label="Zavřít"
          disabled={saving}
        >
          <X />
        </Sheet.Close>
      </div>
      <Sheet.Footer class="border-t pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">
        {#if problem}
          <Alert.Root variant="destructive">
            <CircleAlert /><Alert.Description>
              {problem === "conflict" && !compare
                ? "Záznam už byl uložen. Zkontrolujte ho v seznamu a případné změny proveďte tam."
                : errors[problem]}
            </Alert.Description>
          </Alert.Root>
        {/if}
        <div
          class={[
            "flex flex-row-reverse flex-wrap gap-2",
            stale ? "max-sm:*:grow" : "max-sm:*:flex-1 max-sm:*:px-2",
          ]}
        >
          {#if problem === "conflict" && compare}
            <Button type="button" class="max-md:h-11" disabled={waiting} onclick={startReview}>
              Porovnat změny
            </Button>
          {:else if !stale}
            <Button
              type="submit"
              class="max-md:h-11"
              disabled={saving || waiting}
              aria-busy={saving || waiting}
            >
              {#if saving}<LoaderCircle class="animate-spin motion-reduce:animate-none" />Ukládám…
              {:else}{submitLabel}{/if}
            </Button>
          {/if}
          <Sheet.Close
            type="button"
            disabled={saving}
            class={buttonVariants({ variant: "outline", class: "max-md:h-11" })}
          >
            {stale ? "Zavřít a obnovit údaje" : "Zrušit"}
          </Sheet.Close>
        </div>
      </Sheet.Footer>
    </form>
  </Sheet.Content>
  {#if review && compare}
    <ReviewDialog
      request={review}
      retry={startReview}
      onclose={async (applied) => {
        review = undefined;
        if (!applied) return;
        problem = null;
        reviewed = true;
        await tick();
        form.querySelector<HTMLElement>('button[type="submit"]')?.focus();
      }}
    />
  {/if}
  <AlertDialog.Root
    bind:open={confirmDiscard}
    onOpenChange={(visible) => {
      if (!visible) destination = undefined;
    }}
  >
    <AlertDialog.Content class="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto">
      <AlertDialog.Header>
        <AlertDialog.Title>Zahodit změny?</AlertDialog.Title>
        <AlertDialog.Description>Při zavření přijdete o neuložené údaje.</AlertDialog.Description>
      </AlertDialog.Header>
      <AlertDialog.Footer>
        <AlertDialog.Cancel class="max-md:h-11">Pokračovat v úpravách</AlertDialog.Cancel>
        <AlertDialog.Action
          variant="destructive"
          class="max-md:h-11"
          onclick={() => {
            const target = destination;
            confirmDiscard = false;
            open = false;
            if (target) void goto(target);
          }}
        >
          Zahodit změny
        </AlertDialog.Action>
      </AlertDialog.Footer>
    </AlertDialog.Content>
  </AlertDialog.Root>
</Sheet.Root>
