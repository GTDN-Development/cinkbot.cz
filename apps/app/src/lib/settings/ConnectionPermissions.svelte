<script lang="ts">
  import { missingReadScope } from "@cinkbot/core/scope-pairs";
  import { SlidersHorizontal, X } from "@lucide/svelte";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Dialog from "@cinkbot/ui/dialog";
  import { labels, type Scope, type connectionAccess } from "../integration-permissions.ts";
  import { updateConnection } from "../integrations.remote.ts";
  import PermissionPicker from "../components/PermissionPicker.svelte";

  let {
    disabled,
    grant,
    organizationId,
    detail,
    access,
    mcp,
    onsaved,
  }: {
    disabled: boolean;
    grant: { id: string; version: number; name: string; activeScopes: string[] };
    organizationId: string;
    detail: string;
    access: ReturnType<typeof connectionAccess>;
    mcp: boolean;
    onsaved: (name: string, mcp: boolean) => Promise<void>;
  } = $props();

  let trigger = $state<HTMLButtonElement | null>(null);
  let open = $state(false);
  let saving = $state(false);
  let problem = $state("");
  let enabled = $state<Partial<Record<Scope, boolean>>>({});
  let version = $state(0);
  let originalOptions = $state("");
  const editable = $derived(access.editable);
  const title = $derived(editable.length ? "Upravit oprávnění" : "Zobrazit oprávnění");
  const stale = $derived(grant.version !== version || editable.join() !== originalOptions);
  const selected = $derived(editable.filter((scope) => enabled[scope]));
  const changed = $derived(
    editable.some((scope) => !!enabled[scope] !== grant.activeScopes.includes(scope))
  );
  const invalid = $derived(!selected.length || !!missingReadScope(selected));

  function toggle(next: boolean) {
    if (saving) return;
    if (next) {
      // A refetch on focus must never silently replace the reviewed version.
      version = grant.version;
      originalOptions = editable.join();
      enabled = Object.fromEntries(grant.activeScopes.map((scope) => [scope, true]));
      problem = "";
    }
    open = next;
  }

  async function save() {
    if (saving || stale || !changed || invalid) return;
    saving = true;
    problem = "";
    try {
      const result = await updateConnection({
        organizationId,
        grantId: grant.id,
        version,
        scopes: selected,
      });
      if (result.ok) {
        open = false;
        await onsaved(grant.name, mcp);
      } else {
        problem =
          result.reason === "conflict" || result.reason === "not_found"
            ? "Propojení se mezitím změnilo. Obnovte stránku a zkontrolujte výběr."
            : "Tato oprávnění nelze uložit. Zkontrolujte svůj výběr a roli.";
      }
    } catch {
      problem = "Uložení se nepodařilo ověřit. Obnovte stránku.";
    } finally {
      saving = false;
    }
  }
</script>

<Dialog.Root bind:open={() => open, toggle}>
  <Dialog.Trigger
    bind:ref={trigger}
    {disabled}
    class={buttonVariants({
      variant: "ghost",
      size: "sm",
      class:
        "@max-[32rem]/grant:border-border max-md:h-11 @max-[32rem]/grant:grow @max-[32rem]/grant:shadow-xs",
    })}
    aria-label={title + " " + grant.name + " · " + detail}
    {title}
  >
    <SlidersHorizontal /><span class="@min-[32rem]/grant:sr-only @min-[40rem]/grant:not-sr-only">
      Oprávnění
    </span>
  </Dialog.Trigger>
  <Dialog.Content
    showCloseButton={false}
    onCloseAutoFocus={(event) => {
      event.preventDefault();
      trigger?.focus({ preventScroll: true });
    }}
    class="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-0 wrap-anywhere max-sm:h-dvh max-sm:max-h-dvh max-sm:max-w-full max-sm:rounded-none sm:max-w-xl [@media(max-height:30rem)]:block [@media(max-height:30rem)]:overflow-y-auto"
  >
    <Dialog.Header class="gap-1 border-b px-4 py-4 pr-14 text-left sm:pl-5">
      <Dialog.Title>Oprávnění aplikace {grant.name}</Dialog.Title>
      <Dialog.Description>{detail}</Dialog.Description>
    </Dialog.Header>
    <Dialog.Close
      disabled={saving}
      class={buttonVariants({
        variant: "ghost",
        size: "icon-sm",
        class: "absolute top-3 right-3 max-md:size-11",
      })}
    >
      <X /><span class="sr-only">Zavřít</span>
    </Dialog.Close>
    <div class="grid min-w-0 content-start gap-4 overflow-y-auto overscroll-contain p-4 sm:p-5">
      {#if access.restricted.length}
        <div class="grid gap-1">
          <h3 class="font-semibold">
            {access.disabled ? "Aplikace je zakázaná" : "Omezeno vaší rolí"}
          </h3>
          <p class="text-muted-foreground">
            Tato oprávnění jste udělili, ale aplikace je teď nemůže použít.
          </p>
          {#if access.needsReconnect}
            <p class="text-muted-foreground">
              Aby aplikace mohla dál obnovovat přístup na pozadí, připojte ji znovu s oprávněními
              pro svou současnou roli.
            </p>
          {/if}
          <ul class="list-disc space-y-1 pl-4 marker:text-muted-foreground">
            {#each access.restricted as scope (scope)}
              <li>{labels[scope]}</li>
            {/each}
          </ul>
        </div>
      {/if}
      {#if editable.length}
        <PermissionPicker
          scopes={editable}
          available={editable}
          bind:enabled
          disabled={saving || stale}
          {mcp}
        />
        <div class="grid gap-1 text-[13px] text-muted-foreground">
          {#if grant.activeScopes.includes("offline_access") && !access.needsReconnect}
            <p>
              <span class="font-medium text-foreground">Přístup na pozadí</span> · {labels.offline_access}
            </p>
          {/if}
          <p>
            Schválené činnosti můžete kdykoli vypnout a zapnout. Pro další oprávnění nebo změnu
            přístupu na pozadí je potřeba nový souhlas při připojení.
          </p>
        </div>
      {/if}
    </div>
    {#if editable.length}
      <div
        class="grid gap-2 border-t px-4 py-3 pb-[max(.75rem,env(safe-area-inset-bottom))] sm:px-5"
      >
        {#if stale && !saving}
          <p role="alert" class="text-destructive">
            Oprávnění se změnila. Zavřete dialog a znovu ho otevřete.
          </p>
        {:else if problem}
          <p role="alert" class="text-destructive">{problem}</p>
        {:else if !selected.length}
          <p role="status">
            Vyberte alespoň jednu činnost. Celé propojení můžete zrušit volbou Odebrat přístup.
          </p>
        {/if}
        <div class="flex flex-wrap justify-end gap-2">
          <Dialog.Close
            disabled={saving}
            class={buttonVariants({ variant: "outline", class: "max-md:h-11" })}
          >
            Zrušit
          </Dialog.Close>
          <Button
            class="max-md:h-11 max-sm:grow"
            disabled={saving || stale || invalid || !changed}
            onclick={save}
          >
            {saving ? "Ukládám…" : "Uložit změny"}
          </Button>
        </div>
      </div>
    {/if}
  </Dialog.Content>
</Dialog.Root>
