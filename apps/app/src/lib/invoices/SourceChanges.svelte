<script lang="ts">
  import { untrack } from "svelte";
  import { accountLabel } from "../account-label.ts";
  import { CircleAlert, RefreshCw } from "@lucide/svelte";
  import type { InvoiceInput } from "@cinkbot/core/invoice";
  import * as Alert from "@cinkbot/ui/alert";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import { Checkbox } from "@cinkbot/ui/checkbox";
  import * as Dialog from "@cinkbot/ui/dialog";
  import * as Field from "@cinkbot/ui/field";
  import { viewHref } from "../navigation.ts";
  import { getInvoiceSources } from "../invoice-sources.remote.ts";
  import ChangedValue from "./ChangedValue.svelte";
  import { compareSources, displayValue, fieldLabels, mergeSources } from "./source-changes.ts";

  let {
    defaultUnit,
    bankAccountLabels,
    slug,
    draft = $bindable(),
    persisted,
    disabled,
  }: {
    defaultUnit: string;
    bankAccountLabels?: Record<string, string>;
    slug: string;
    draft: InvoiceInput;
    persisted: InvoiceInput | null;
    disabled: boolean;
  } = $props();

  type Sources = Awaited<ReturnType<typeof getInvoiceSources>>;
  const input = $derived({
    organizationId: draft.organizationId,
    customerId: draft.customer?.sourceId ?? null,
    catalogIds: [
      ...new Set(draft.items.flatMap((item) => (item.sourceId ? [item.sourceId] : []))),
    ].sort(),
  });
  const scope = $derived(JSON.stringify(input));
  let loaded = $state.raw<{ scope: string; sources: Sources; manual: boolean }>();
  let dismissed = $state("");
  let open = $state(false);
  let applying = $state(false);
  let selected = $state<Record<string, boolean>>({});
  let problem = $state("");
  let sequence = 0;
  const review = $derived(
    loaded?.scope === scope
      ? compareSources(draft, persisted, loaded.sources, loaded.manual)
      : { groups: [], warnings: [] }
  );
  const signature = $derived(
    JSON.stringify(
      review.groups
        .map(({ key, diff }) => [key, diff.sourceId, diff.sourceVersion] as const)
        .sort(([a], [b]) => a.localeCompare(b))
    )
  );
  const customerOnly = $derived(review.groups.length === 1 && review.groups[0].key === "customer");
  const required = $derived(review.groups.some((group) => group.required));
  const vatChange = $derived(
    review.groups
      .find((group) => group.key === "supplier")
      ?.diff.changes.find((item) => item.field === "vatStatus")
  );
  const options = $derived(
    review.groups.flatMap((group) =>
      group.locked ? [] : group.diff.changes.map((change) => group.key + "-" + change.field)
    )
  );
  const count = $derived(options.filter((key) => selected[key]).length);

  async function load() {
    const request = getInvoiceSources(input);
    if (request.ready || request.error) await request.refresh();
    return await request;
  }

  export async function check(manual = true): Promise<boolean | null> {
    const id = ++sequence;
    const target = scope;
    const sources = await load();
    if (id !== sequence || scope !== target || open) return null;
    loaded = { scope, sources, manual };
    if (manual) dismissed = "";
    return !!(review.groups.length || review.warnings.length);
  }

  function checkQuietly() {
    if (!open)
      void check(false).catch(() => {
        // A failed background read cannot change a draft or block local editing.
        // Manual checks report errors in the editor.
      });
  }

  $effect(() => {
    // Watch links, not quantities, prices or other edits inside the document.
    scope;
    untrack(checkQuietly);
  });

  function detach(id: string) {
    const line = draft.items.find((item) => item.id === id);
    if (line) {
      line.sourceId = null;
      line.sourceVersion = null;
    }
  }

  function compare() {
    problem = "";
    selected = {};
    // A previous partial update may have kept different values intentionally.
    // Suggest only filled fields coming from a newer contact, never prices or VAT.
    const [group] = review.groups;
    if (customerOnly && !group.locked && group.current.sourceVersion < group.latest.sourceVersion) {
      for (const change of group.diff.changes) {
        if (change.after !== "") selected[group.key + "-" + change.field] = true;
      }
    }
    open = true;
  }

  async function apply() {
    if (disabled || applying) return;
    applying = true;
    problem = "";
    try {
      const shown = JSON.stringify(review);
      const sources = await load();
      loaded = { scope, sources, manual: loaded?.manual ?? false };
      if (shown !== JSON.stringify(review)) {
        selected = {};
        problem = "Údaje se během porovnání změnily. Zkontrolujte je znovu.";
        return;
      }
      try {
        const next = mergeSources(draft, review.groups, selected, defaultUnit);
        Object.assign(draft, next);
        dismissed = signature;
        open = false;
      } catch {
        problem = "K vybranému režimu DPH je potřeba také DIČ. Zkontrolujte výběr obou polí.";
      }
    } catch {
      problem = "Aktuální údaje se nepodařilo ověřit. Zkuste to znovu.";
    } finally {
      applying = false;
    }
  }
</script>

{#if review.warnings.length}
  <Alert.Root class="mb-4">
    <CircleAlert />
    <Alert.Title>Zkontrolujte údaje na faktuře</Alert.Title>
    <Alert.Description>
      {#each review.warnings as warning (warning.text)}
        <p>{warning.text}</p>
        {#if warning.lineId}
          <Button
            size="sm"
            class="max-md:h-11"
            variant="outline"
            {disabled}
            onclick={() => detach(warning.lineId!)}
          >
            Ponechat bez vazby na ceník
          </Button>
        {:else}
          <a target="_blank" rel="noopener" href={viewHref(slug, "customers") + "?archived=true"}>
            Otevřít archiv v nové kartě
          </a>
        {/if}
      {/each}
    </Alert.Description>
  </Alert.Root>
{/if}
{#if review.groups.length && signature !== dismissed}
  <Alert.Root class="mb-4">
    <RefreshCw />
    <Alert.Title>
      {customerOnly
        ? "Údaje odběratele se liší od kontaktu"
        : "Údaje na faktuře se liší od aktuálních záznamů"}
    </Alert.Title>
    <Alert.Description>
      {#if vatChange}
        <p class="font-medium text-foreground">
          Na dokladu je „{displayValue("vatStatus", vatChange.before)}“, v profilu „{displayValue(
            "vatStatus",
            vatChange.after
          )}“. Zkontrolujte režim DPH a sazby na položkách.
        </p>
      {/if}
      {#if !customerOnly}
        <p>{review.groups.map((group) => group.title).join(" · ")}</p>
      {/if}
      <div class="mt-2 flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          class="text-foreground max-md:h-11"
          {disabled}
          onclick={compare}
        >
          Porovnat změny
        </Button>
        {#if !required}
          <Button
            size="sm"
            variant="ghost"
            class="max-md:h-11"
            {disabled}
            onclick={() => (dismissed = signature)}
          >
            Ponechat původní
          </Button>
        {/if}
      </div>
    </Alert.Description>
  </Alert.Root>
{/if}

<Dialog.Root bind:open>
  <Dialog.Content
    mobileSheet
    class="max-h-[calc(100dvh-2rem)] grid-rows-[minmax(0,1fr)_auto] gap-0 overflow-hidden p-0 max-sm:gap-0 max-sm:overflow-hidden max-sm:p-0 sm:max-w-xl"
    showCloseButton={false}
    onEscapeKeydown={(event) => {
      if (applying) event.preventDefault();
    }}
    onInteractOutside={(event) => {
      if (applying) event.preventDefault();
    }}
  >
    <div class="grid min-w-0 gap-5 overflow-y-auto p-4 sm:p-6">
      <Dialog.Header class="text-left">
        <Dialog.Title class="text-lg tracking-tight">Porovnat změny</Dialog.Title>
        <Dialog.Description>Změny uložíte až s fakturou.</Dialog.Description>
      </Dialog.Header>
      {#if options.length > 1}
        <Field.Field orientation="horizontal">
          <Checkbox
            id="invoice-all-changes"
            checked={count === options.length}
            indeterminate={count > 0 && count < options.length}
            disabled={applying}
            onCheckedChange={(checked) => {
              for (const key of options) selected[key] = checked;
            }}
          />
          <Field.Label for="invoice-all-changes">Vybrat vše</Field.Label>
        </Field.Field>
      {/if}
      {#each review.groups as group (group.key)}
        <Field.Set class="min-w-0 gap-2">
          <Field.Legend class="mb-2">{group.title}</Field.Legend>
          {#if group.required && !group.locked}
            <Field.Description>
              Potvrzením obnovíte vazbu na ceník. Nezaškrtnuté údaje včetně dohodnuté ceny zůstanou
              beze změny.
            </Field.Description>
          {:else if group.locked}
            <Field.Description>
              U nově připojených údajů je před uložením potřeba převzít aktuální verzi.
            </Field.Description>
          {/if}
          {#each group.diff.changes as change (change.field)}
            {@const key = group.key + "-" + change.field}
            <Field.Label for={key} class="min-w-0 wrap-anywhere">
              <Field.Field orientation="horizontal" class="min-w-0 gap-3">
                <Checkbox
                  id={key}
                  checked={group.locked || !!selected[key]}
                  disabled={group.locked || applying}
                  onCheckedChange={(checked) => (selected[key] = checked)}
                />
                <Field.Content class="min-w-0">
                  <Field.Title>{fieldLabels[change.field]}</Field.Title>
                  <ChangedValue {change} {bankAccountLabels} />
                  {#if change.field === "bankAccount" && draft.bankAccountOverride}
                    <Field.Description>
                      Na této faktuře zůstane vybraný účet {accountLabel(
                        draft.bankAccountOverride,
                        bankAccountLabels
                      )}. Změnit ho můžete v dalších možnostech.
                    </Field.Description>
                  {:else if change.field === "vatStatus" && change.after === "payer"}
                    <Field.Description>
                      Datum zdanitelného plnění nastavíme na den vystavení. Zkontrolujte sazby DPH u
                      položek.
                    </Field.Description>
                  {:else if change.field === "vatStatus" && change.before === "payer"}
                    <Field.Description>
                      Z faktury se odstraní datum zdanitelného plnění i DPH u všech položek.
                    </Field.Description>
                  {/if}
                </Field.Content>
              </Field.Field>
            </Field.Label>
          {:else}
            <p class="text-sm text-muted-foreground">
              Ceník byl aktualizován. Cena i popis zůstanou stejné.
            </p>
          {/each}
        </Field.Set>
      {/each}
    </div>
    <div class="grid gap-3 border-t p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">
      {#if problem}<Field.Error>{problem}</Field.Error>{/if}
      <Dialog.Footer class="flex-row flex-wrap justify-end max-sm:[&>button:last-child]:grow">
        <Dialog.Close
          disabled={applying}
          class={buttonVariants({ variant: "outline", class: "max-md:h-11" })}
        >
          Zpět
        </Dialog.Close>
        <Button
          class="max-md:h-11"
          disabled={applying || disabled || (!required && !count)}
          onclick={apply}
        >
          {applying ? "Ověřuji…" : "Použít na faktuře"}
        </Button>
      </Dialog.Footer>
    </div>
  </Dialog.Content>
</Dialog.Root>
