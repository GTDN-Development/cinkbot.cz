<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { Check, LoaderCircle } from "@lucide/svelte";
  import { Button } from "@cinkbot/ui/button";
  import * as Field from "@cinkbot/ui/field";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import { Separator } from "@cinkbot/ui/separator";
  import type { AccountingPreferences } from "@cinkbot/core/accounting";
  import UnsavedChanges from "#lib/components/UnsavedChanges.svelte";
  import { saveAccountingSettings } from "#lib/accounting.remote.ts";
  import { viewHref } from "#lib/navigation.ts";
  import { saveErrors } from "#lib/supplier-form.ts";
  import { formats } from "#lib/invoices/export.ts";
  import type { PageProps } from "./$types";
  let { data }: PageProps = $props();
  let saved = $state.raw(untrack(() => data.preferences));
  let draft = $state<AccountingPreferences>({ ...untrack(() => data.preferences) });
  let pending = $state.raw<Promise<void> | null>(null);
  let problem = $state("");
  let success = $state(untrack(() => data.saved));
  let ready = $state(false);
  onMount(() => {
    ready = true;
  });
  const dirty = $derived(
    saved.method !== draft.method || saved.band !== draft.band || saved.format !== draft.format
  );
  function reset() {
    draft = { ...saved };
    success = false;
    problem = "";
  }
  async function save() {
    problem = "";
    success = false;
    try {
      const result = await saveAccountingSettings($state.snapshot(draft));
      if (!result.ok) {
        problem = saveErrors[result.reason];
        return;
      }
      saved = result.record;
      draft = { ...saved };
      success = true;
    } catch {
      problem = saveErrors.network;
    }
  }
  function submit(e: SubmitEvent) {
    e.preventDefault();
    if (!dirty || pending) return;
    pending = save().finally(() => (pending = null));
  }
</script>

<form class="grid min-w-0 gap-6" method="POST" action="?/saveAccounting" onsubmit={submit}>
  <input type="hidden" name="organizationId" value={saved.organizationId} />
  <input type="hidden" name="version" value={saved.version} />
  <div>
    <h2 class="text-lg font-semibold tracking-tight @max-[48rem]/section:sr-only">
      Daně a účetnictví
    </h2>
    <p class="text-sm text-muted-foreground">
      Zvolte, jak vedete evidenci a v jakém formátu předáváte doklady účetní.
    </p>
  </div>
  <div class="grid min-w-0 gap-4 @min-[30rem]/panel:grid-cols-2">
    <Field.Field class="min-w-0 gap-2">
      <Field.Label for="accounting-method">Způsob evidence</Field.Label>
      <NativeSelect.Root
        id="accounting-method"
        name="method"
        class="w-full max-md:[&_select]:h-11"
        disabled={!!pending}
        bind:value={
          () => draft.method ?? "",
          (value) => {
            draft.method = value || null;
            if (value !== "flat-tax") draft.band = null;
          }
        }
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
    <p class="col-span-full text-sm text-muted-foreground">
      Údaje slouží pro vaši evidenci. Cinkbot podle nich nepočítá daně ani odvody.
    </p>
  </div>
  <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-4 text-sm">
    <div>
      <h3 class="font-medium">Režim DPH</h3>
      <span class="text-muted-foreground">
        {data.vatStatus === "payer"
          ? "Plátce DPH"
          : data.vatStatus === "identified"
            ? "Identifikovaná osoba"
            : "Neplátce DPH"}
      </span>
    </div>
    <Button variant="link" class="px-0 max-md:h-11" href={viewHref(data.profile.slug, "supplier")}>
      Upravit ve fakturačním profilu
    </Button>
  </div>
  <Separator />
  <Field.Field class="min-w-0 gap-2">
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
    <Field.Description>{formats[draft.format][1]}</Field.Description>
    <p class="text-sm text-muted-foreground">
      Předvolba platí pro celý tým. Ve <a
        class="underline underline-offset-4 max-md:-my-2 max-md:inline-block max-md:py-2"
        href={viewHref(data.profile.slug, "invoices")}
      >
        fakturách
      </a> můžete před stažením zvolit i jiný formát.
    </p>
  </Field.Field>
  {#if problem}<p role="alert" class="text-destructive text-sm">{problem}</p>{/if}
  <div class="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
    <span
      role="status"
      class="mr-auto flex items-center gap-1 text-sm text-muted-foreground @max-[28rem]/panel:basis-full @max-[28rem]/panel:empty:hidden"
    >
      {#if pending}Ukládám…{:else if dirty}Neuložené změny{:else if success}<Check
          class="size-4"
        />Uloženo{/if}
    </span>
    {#if dirty}<Button
        type="button"
        class="max-md:h-11"
        variant="ghost"
        disabled={!!pending}
        onclick={reset}
      >
        Zrušit změny
      </Button>{/if}
    <Button
      type="submit"
      class="max-md:h-11 @max-[28rem]/panel:grow"
      disabled={ready && (!dirty || !!pending)}
    >
      {#if pending}<LoaderCircle class="animate-spin" />{/if}Uložit změny
    </Button>
  </div>
</form>
<UnsavedChanges {dirty} {pending} ondiscard={reset} />
