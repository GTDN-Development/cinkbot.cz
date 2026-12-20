<script lang="ts">
  import { tick, untrack } from "svelte";
  import { LoaderCircle, X } from "@lucide/svelte";
  import { paymentFields, type Invoice, type PaymentFields } from "@cinkbot/core/invoice";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Dialog from "@cinkbot/ui/dialog";
  import * as Field from "@cinkbot/ui/field";
  import * as InputGroup from "@cinkbot/ui/input-group";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import { Textarea } from "@cinkbot/ui/textarea";
  import DatePicker from "../components/DatePicker.svelte";
  import { parsePrice, priceText } from "../directory/price.ts";
  import { money, today } from "./format.ts";

  let {
    invoice,
    outstanding,
    pending,
    problem,
    onsave,
  }: {
    invoice: Invoice;
    outstanding: number;
    pending: boolean;
    problem: string;
    onsave: (values: PaymentFields) => void;
  } = $props();

  let amount = $state(untrack(() => priceText(outstanding)));
  let method = $state(untrack(() => invoice.paymentMethod));
  let paidOn = $state(today());
  let note = $state("");
  let submitted = $state(false);
  const amountHalere = $derived(parsePrice(amount));
  const tooMuch = $derived(amountHalere !== null && amountHalere > outstanding);
  const invalidDate = $derived(
    !paymentFields.shape.paidOn.safeParse(paidOn).success || paidOn > today()
  );
  const invalidAmount = $derived(tooMuch || (submitted && !amountHalere));

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (pending) return;
    submitted = true;
    if (!amountHalere || invalidAmount || invalidDate) {
      const form = event.currentTarget as HTMLFormElement;
      await tick();
      form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    onsave({ amountHalere, paidOn, method, note });
  }
</script>

<form
  class="grid min-h-0 min-w-0 grid-rows-[minmax(0,1fr)_auto]"
  method="post"
  novalidate
  onsubmit={submit}
  aria-busy={pending}
>
  <div class="grid min-w-0 content-start gap-5 overflow-y-auto p-4 sm:p-6">
    <Dialog.Header class="pr-8 text-left">
      <Dialog.Title>Zapsat úhradu</Dialog.Title>
      <Dialog.Description class="wrap-anywhere">
        Faktura {invoice.number} · {invoice.customer?.fields.name}
      </Dialog.Description>
    </Dialog.Header>
    <Field.Group class="gap-4">
      <Field.Field data-invalid={invalidAmount} class="gap-2">
        <Field.Label for="payment-amount">Přijatá částka</Field.Label>
        <InputGroup.Root class="max-md:h-11">
          <InputGroup.Input
            id="payment-amount"
            bind:value={amount}
            autocomplete="off"
            inputmode="decimal"
            disabled={pending}
            aria-invalid={invalidAmount}
            aria-describedby="payment-amount-hint"
            maxlength={30}
            onfocus={(event) => event.currentTarget.select()}
          />
          <InputGroup.Addon align="inline-end">
            <InputGroup.Text>Kč</InputGroup.Text>
          </InputGroup.Addon>
        </InputGroup.Root>
        <div id="payment-amount-hint" aria-live="polite">
          {#if invalidAmount}
            <Field.Error>
              {tooMuch
                ? "Zbývá uhradit jen " + money(outstanding) + "."
                : "Zadejte kladnou částku s nejvýše dvěma desetinnými místy."}
            </Field.Error>
          {:else if !amountHalere}
            <Field.Description>Zbývá uhradit {money(outstanding)}.</Field.Description>
          {:else if amountHalere === outstanding}
            <Field.Description>Faktura bude plně uhrazena.</Field.Description>
          {:else}
            <Field.Description>
              Po úhradě zbývá <strong>{money(outstanding - amountHalere)}</strong>.
            </Field.Description>
          {/if}
        </div>
      </Field.Field>
      <div class="grid min-w-0 gap-4 sm:grid-cols-2">
        <Field.Field class="min-w-0 gap-2" data-invalid={submitted && invalidDate}>
          <Field.Label for="payment-date">Datum úhrady</Field.Label>
          <DatePicker
            id="payment-date"
            label="Datum úhrady"
            bind:value={paidOn}
            max={today()}
            disabled={pending}
            invalid={submitted && invalidDate}
            describedBy={submitted && invalidDate ? "payment-date-error" : undefined}
          />
          {#if submitted && invalidDate}
            <Field.Error id="payment-date-error">Zadejte dnešní nebo dřívější datum.</Field.Error>
          {/if}
        </Field.Field>
        <Field.Field class="min-w-0 gap-2">
          <Field.Label for="payment-method">Způsob úhrady</Field.Label>
          <NativeSelect.Root
            id="payment-method"
            class="w-full max-md:[&_select]:h-11"
            disabled={pending}
            bind:value={() => method, (value) => (method = value === "cash" ? "cash" : "bank")}
          >
            <NativeSelect.Option value="bank">Převodem na účet</NativeSelect.Option>
            <NativeSelect.Option value="cash">Hotově</NativeSelect.Option>
          </NativeSelect.Root>
        </Field.Field>
      </div>
      <Field.Field class="gap-2">
        <Field.Label for="payment-note">
          Interní poznámka <span class="font-normal text-muted-foreground">(volitelné)</span>
        </Field.Label>
        <Textarea
          id="payment-note"
          bind:value={note}
          disabled={pending}
          rows={2}
          maxlength={500}
          class="max-h-48 min-h-16 resize-y"
        />
      </Field.Field>
    </Field.Group>
  </div>
  <div class="grid gap-3 border-t p-4 sm:px-6">
    {#if problem}<p role="alert" class="text-destructive">{problem}</p>{/if}
    <Dialog.Footer class="flex-row justify-end">
      <Dialog.Close
        disabled={pending}
        type="button"
        class={buttonVariants({ variant: "outline", class: "max-md:h-11" })}
      >
        Zrušit
      </Dialog.Close>
      <Button type="submit" class="max-md:h-11" disabled={pending}>
        {#if pending}<LoaderCircle
            class="animate-spin motion-reduce:animate-none"
          />Ukládám…{:else}Uložit úhradu{/if}
      </Button>
    </Dialog.Footer>
  </div>
  <Dialog.Close
    disabled={pending}
    aria-label="Zavřít"
    type="button"
    class={buttonVariants({
      variant: "ghost",
      size: "icon-sm",
      class: "absolute top-2 right-2 max-md:size-11 md:top-4 md:right-4",
    })}
  >
    <X />
  </Dialog.Close>
</form>
