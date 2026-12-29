<script lang="ts">
  import { onMount } from "svelte";
  import { beforeNavigate, goto } from "$app/navigation";
  import { Button } from "@cinkbot/ui/button";
  import * as AlertDialog from "@cinkbot/ui/alert-dialog";
  import { getWorkspace } from "../workspace.ts";

  let {
    dirty,
    pending,
    busy = false,
    description = "Máte neuložené změny. Pokud odejdete, přijdete o ně.",
    ondiscard,
  }: {
    dirty: boolean;
    pending?: Promise<unknown> | null;
    busy?: boolean;
    description?: string;
    ondiscard?: () => void;
  } = $props();
  const workspace = getWorkspace();
  onMount(() => {
    workspace.canLeave = canLeave;
    return () => {
      if (workspace.canLeave === canLeave) delete workspace.canLeave;
      confirmLeave?.(false);
    };
  });
  let confirmLeave = $state<((discard: boolean) => void) | null>(null);
  let destination: URL | undefined;

  // The same guard protects link navigation and form-based profile switches or sign-out.
  async function canLeave() {
    if (busy || workspace.nestedEditorOpen) return false;
    if (pending) await pending;
    if (!dirty) return true;
    if (confirmLeave) return false;
    return new Promise<boolean>((resolve) => {
      confirmLeave = (discard) => {
        confirmLeave = null;
        if (discard) ondiscard?.();
        resolve(discard);
      };
    });
  }

  beforeNavigate((navigation) => {
    // Inside the app, Back dismisses a nested editor before leaving this page.
    if (workspace.nestedEditorOpen && !navigation.willUnload) return;
    if (!dirty && !pending && !busy) return;
    // Programmatic section changes keep the same form mounted, just like anchor links.
    const from = navigation.from?.url;
    const to = navigation.to?.url;
    if (
      navigation.type === "goto" &&
      !navigation.willUnload &&
      from &&
      to &&
      from.hash !== to.hash &&
      from.origin === to.origin &&
      from.pathname === to.pathname &&
      from.search === to.search
    )
      return;
    if (destination && navigation.to?.url.href === destination.href) return;
    navigation.cancel();
    const url = navigation.to?.url;
    if (navigation.willUnload || !url) return;
    void canLeave().then(async (proceed) => {
      if (!proceed) return;
      destination = url;
      try {
        await goto(url);
      } finally {
        destination = undefined;
      }
    });
  });
</script>

<AlertDialog.Root
  open={!!confirmLeave}
  onOpenChange={(open) => {
    if (!open) confirmLeave?.(false);
  }}
>
  <AlertDialog.Content class="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto">
    <AlertDialog.Header>
      <AlertDialog.Title>Odejít bez uložení?</AlertDialog.Title>
      <AlertDialog.Description>{description}</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel class="max-md:h-11">Zůstat</AlertDialog.Cancel>
      <Button variant="destructive" class="max-md:h-11" onclick={() => confirmLeave?.(true)}>
        Zahodit změny
      </Button>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
