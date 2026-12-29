<script lang="ts">
  import { tick, untrack } from "svelte";
  import { LoaderCircle, X } from "@lucide/svelte";
  import { paymentFields, type PaymentFields } from "@cinkbot/core/invoice";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Dialog from "@cinkbot/ui/dialog";
  import * as Field from "@cinkbot/ui/field";
  import * as InputGroup from "@cinkbot/ui/input-group";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import { Textarea } from "@cinkbot/ui/textarea";
  import DatePicker from "../components/DatePicker.svelte";
  import { parsePrice, priceText } from "../directory/price.ts";
  import { money, today } from "./format.ts";
  import type { ActionInvoice } from "./list-rows.ts";

  let {
    title = $bindable(),
    invoice,
    outstanding,
    refund,
    pending,
    problem,
    onsave,
  }: {
    title: HTMLElement | null;
    invoice: ActionInvoice;
    outstanding: number;
    refund: boolean;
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
  const dateLabel = $derived(refund ? "Datum vrácení" : "Datum úhrady");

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
    onsave({ amountHalere, paidOn, method, note, ...(refund && { refund: true }) });
  }
</script>

<form
  class="grid min-h-0 min-w-0 grid-rows-[minmax(0,1fr)_auto]"
  method="post"
  novalidate
  onsubmit={submit}
  aria-busy={pending}
>
  <div
    class="relative grid min-w-0 content-start gap-5 overflow-y-auto overscroll-contain p-4 sm:p-6"
  >
    <Dialog.Header class="pr-10 text-left">
      <Dialog.Title
        bind:ref={title}
        tabindex={-1}
        class="text-base leading-snug font-semibold outline-none"
      >
        {refund ? "Zapsat vratku" : "Zapsat úhradu"}
      </Dialog.Title>
      <Dialog.Description class="wrap-anywhere">
        Faktura {invoice.number} · {invoice.customer?.fields.name}
      </Dialog.Description>
    </Dialog.Header>
    {#if refund}
      <p class="rounded-md bg-muted/50 p-3 text-[13px]">
        Zapište jen peníze, které jste už odběrateli vrátili. Cinkbot žádné peníze neposílá.
      </p>
    {/if}
    <Field.Group class="gap-4">
      <Field.Field data-invalid={invalidAmount} class="gap-2">
        <Field.Label for="payment-amount">
          {refund ? "Vrácená částka" : "Přijatá částka"}
        </Field.Label>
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
                ? (refund ? "Zbývá vrátit jen " : "Zbývá uhradit jen ") + money(outstanding) + "."
                : "Zadejte kladnou částku s nejvýše dvěma desetinnými místy."}
            </Field.Error>
          {:else if !amountHalere}
            <Field.Description>
              {refund ? "Zbývá vrátit" : "Zbývá uhradit"}
              {money(outstanding)}.
            </Field.Description>
          {:else if amountHalere === outstanding}
            <Field.Description>
              {refund ? "Přeplatek bude vyrovnaný." : "Faktura bude plně uhrazena."}
            </Field.Description>
          {:else}
            <Field.Description>
              {refund ? "Zbývá vrátit" : "Po úhradě zbývá"}
              <strong>{money(outstanding - amountHalere)}</strong>.
            </Field.Description>
          {/if}
        </div>
      </Field.Field>
      <div class="grid min-w-0 gap-4 sm:grid-cols-2">
        <Field.Field class="min-w-0 gap-2" data-invalid={submitted && invalidDate}>
          <Field.Label for="payment-date">{dateLabel}</Field.Label>
          <DatePicker
            id="payment-date"
            label={dateLabel}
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
          <Field.Label for="payment-method">
            {refund ? "Způsob vrácení" : "Způsob úhrady"}
          </Field.Label>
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
          rows={1}
          maxlength={500}
          class="max-h-48 min-h-9 resize-y max-md:min-h-11"
        />
      </Field.Field>
    </Field.Group>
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
  </div>
  <div class="grid gap-3 border-t p-4 max-sm:pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">
    {#if problem}<p role="alert" class="text-destructive">{problem}</p>{/if}
    <Dialog.Footer class="flex-row justify-end max-sm:grid max-sm:grid-cols-2">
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
          />Ukládám…{:else}{refund ? "Uložit vratku" : "Uložit úhradu"}{/if}
      </Button>
    </Dialog.Footer>
  </div>
</form>
