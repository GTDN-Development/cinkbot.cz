<script lang="ts" generics="T extends object">
  import { tick, type Snippet } from "svelte";
  import { beforeNavigate, goto } from "$app/navigation";
  import { CircleAlert, LoaderCircle, X } from "@lucide/svelte";
  import * as Alert from "@cinkbot/ui/alert";
  import * as AlertDialog from "@cinkbot/ui/alert-dialog";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Dialog from "@cinkbot/ui/dialog";
  import * as Sheet from "@cinkbot/ui/sheet";
  import type { Review } from "./changes.ts";
  import ReviewDialog from "./ReviewDialog.svelte";

  const errors = {
    invalid_input: "Zkontrolujte zadané údaje.",
    duplicate: "Klient s tímto IČO už v adresáři je. Podívejte se také do archivu.",
    conflict: "Údaje mezitím někdo změnil. Před uložením je porovnejte.",
    not_found: "Záznam už není dostupný. Po zavření okna se seznam obnoví.",
    access_denied: "K úpravám v tomto profilu nemáte oprávnění.",
    rate_limited: "Příliš mnoho požadavků. Zkuste to později.",
    network: "Nepodařilo se ověřit uložení. Zkontrolujte připojení a obsah seznamu.",
  };
  type Result = { ok: true; record: T } | { ok: false; reason: keyof typeof errors };
  let {
    title,
    description,
    submitLabel,
    wide = false,
    sheet = false,
    dirty,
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
    wide?: boolean;
    sheet?: boolean;
    dirty: boolean;
    save: () => PromiseLike<Result> | undefined;
    compare: () => Promise<Review | null>;
    onsaved: (record: T) => void;
    onclose: () => void;
    onrefresh?: () => void;
    children: Snippet;
  } = $props();

  const Surface = $derived(sheet ? Sheet : Dialog);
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

  // The keyboard can shrink the dialog after focus has already moved.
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

  beforeNavigate((navigation) => {
    if (!open || (!dirty && !saving)) return;
    navigation.cancel();
    if (navigation.willUnload || saving) return;
    destination = navigation.to?.url;
    confirmDiscard = true;
  });

  function dismiss(event: Event) {
    if (saving || dirty) event.preventDefault();
    if (!saving && dirty) confirmDiscard = true;
  }

  function finish(visible: boolean) {
    if (visible) return;
    if (saved) return onsaved(saved);
    if (stale || reviewed) onrefresh?.();
    onclose();
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (saving || stale || !open) return;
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

<Surface.Root bind:open onOpenChangeComplete={finish}>
  <Surface.Content
    showCloseButton={false}
    class={sheet
      ? "gap-0 overflow-hidden data-[side=right]:h-dvh data-[side=right]:w-full data-[side=right]:sm:max-w-[30rem]"
      : [
          "max-h-[calc(100dvh-2rem)] grid-rows-[minmax(0,1fr)] gap-0 overflow-hidden p-0",
          wide && "max-sm:h-dvh max-sm:max-h-dvh max-sm:max-w-full max-sm:rounded-none sm:max-w-xl",
        ]}
    onEscapeKeydown={dismiss}
    onInteractOutside={dismiss}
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
        class="relative min-w-0 scroll-py-4 overflow-y-auto p-4 sm:p-6"
      >
        <Surface.Header class="mb-5 p-0 pr-8">
          <Surface.Title class="text-lg font-semibold">{title}</Surface.Title>
          <Surface.Description>{description}</Surface.Description>
        </Surface.Header>
        <fieldset class="min-w-0" disabled={saving}>
          {@render children()}
        </fieldset>
        <Button
          variant="ghost"
          size="icon-sm"
          class="absolute top-3 right-3 max-md:size-10"
          aria-label="Zavřít"
          disabled={saving}
          onclick={() => (dirty ? (confirmDiscard = true) : (open = false))}
        >
          <X />
        </Button>
      </div>
      <div class="grid gap-3 border-t p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">
        {#if problem}
          <Alert.Root variant="destructive">
            <CircleAlert /><Alert.Description>{errors[problem]}</Alert.Description>
          </Alert.Root>
        {/if}
        <Surface.Footer
          class={sheet
            ? "flex-row justify-end p-0"
            : problem === "conflict"
              ? "sm:justify-end"
              : "flex-row justify-end"}
        >
          <Surface.Close
            onclick={(event) => {
              if (!stale) dismiss(event);
            }}
            disabled={saving}
            class={buttonVariants({ variant: "outline", class: "max-md:h-11" })}
          >
            {stale ? "Zavřít a obnovit seznam" : "Zrušit"}
          </Surface.Close>
          {#if problem === "conflict"}
            <Button type="button" class="max-md:h-11" onclick={() => (review = compare())}>
              Porovnat změny
            </Button>
          {:else if !stale}
            <Button type="submit" class="max-md:h-11" disabled={saving}>
              {#if saving}<LoaderCircle class="animate-spin motion-reduce:animate-none" />Ukládám…
              {:else}{submitLabel}{/if}
            </Button>
          {/if}
        </Surface.Footer>
      </div>
    </form>
  </Surface.Content>
  {#if review}
    <ReviewDialog
      request={review}
      retry={() => (review = compare())}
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
</Surface.Root>
