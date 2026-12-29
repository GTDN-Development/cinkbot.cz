<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { invalidate } from "$app/navigation";
  import UnsavedChanges from "../components/UnsavedChanges.svelte";
  import { CircleAlert, RefreshCw } from "@lucide/svelte";
  import { Button } from "@cinkbot/ui/button";
  import { Badge } from "@cinkbot/ui/badge";
  import * as Alert from "@cinkbot/ui/alert";
  import type { SupplierSettings } from "@cinkbot/core/supplier";
  import { bankForAccount, mailBanks } from "@cinkbot/core/bank";
  import type { ProfileColor } from "@cinkbot/core/profile-colors";
  import type { SupplierView } from "../navigation.ts";
  import { getWorkspace, type WorkspaceData } from "../workspace.ts";
  import type { getBankConnections } from "../bank.remote.ts";
  import BankConnection from "./BankConnection.svelte";
  import { onResume } from "../refresh.svelte.ts";
  import { saveErrors } from "../supplier-form.ts";
  import { accountLabel } from "../account-label.ts";
  import ReviewDialog from "../directory/ReviewDialog.svelte";
  import { SupplierEditor } from "./editor.svelte.ts";
  import ProfileSetup from "./ProfileSetup.svelte";
  import BulkCorrections from "./BulkCorrections.svelte";
  import SupplierForm from "./SupplierForm.svelte";

  let {
    data,
    form,
    view,
  }: {
    data: Pick<WorkspaceData, "profile" | "user" | "bankMatching"> & {
      settings: SupplierSettings;
      bankConnections: Awaited<ReturnType<typeof getBankConnections>> | null;
      fromAddress: string;
      saved: boolean;
    };
    form: { draft?: SupplierSettings; address?: string; profileColor?: ProfileColor } | null;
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
      form?.address,
      form?.profileColor
    );
  });
  let review = $state.raw<ReturnType<SupplierEditor["compare"]>>();
  function compare() {
    review = editor.compare();
  }
  const workspace = getWorkspace();
  const accounts = $derived(
    [data.settings.bankAccount, ...data.settings.additionalBankAccounts].filter(bankForAccount)
  );
  let ready = $state(false);
  let refreshFailed = $state(false);
  let refreshNeeded = $state(false);
  let refreshing = $state(false);
  function refresh() {
    refreshNeeded = true;
  }
  async function reload() {
    if (data.bankConnections) {
      await invalidate("app:bank", true);
      const { version, seriesYear, nextNumber } = data.settings;
      if (
        version === editor.draft.version &&
        seriesYear === editor.draft.seriesYear &&
        nextNumber === editor.draft.nextNumber
      )
        return;
    }
    await editor.refresh();
  }
  if (untrack(() => view === "bank")) {
    onResume(() => {
      if (data.bankConnections) refresh();
    });
  }
  // Keep the user's version until they save, compare or discard their changes.
  // A second agent update while this request runs queues one more fresh read.
  $effect(() => {
    if (!refreshNeeded || refreshing || !editor.canRefresh) return;
    refreshNeeded = false;
    refreshing = true;
    refreshFailed = false;
    void untrack(reload)
      .then(() => {
        if (!editor.canRefresh) refreshNeeded = true;
      })
      .catch(() => {
        refreshFailed = true;
      })
      .finally(() => {
        refreshing = false;
      });
  });
  onMount(() => {
    ready = true;
    workspace.refresh = refresh;
    return () => {
      if (workspace.refresh === refresh) delete workspace.refresh;
    };
  });
</script>

{#if refreshFailed && !editor.problem && !editor.dirty}
  <Alert.Root>
    <CircleAlert />
    <Alert.Description>
      Novější údaje se nepodařilo načíst.
      <Button size="sm" variant="outline" class="max-md:h-11" onclick={refresh}>
        Zkusit znovu
      </Button>
    </Alert.Description>
  </Alert.Root>
{/if}
{#if editor.problem}
  <Alert.Root
    variant="destructive"
    tabindex={-1}
    data-save-error
    class="sticky top-[calc(var(--settings-offset,var(--header-height,4rem))+.5rem)] z-6 shadow-sm [@media(max-height:34rem)]:static"
  >
    <CircleAlert /><Alert.Title>Neuložené změny</Alert.Title>
    <Alert.Description>
      {editor.canCompare
        ? "Údaje ve formuláři už nejsou aktuální. Před uložením je porovnejte se svými úpravami."
        : saveErrors[editor.problem]}
      {#if editor.retryable}
        <p>Vaše úpravy zůstaly ve formuláři.</p>
      {:else if editor.problem !== "invalid_logo"}
        <div class="mt-2 flex flex-wrap items-center gap-2">
          {#if editor.canCompare}
            <Button size="sm" class="max-md:h-11" disabled={editor.aresPending} onclick={compare}>
              Porovnat změny
            </Button>
          {/if}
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
{#if review}
  <ReviewDialog
    request={review}
    retry={compare}
    onclose={() => {
      review = undefined;
    }}
  />
{/if}
{#key editor.revision}
  {#if view === "setup"}
    <ProfileSetup {editor} slug={data.profile.slug} />
  {:else}
    <SupplierForm
      {editor}
      {view}
      fromAddress={data.fromAddress}
      slug={data.profile.slug}
      bankMatching={data.bankMatching}
      connectedAccounts={data.bankConnections?.map((connection) => connection.account)}
      savedLabels={data.settings.bankAccountLabels}
      onAccountsSaved={data.bankConnections ? refresh : undefined}
    />
  {/if}
{/key}

{#if view === "bank"}
  <section
    id="aviza"
    tabindex="-1"
    data-settings-section
    aria-labelledby="bank-notices-title"
    class="grid min-w-0 gap-4 border-t pt-7"
  >
    <div class="flex flex-wrap items-center gap-2">
      <h2 id="bank-notices-title" class="text-lg font-semibold tracking-tight">Bankovní avíza</h2>
      {#if !data.bankConnections}
        <Badge variant="secondary">Brzy dostupné</Badge>
      {:else if data.bankConnections.length}
        <Button
          variant="outline"
          size="sm"
          class="ml-auto max-md:h-11 noscript:hidden"
          aria-busy={refreshing}
          disabled={!ready || refreshing || !editor.canRefresh}
          onclick={refresh}
        >
          <RefreshCw class={refreshing ? "animate-spin motion-reduce:animate-none" : ""} /> Obnovit
        </Button>
      {/if}
    </div>
    {#if !data.bankConnections}
      <p class="-mt-2 text-sm text-muted-foreground">
        Automatické párování plateb z bankovních avíz připravujeme. Zatím zapište úhradu ručně u
        faktury.
      </p>
    {:else}
      <p class="-mt-2 text-sm text-muted-foreground">
        U každého účtu můžete zapnout automatické párování plateb a zobrazení zůstatku v přehledu.
      </p>
      {#if editor.dirty}
        <p class="text-sm font-medium">Před nastavením avíz uložte nebo zrušte změny účtů.</p>
      {/if}
      <div class="divide-y rounded-xl border">
        {#each accounts as account (account)}
          <BankConnection
            organizationId={data.profile.id}
            {account}
            caption={accountLabel(account, data.settings.bankAccountLabels)}
            connection={data.bankConnections?.find((item) => item.account === account)}
            disabled={!ready || refreshing || refreshFailed || !editor.canRefresh}
          />
        {:else}
          <p class="p-4 text-sm">
            Pro příjem avíz nejdřív uložte korunový účet u podporované banky.
            <span class="mt-1 block font-medium">
              {mailBanks.map((bank) => bank.name + " (" + bank.code + ")").join(", ")}
            </span>
          </p>
        {/each}
      </div>
    {/if}
  </section>
{/if}

{#if view === "supplier"}
  <BulkCorrections
    settings={editor.draft}
    slug={data.profile.slug}
    disabled={editor.dirty || !!editor.pending || !!editor.problem}
  />
{/if}
<UnsavedChanges dirty={editor.dirty} pending={editor.pending} ondiscard={() => editor.discard()} />
