<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { beforeNavigate, goto } from "$app/navigation";
  import { CircleAlert } from "@lucide/svelte";
  import { Button } from "@cinkbot/ui/button";
  import * as Alert from "@cinkbot/ui/alert";
  import * as AlertDialog from "@cinkbot/ui/alert-dialog";
  import type { SupplierSettings } from "@cinkbot/core/supplier";
  import { saveErrors } from "../supplier-form.ts";
  import { getWorkspace } from "../workspace.ts";
  import { SupplierEditor } from "./editor.svelte.ts";
  import ProfileSetup from "./ProfileSetup.svelte";
  import SupplierForm from "./SupplierForm.svelte";

  let {
    data,
    form,
    view,
  }: {
    data: { settings: SupplierSettings; year: number; saved: boolean; profile: { slug: string } };
    form: { draft?: SupplierSettings } | null;
    view: "supplier" | "appearance" | "bank" | "setup";
  } = $props();
  const workspace = getWorkspace();
  const editor = untrack(() => new SupplierEditor(data.settings, form?.draft));
  onMount(() => {
    workspace.canLeave = canLeave;
    return () => {
      delete workspace.canLeave;
    };
  });
  let confirmLeave = $state<((discard: boolean) => void) | null>(null);

  // The same guard protects link navigation and form-based profile switches or sign-out.
  async function canLeave() {
    if (editor.pending) await editor.pending;
    if (!editor.dirty) return true;
    if (confirmLeave) return false;
    return new Promise<boolean>((resolve) => {
      confirmLeave = (discard) => {
        confirmLeave = null;
        if (discard) editor.discard();
        resolve(discard);
      };
    });
  }

  beforeNavigate((navigation) => {
    if (!editor.dirty && !editor.pending) return;
    navigation.cancel();
    const url = navigation.to?.url;
    if (navigation.willUnload || !url) return;
    void canLeave().then((proceed) => {
      if (proceed) void goto(url);
    });
  });
</script>

{#if editor.problem}
  <Alert.Root
    variant="destructive"
    tabindex={-1}
    data-save-error
    class="sticky top-[calc(var(--header-height,4rem)+.5rem)] z-10 shadow-sm"
  >
    <CircleAlert /><Alert.Title>Neuložené změny</Alert.Title>
    <Alert.Description>
      {saveErrors[editor.problem]}
      <div class="mt-2 flex gap-2">
        <Button
          size="sm"
          variant="outline"
          onclick={() => {
            editor.discard();
            location.reload();
          }}
        >
          Načíst znovu
        </Button>
      </div>
    </Alert.Description>
  </Alert.Root>
{/if}
{#if data.saved}<p role="status" class="hidden [@media(scripting:none)]:block">
    Změny byly uloženy.
  </p>{/if}
{#if view === "setup"}
  <ProfileSetup {editor} slug={data.profile.slug} />
{:else}
  <SupplierForm {editor} {view} year={data.year} slug={data.profile.slug} />
{/if}

<AlertDialog.Root
  open={!!confirmLeave}
  onOpenChange={(open) => {
    if (!open) confirmLeave?.(false);
  }}
>
  <AlertDialog.Content class="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto">
    <AlertDialog.Header>
      <AlertDialog.Title>Odejít bez uložení?</AlertDialog.Title>
      <AlertDialog.Description>
        Máte neuložené změny. Pokud odejdete, přijdete o ně.
      </AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel class="max-md:h-11">Zůstat</AlertDialog.Cancel>
      <Button variant="destructive" class="max-md:h-11" onclick={() => confirmLeave?.(true)}>
        Zahodit změny
      </Button>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
