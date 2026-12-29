<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { Check, LoaderCircle } from "@lucide/svelte";
  import { Button } from "@cinkbot/ui/button";
  import * as Field from "@cinkbot/ui/field";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import { Separator } from "@cinkbot/ui/separator";
  import type { AccountingPreferences } from "@cinkbot/core/accounting";
  import UnsavedChanges from "#lib/components/UnsavedChanges.svelte";
  import FlatTax from "#lib/settings/FlatTax.svelte";
  import { watchSupplierChanges } from "#lib/settings/supplier-events.ts";
  import { onResume } from "#lib/refresh.svelte.ts";
  import { getWorkspace } from "#lib/workspace.ts";
  import { today } from "#lib/invoices/format.ts";
  import { getAccountingSettings, saveAccountingSettings } from "#lib/accounting.remote.ts";
  import { viewHref } from "#lib/navigation.ts";
  import { saveErrors } from "#lib/supplier-form.ts";
  import { formats } from "#lib/invoices/export.ts";
  import type { PageProps } from "./$types";
  let { data }: PageProps = $props();
  let latest = $state.raw(untrack(() => data.accounting));
  let saved = $state.raw(untrack(() => latest.preferences));
  let draft = $state<AccountingPreferences>({ ...untrack(() => saved) });
  let pending = $state.raw<Promise<void> | null>(null);
  let problem = $state("");
  let alert = $state<HTMLElement>();
  let conflict = $state(false);
  let success = $state(untrack(() => data.saved));
  let ready = $state(false);
  const workspace = getWorkspace();
  let refreshFailed = $state(false);
  let revision = 0;
  // Refresh only the data. A failed route invalidation would unmount the form.
  async function readLatest(discard = false) {
    const request = ++revision;
    checkedMonth = today().slice(0, 7);
    try {
      const current = getAccountingSettings({ organizationId: saved.organizationId });
      if (current.ready || current.error || discard) await current.refresh();
      const result = await current;
      if (request !== revision) return;
      refreshFailed = false;
      latest = result;
      if (discard) {
        saved = result.preferences;
        reset();
      }
    } catch {
      if (request !== revision) return;
      checkedMonth = "";
      refreshFailed = true;
      if (discard)
        problem = "Aktuální nastavení se nepodařilo načíst. Vaše změny zůstaly ve formuláři.";
    }
  }
  // A second tab can change the band or VAT status. The server also decides
  // the current month, even if the device's clock is ahead.
  let checkedMonth = "";
  function refresh() {
    if (!document.hidden && !pending) void readLatest();
  }
  function checkMonth() {
    const now = today().slice(0, 7);
    if (now !== latest.month && now !== checkedMonth) refresh();
  }
  onResume(refresh);
  onMount(() => {
    ready = true;
    workspace.refresh = refresh;
    const stop = watchSupplierChanges(saved.organizationId, refresh);
    checkMonth();
    const timer = setInterval(checkMonth, 60_000);
    return () => {
      clearInterval(timer);
      stop();
      if (workspace.refresh === refresh) delete workspace.refresh;
    };
  });
  // Keep the unsaved band when trying another method. It only belongs to a
  // flat-tax record and must never leak into a different saved method.
  const band = $derived(draft.method === "flat-tax" ? draft.band : null);
  const dirty = $derived(
    saved.method !== draft.method || saved.band !== band || saved.format !== draft.format
  );
  // Never advance the version of a draft behind the user's back.
  $effect(() => {
    if (dirty || pending || problem || latest.preferences.version <= saved.version) return;
    saved = latest.preferences;
    reset();
  });
  async function revealPreview(event: Event) {
    const select = event.currentTarget as HTMLSelectElement;
    await tick();
    if (draft.method === "flat-tax" || draft.method === "flat-expenses")
      select.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  function reset() {
    draft = { ...saved };
    success = false;
    problem = "";
    conflict = false;
  }
  async function save() {
    problem = "";
    success = false;
    try {
      const result = await saveAccountingSettings({ ...draft, band });
      if (!result.ok) {
        conflict = result.reason === "conflict";
        problem = saveErrors[result.reason];
        return;
      }
      saved = result.record;
      draft = { ...saved };
      success = true;
    } catch {
      problem = saveErrors.network;
    } finally {
      if (problem) {
        await tick();
        alert?.focus();
      }
    }
  }
  function submit(e: SubmitEvent) {
    e.preventDefault();
    if (!dirty || pending || conflict) return;
    pending = save().finally(() => (pending = null));
  }
</script>

<form class="grid min-w-0 gap-5" method="POST" action="?/saveAccounting" onsubmit={submit}>
  <input type="hidden" name="organizationId" value={saved.organizationId} />
  <input type="hidden" name="version" value={saved.version} />
  <h2 class="text-lg font-semibold tracking-tight @max-[48rem]/section:sr-only">
    Daně a účetnictví
  </h2>
  <Field.Field id="export" data-settings-section tabindex={-1} class="min-w-0 gap-2">
    <Field.Label for="preferred-format">Výchozí formát exportu</Field.Label>
    <NativeSelect.Root
      id="preferred-format"
      name="format"
      class="w-full max-md:[&_select]:h-11"
      bind:value={draft.format}
      disabled={!!pending}
    >
      {#each Object.entries(formats) as [key, option] (key)}
        <NativeSelect.Option value={key} selected={draft.format === key}>
          {option[0]}
        </NativeSelect.Option>
      {/each}
    </NativeSelect.Root>
    <Field.Description class="text-[13px]">{formats[draft.format][1]}</Field.Description>
    <p class="text-[13px] text-muted-foreground">
      Platí pro celý tým. Jiný formát můžete vybrat při <a
        class="underline underline-offset-4 max-md:-my-2 max-md:inline-block max-md:py-2"
        href={viewHref(data.profile.slug, "invoices")}
      >
        exportu faktur
      </a>.
    </p>
  </Field.Field>
  <Separator />
  <div id="evidence" data-settings-section tabindex="-1" class="grid gap-1">
    <h3 class="font-semibold">
      Daňový režim <span class="text-sm font-normal text-muted-foreground">(nepovinné)</span>
    </h3>
    <p class="text-sm text-muted-foreground">Volba nemění režim DPH ani vystavené faktury.</p>
  </div>
  <div
    class="grid min-w-0 gap-4 @min-[30rem]/panel:grid-cols-2 [&_select]:scroll-mb-[min(14rem,34dvh)]"
  >
    <Field.Field class="min-w-0 gap-2">
      <Field.Label for="accounting-method">Způsob evidence</Field.Label>
      <NativeSelect.Root
        id="accounting-method"
        name="method"
        onchange={revealPreview}
        class="w-full max-md:[&_select]:h-11"
        disabled={!!pending}
        bind:value={() => draft.method ?? "", (value) => (draft.method = value || null)}
      >
        <NativeSelect.Option value="">Neuvedeno</NativeSelect.Option>
        <NativeSelect.Option value="flat-tax" selected={draft.method === "flat-tax"}>
          Paušální daň
        </NativeSelect.Option>
        <NativeSelect.Option value="flat-expenses" selected={draft.method === "flat-expenses"}>
          Paušální výdaje
        </NativeSelect.Option>
        <NativeSelect.Option value="records" selected={draft.method === "records"}>
          Daňová evidence
        </NativeSelect.Option>
        <NativeSelect.Option value="books" selected={draft.method === "books"}>
          Účetnictví
        </NativeSelect.Option>
      </NativeSelect.Root>
    </Field.Field>
    {#if !ready || draft.method === "flat-tax"}
      <Field.Field class={["min-w-0 gap-2", draft.method !== "flat-tax" && "hidden noscript:grid"]}>
        <Field.Label for="tax-band">Pásmo paušální daně</Field.Label>
        <NativeSelect.Root
          id="tax-band"
          name="band"
          onchange={revealPreview}
          disabled={!!pending}
          class="w-full max-md:[&_select]:h-11"
          bind:value={
            () => String(draft.band ?? ""), (value) => (draft.band = value ? Number(value) : null)
          }
        >
          <NativeSelect.Option value="">Neuvedeno</NativeSelect.Option>
          {#each [1, 2, 3] as band (band)}
            <NativeSelect.Option value={String(band)} selected={draft.band === band}>
              {band}. pásmo
            </NativeSelect.Option>
          {/each}
        </NativeSelect.Root>
      </Field.Field>
    {/if}
  </div>
  <div aria-live="polite" class="empty:hidden">
    {#if refreshFailed && !conflict}
      <div class="grid gap-2 rounded-xl border p-4 text-sm">
        <p>Aktuálnost nastavení se nepodařilo ověřit. Vaše úpravy zůstaly ve formuláři.</p>
        <Button
          type="button"
          class="w-fit max-md:h-11"
          variant="outline"
          onclick={refresh}
          disabled={!!pending}
        >
          Zkusit znovu
        </Button>
      </div>
    {:else if draft.method === "flat-tax" && !conflict}
      <FlatTax {band} payer={latest.vatStatus === "payer"} month={latest.month} />
    {:else if draft.method === "flat-expenses"}
      <p class="text-sm text-muted-foreground">
        U výdajového paušálu uplatňujete výdaje procentem z příjmů. Pokud platíte jednu měsíční
        zálohu v paušálním režimu, zvolte „Paušální daň“.
      </p>
    {/if}
  </div>
  <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-4 text-sm">
    <div>
      <h3 class="font-medium">Režim DPH</h3>
      <span class="text-muted-foreground">
        {latest.vatStatus === "payer"
          ? "Plátce DPH"
          : latest.vatStatus === "identified"
            ? "Identifikovaná osoba"
            : "Neplátce DPH"}
      </span>
    </div>
    <Button
      variant="link"
      class="px-0 max-md:h-11"
      href={viewHref(data.profile.slug, "supplier") + "#dph"}
    >
      Upravit ve fakturačním profilu
    </Button>
  </div>
  {#if problem}
    <div
      bind:this={alert}
      role="alert"
      tabindex="-1"
      class="grid gap-2 rounded-lg border p-3 text-sm"
    >
      <p class="text-destructive">{problem}</p>
      {#if conflict}
        <Button
          type="button"
          class="h-auto min-h-11 w-fit whitespace-normal"
          disabled={!!pending}
          variant="outline"
          onclick={() => (pending = readLatest(true).finally(() => (pending = null)))}
        >
          Zahodit změny a načíst aktuální verzi
        </Button>
      {/if}
    </div>
  {/if}
  <div
    data-settings-actions={dirty || success ? "" : undefined}
    class={[
      "bottom-0 z-5 flex flex-wrap items-center justify-end gap-2 border-t bg-background py-3 pb-[max(.75rem,env(safe-area-inset-bottom))]",
      (dirty || success) && "sticky",
    ]}
  >
    <span
      role="status"
      class={[
        "mr-auto flex items-center gap-1 text-sm text-muted-foreground @max-[28rem]/panel:basis-full @max-[28rem]/panel:empty:hidden",
        dirty && "@max-[28rem]/panel:sr-only",
      ]}
    >
      {#if pending}{conflict ? "Načítám…" : "Ukládám…"}{:else if dirty}Neuložené změny{:else if success}<Check
          class="size-4"
        />Uloženo{/if}
    </span>
    {#if dirty && !conflict}<Button
        type="button"
        class="max-md:h-11 @max-[22rem]/panel:px-1.5"
        variant="ghost"
        disabled={!!pending}
        onclick={reset}
      >
        Zrušit změny
      </Button>{/if}
    <Button
      type="submit"
      class="max-md:h-11 @max-[28rem]/panel:grow @max-[22rem]/panel:px-1.5"
      disabled={ready && (!dirty || !!pending || conflict)}
    >
      {#if pending}<LoaderCircle class="animate-spin" />{/if}Uložit změny
    </Button>
  </div>
</form>
<UnsavedChanges {dirty} {pending} ondiscard={reset} />
