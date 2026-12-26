<script lang="ts">
  import { tick } from "svelte";
  import { CheckCircle2, Files, LoaderCircle, X } from "@lucide/svelte";
  import { bulkPageSize } from "@cinkbot/core/accounting";
  import {
    customerCorrectionField,
    customerCorrectionSelection,
    type CustomerCorrectionField,
    type CustomerCorrectionPreview,
  } from "@cinkbot/core/customer-corrections";
  import type { Customer } from "@cinkbot/core/directory";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Dialog from "@cinkbot/ui/dialog";
  import * as Field from "@cinkbot/ui/field";
  import DatePicker from "../components/DatePicker.svelte";
  import { applyCustomerChanges, previewCustomerChanges } from "../customer-corrections.remote.ts";
  import BillingCorrectionRows from "../invoices/BillingCorrectionRows.svelte";
  import { date } from "../invoices/format.ts";
  import { fieldLabels } from "../invoices/source-changes.ts";
  import { saveErrors } from "../supplier-form.ts";

  let { customer, refresh }: { customer: Customer; refresh: () => void } = $props();
  let open = $state(false);
  let pending = $state(false);
  let problem = $state("");
  let from = $state("");
  let to = $state("");
  let fields = $state<CustomerCorrectionField[]>([]);
  let result = $state.raw<CustomerCorrectionPreview>();
  let selected = $state<string[]>([]);
  let offset = $state(0);
  let completed = $state(0);
  let panel = $state<HTMLDivElement>();

  const validFrom = $derived(
    !from || customerCorrectionSelection.shape.from.safeParse(from).success
  );
  const validTo = $derived(!to || customerCorrectionSelection.shape.to.safeParse(to).success);
  const backwards = $derived(validFrom && validTo && !!to && from > to);
  const selection = $derived({
    organizationId: customer.organizationId,
    customerId: customer.id,
    from: from || undefined,
    to: to || undefined,
    fields,
  });
  const valid = $derived(customerCorrectionSelection.safeParse(selection).success);
  const summary = $derived(
    [from && validFrom && "Od " + date(from), to && validTo && "Do " + date(to)]
      .filter(Boolean)
      .join(" · ") || "Všechna období"
  );

  function reset() {
    problem = "";
    result = undefined;
    selected = [];
    completed = 0;
    offset = 0;
    if (panel) panel.scrollTop = 0;
  }
  function toggle(value: boolean) {
    if (pending) return;
    if (value) {
      reset();
      from = to = "";
      fields = [];
    }
    open = value;
  }
  async function review(start: number) {
    if (pending || !valid) return;
    pending = true;
    problem = "";
    try {
      const response = await previewCustomerChanges({ ...selection, offset: start });
      if (!response.ok) problem = saveErrors[response.reason];
      else if (response.record.customerVersion !== customer.version) {
        reset();
        fields = [];
        problem = "Kontakt se mezitím změnil. Zkontrolujte aktuální údaje a vyberte je znovu.";
        refresh();
      } else {
        result = response.record;
        selected = [];
        offset = start;
        completed = 0;
        await tick();
        if (panel) panel.scrollTop = 0;
      }
    } catch {
      problem = "Náhled se nepodařilo načíst. Zkuste to znovu.";
    } finally {
      pending = false;
    }
  }
  async function apply() {
    if (pending || problem || !result || !selected.length) return;
    pending = true;
    try {
      const response = await applyCustomerChanges({
        ...selection,
        customerVersion: result.customerVersion,
        selected: result.items
          .filter((row) => !row.excluded && selected.includes(row.id))
          .map(({ id, version, lockVersion }) => ({ id, version, lockVersion })),
      });
      if (response.ok) {
        completed = response.record.updated;
        if (panel) panel.scrollTop = 0;
        refresh();
      } else {
        problem =
          response.reason === "conflict"
            ? "Kontakt nebo některá faktura se mezitím změnily. Žádné opravy se neuložily. Načtěte nový náhled."
            : saveErrors[response.reason];
        if (response.reason === "conflict") refresh();
      }
    } catch {
      problem = "Uložení se nepodařilo ověřit. Před další opravou načtěte nový náhled.";
    } finally {
      selected = [];
      pending = false;
    }
  }
</script>

<Dialog.Root {open} onOpenChange={toggle}>
  <Dialog.Trigger
    class={buttonVariants({ variant: "outline", class: "max-md:h-11 noscript:hidden" })}
  >
    <Files />Aktualizovat faktury
  </Dialog.Trigger>
  <Dialog.Content
    showCloseButton={false}
    class="grid max-h-[calc(100dvh-2rem)] grid-rows-[minmax(0,1fr)_auto] gap-0 overflow-hidden p-0 max-sm:h-dvh max-sm:max-h-dvh max-sm:max-w-full max-sm:rounded-none sm:max-w-2xl"
  >
    <div
      bind:this={panel}
      class="grid min-w-0 content-start gap-5 overflow-y-auto p-4 wrap-anywhere sm:p-6"
    >
      <Dialog.Header class="relative pr-10 text-left">
        <Dialog.Title>Aktualizovat údaje odběratele na fakturách</Dialog.Title>
        <Dialog.Description>
          {customer.name} · {result
            ? summary
            : "Vyberte údaje z kontaktu. V náhledu pak určíte, které faktury opravit."}
        </Dialog.Description>
        <Dialog.Close
          aria-label="Zavřít"
          disabled={pending}
          class={buttonVariants({
            variant: "ghost",
            size: "icon-sm",
            class: "absolute -top-2 -right-2 max-md:size-11",
          })}
        >
          <X />
        </Dialog.Close>
      </Dialog.Header>
      {#if completed}
        <div class="flex items-start gap-2" role="status">
          <CheckCircle2 class="mt-0.5 size-5 shrink-0" />
          <div class="grid gap-1">
            <strong>Opravené faktury ({completed})</strong>
            <p class="text-sm text-muted-foreground">
              Původní verze najdete v historii faktur. Odběrateli jsme nic neposlali.
            </p>
          </div>
        </div>
      {:else if !result}
        <fieldset class="grid min-w-0 gap-3 sm:grid-cols-2" disabled={pending}>
          <legend class="mb-2 text-sm font-medium">Období vystavení (nepovinné)</legend>
          <Field.Field class="min-w-0 gap-2">
            <Field.Label for="buyer-from">Vystaveno od (včetně)</Field.Label>
            <DatePicker
              id="buyer-from"
              label="Vystaveno od (včetně)"
              bind:value={from}
              invalid={!validFrom}
              disabled={pending}
            />
            {#if !validFrom}<Field.Error>Zadejte platné datum.</Field.Error>{/if}
          </Field.Field>
          <Field.Field class="min-w-0 gap-2">
            <Field.Label for="buyer-to">Vystaveno do (včetně)</Field.Label>
            <DatePicker
              id="buyer-to"
              label="Vystaveno do (včetně)"
              bind:value={to}
              invalid={!validTo || backwards}
              disabled={pending}
            />
            {#if !validTo}
              <Field.Error>Zadejte platné datum.</Field.Error>
            {:else if backwards}
              <Field.Error>Konec období nesmí předcházet začátku.</Field.Error>
            {/if}
          </Field.Field>
        </fieldset>
        <fieldset class="grid min-w-0 gap-2" disabled={pending}>
          <legend class="mb-2 text-sm font-medium">Které údaje chcete převzít z kontaktu?</legend>
          <div class="grid min-w-0 gap-2 sm:grid-cols-2">
            {#each customerCorrectionField.options as key (key)}
              <label
                class="has-checked:border-primary flex min-w-0 cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm has-checked:bg-muted/40"
              >
                <input
                  type="checkbox"
                  class="accent-primary size-4 shrink-0"
                  aria-label={fieldLabels[key]}
                  aria-describedby={"buyer-value-" + key}
                  value={key}
                  bind:group={fields}
                />
                <span class="grid min-w-0 gap-0.5">
                  <span class="font-medium">{fieldLabels[key]}</span>
                  <span id={"buyer-value-" + key} class="text-muted-foreground">
                    {customer[key] || "Vymazat údaj"}
                  </span>
                </span>
              </label>
            {/each}
          </div>
        </fieldset>
        <p class="text-sm text-muted-foreground">
          Čísla faktur, variabilní symboly, částky a údaje dodavatele zůstanou beze změny.
        </p>
      {:else}
        <p class="text-sm text-muted-foreground">
          Vyberte faktury k opravě. Každá oprava vytvoří novou verzi. E-mail se neodešle.
        </p>
        <BillingCorrectionRows
          items={result.items}
          total={result.total}
          {offset}
          {pending}
          {problem}
          {review}
          bind:selected
        />
      {/if}
    </div>
    <div class="grid gap-3 border-t p-4 sm:px-6">
      {#if problem}<p role="alert" class="text-destructive text-sm">{problem}</p>{/if}
      <Dialog.Footer class="flex-row flex-wrap justify-end">
        {#if completed}
          {#if result && offset + bulkPageSize < result.total}
            <Button
              class="max-md:h-11"
              variant="outline"
              disabled={pending}
              onclick={() => review(offset + bulkPageSize)}
            >
              Další stránka
            </Button>
          {/if}
          <Button class="max-md:h-11" disabled={pending} onclick={() => toggle(false)}>
            Hotovo
          </Button>
        {:else if result}
          <Button class="max-md:h-11" variant="outline" disabled={pending} onclick={reset}>
            Zpět
          </Button>
          {#if problem}
            <Button class="max-md:h-11" disabled={pending} onclick={() => review(offset)}>
              Nový náhled
            </Button>
          {:else}
            <Button class="max-md:h-11" disabled={pending || !selected.length} onclick={apply}>
              {#if pending}<LoaderCircle class="animate-spin" />{/if}Opravit vybrané faktury ({selected.length})
            </Button>
          {/if}
        {:else}
          <Button
            class="max-md:h-11"
            variant="outline"
            disabled={pending}
            onclick={() => toggle(false)}
          >
            Zrušit
          </Button>
          <Button class="max-md:h-11" disabled={pending || !valid} onclick={() => review(0)}>
            {#if pending}<LoaderCircle class="animate-spin" />{/if}Náhled změn
          </Button>
        {/if}
      </Dialog.Footer>
    </div>
  </Dialog.Content>
</Dialog.Root>
