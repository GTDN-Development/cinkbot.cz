<script lang="ts">
  import { untrack } from "svelte";
  import type { InvoiceSettlement, PaymentFields } from "@cinkbot/core/invoice";
  import * as Dialog from "@cinkbot/ui/dialog";
  import type { ActionInvoice } from "./list-rows.ts";
  import { paymentTarget, submitPayment } from "./payment.ts";
  import PaymentForm from "./PaymentForm.svelte";

  let {
    invoice,
    settlement,
    onresult,
    onclose,
  }: {
    invoice: ActionInvoice;
    settlement: InvoiceSettlement;
    onresult: (message: string) => Promise<void>;
    onclose: () => void;
  } = $props();

  // A background refresh must not change the invoice or balance being confirmed.
  const initial = untrack(() => ({
    invoice,
    target: paymentTarget(invoice, settlement),
    outstanding: settlement.overpaidHalere || settlement.outstandingHalere,
    refund: settlement.overpaidHalere > 0,
  }));
  let open = $state(true);
  let pending = $state(false);
  let problem = $state("");

  function changeOpen(value: boolean) {
    if (!pending) open = value;
  }

  async function submit(values: PaymentFields) {
    if (pending || !open) return;
    pending = true;
    problem = "";
    const result = await submitPayment(initial.target, values);
    if ("problem" in result) {
      problem = result.problem;
      pending = false;
      return;
    }
    try {
      await onresult(result.message);
    } finally {
      open = false;
    }
  }
</script>

<Dialog.Root
  bind:open={() => open, changeOpen}
  onOpenChangeComplete={(visible) => {
    if (!visible) onclose();
  }}
>
  <Dialog.Content
    class="max-h-[calc(100dvh-2rem)] grid-rows-[minmax(0,1fr)] overflow-hidden p-0 max-sm:h-dvh max-sm:max-h-dvh max-sm:max-w-full max-sm:rounded-none"
    showCloseButton={false}
    onCloseAutoFocus={(event) => event.preventDefault()}
    onEscapeKeydown={(event) => {
      if (pending) event.preventDefault();
    }}
    onInteractOutside={(event) => {
      if (pending) event.preventDefault();
    }}
  >
    <PaymentForm
      invoice={initial.invoice}
      outstanding={initial.outstanding}
      refund={initial.refund}
      {pending}
      {problem}
      onsave={submit}
    />
  </Dialog.Content>
</Dialog.Root>
