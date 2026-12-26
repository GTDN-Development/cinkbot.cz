<script lang="ts">
  import { untrack } from "svelte";
  import UnsavedChanges from "../components/UnsavedChanges.svelte";
  import { CircleAlert } from "@lucide/svelte";
  import { Button } from "@cinkbot/ui/button";
  import * as Alert from "@cinkbot/ui/alert";
  import type { SupplierSettings } from "@cinkbot/core/supplier";
  import type { SupplierView } from "../navigation.ts";
  import type { WorkspaceData } from "../workspace.ts";
  import { saveErrors } from "../supplier-form.ts";
  import { SupplierEditor } from "./editor.svelte.ts";
  import ProfileSetup from "./ProfileSetup.svelte";
  import BulkCorrections from "./BulkCorrections.svelte";
  import SupplierForm from "./SupplierForm.svelte";

  let {
    data,
    form,
    view,
  }: {
    data: Pick<WorkspaceData, "profile" | "user" | "testTransactions"> & {
      settings: SupplierSettings;
      year: number;
      fromAddress: string;
      saved: boolean;
    };
    form: { draft?: SupplierSettings; address?: string } | null;
    view: SupplierView | "setup";
  } = $props();
  const editor = untrack(() => {
    // A suggested address is part of the untouched form. Skipping setup must not save it.
    const initial =
      view === "setup" && data.settings.version === 0 && !data.settings.email
        ? { ...data.settings, email: data.user.email }
        : data.settings;
    return new SupplierEditor(
      initial,
      form?.draft,
      view === "supplier" ? () => ({ ...data.profile, userId: data.user.id }) : undefined,
      form?.address
    );
  });
</script>

{#if editor.problem}
  <Alert.Root
    variant="destructive"
    tabindex={-1}
    data-save-error
    class="sticky top-[calc(var(--settings-offset,var(--header-height,4rem))+.5rem)] z-6 shadow-sm"
  >
    <CircleAlert /><Alert.Title>Neuložené změny</Alert.Title>
    <Alert.Description>
      {saveErrors[editor.problem]}
      {#if editor.retryable}
        <p>Vaše úpravy zůstaly ve formuláři.</p>
      {:else if editor.problem !== "invalid_logo"}
        <div class="mt-2 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            class="max-md:h-11"
            variant="outline"
            onclick={() => {
              editor.discard();
              location.reload();
            }}
          >
            Načíst znovu
          </Button>
          <span>Novým načtením zahodíte neuložené změny.</span>
        </div>
      {/if}
    </Alert.Description>
  </Alert.Root>
{/if}
{#if data.saved}<p role="status" class="hidden [@media(scripting:none)]:block">
    Změny byly uloženy.
  </p>{/if}
{#if view === "setup"}
  <ProfileSetup {editor} slug={data.profile.slug} />
{:else}
  <SupplierForm
    {editor}
    {view}
    year={data.year}
    fromAddress={data.fromAddress}
    slug={data.profile.slug}
    testTransactions={data.testTransactions}
  />
{/if}

{#if view === "supplier"}
  <BulkCorrections
    settings={editor.draft}
    slug={data.profile.slug}
    disabled={editor.dirty || !!editor.pending || !!editor.problem}
  />
{/if}
<UnsavedChanges dirty={editor.dirty} pending={editor.pending} ondiscard={() => editor.discard()} />
