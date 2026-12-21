<script lang="ts">
  import { untrack } from "svelte";
  import { FileText, X } from "@lucide/svelte";
  import { transferFields, type BankEntry } from "@cinkbot/core/bank";
  import { invoiceBankAccount, type InvoiceList } from "@cinkbot/core/invoice";
  import { Button } from "@cinkbot/ui/button";
  import * as Dialog from "@cinkbot/ui/dialog";
  import * as Field from "@cinkbot/ui/field";
  import { Input } from "@cinkbot/ui/input";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import { receiveTransfer, reviewTransfer } from "../bank.remote.ts";
  import { getUnreadCount } from "../notifications.remote.ts";
  import DatePicker from "../components/DatePicker.svelte";
  import { parsePrice, priceText } from "../directory/price.ts";
  import { discrepancyLabel } from "./bank.ts";
  import BankInvoicePicker from "./BankInvoicePicker.svelte";
  import { date, money, today } from "./format.ts";

  let {
    organizationId,
    accounts,
    row,
    onresult,
    onclose,
  }: {
    organizationId: string;
    accounts: string[];
    row?: BankEntry;
    onresult: (entry: BankEntry) => Promise<void>;
    onclose: () => void;
  } = $props();

  type Candidate = InvoiceList["items"][number];
  let open = $state(true);
  let busy = $state(false);
  let problem = $state("");
  let externalId = $state("TEST-" + crypto.randomUUID().slice(0, 13));
  let variableSymbol = $state("");
  let amount = $state("");
  let paidOn = $state(today());
  let account = $state(untrack(() => accounts[0] ?? ""));
  let picking = $state(false);
  let ignoring = $state(false);
  let selected = $state.raw<Candidate>();
  const difference = $derived(
    row && selected ? selected.settlement!.outstandingHalere - row.amountHalere : 0
  );

  function choose(item: Candidate) {
    problem = "";
    if (row) {
      // Freeze the invoice and balance versions the owner will confirm.
      selected = item;
      return;
    }
    const target = invoiceBankAccount(item);
    if (accounts.includes(target)) account = target;
    else if (item.paymentMethod === "bank")
      problem = "Účet z faktury už není v nastavení. Vyberte účet, na který platba přišla.";
    variableSymbol = item.variableSymbol ?? "";
    amount = priceText(item.settlement!.outstandingHalere);
    picking = false;
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    problem = "";
    busy = true;
    try {
      let result;
      if (row) {
        const key = { organizationId, id: row.id };
        if (ignoring) result = await reviewTransfer({ ...key, action: "ignore" });
        else if (selected)
          result = await reviewTransfer({
            ...key,
            action: "match",
            invoiceId: selected.id,
            version: selected.version,
            paymentVersion: selected.settlement!.paymentVersion,
          });
        else return;
      } else {
        const values = transferFields.safeParse({
          externalId,
          account,
          variableSymbol,
          amountHalere: parsePrice(amount),
          paidOn,
        });
        if (!values.success || paidOn > today()) {
          problem = !parsePrice(amount)
            ? "Zadejte kladnou částku s nejvýše dvěma desetinnými místy."
            : !/^\d{0,10}$/.test(variableSymbol)
              ? "Variabilní symbol může mít nejvýše 10 číslic."
              : !externalId.trim()
                ? "Zadejte ID transakce."
                : "Zkontrolujte účet a datum přijetí platby.";
          return;
        }
        result = await receiveTransfer({ organizationId, ...values.data });
      }
      if (!result.ok) {
        problem =
          result.reason === "access_denied"
            ? "K párování plateb nemáte přístup."
            : row
              ? "Platba nebo faktura se mezitím změnila. Obnovte přehled a zkontrolujte zůstatek."
              : result.reason === "conflict"
                ? "Pod tímto ID už je jiná platba. Pro novou platbu změňte ID."
                : "Zkontrolujte účet a datum přijetí platby.";
        return;
      }
      void getUnreadCount({ organizationId })
        .refresh()
        .catch(() => {});
      await onresult(result.record);
      open = false;
    } catch {
      problem = "Výsledek se nepodařilo ověřit. Zkuste akci znovu se stejnými údaji.";
    } finally {
      busy = false;
    }
  }
</script>

<Dialog.Root
  bind:open={
    () => open,
    (next) => {
      if (!busy) open = next;
    }
  }
  onOpenChangeComplete={(visible) => {
    if (!visible) onclose();
  }}
>
  <Dialog.Content
    class="max-h-[calc(100dvh-2rem)] grid-rows-[minmax(0,1fr)] overflow-hidden p-0 max-sm:h-dvh max-sm:max-h-dvh max-sm:max-w-full max-sm:rounded-none"
    showCloseButton={false}
  >
    <form
      method="post"
      class="grid min-h-0 min-w-0 grid-rows-[minmax(0,1fr)_auto]"
      onsubmit={submit}
      aria-busy={busy}
      novalidate
    >
      <div class="grid min-w-0 content-start gap-5 overflow-y-auto p-4 sm:p-6">
        <Dialog.Header class="pr-8 text-left">
          <Dialog.Title>
            {row ? (ignoring ? "Vyřadit platbu?" : "Kontrola platby") : "Přidat testovací platbu"}
          </Dialog.Title>
          <Dialog.Description class="wrap-anywhere">
            {#if row}
              {money(row.amountHalere)} · {date(row.paidOn)} · {row.account}<br />
              {row.variableSymbol ? "VS " + row.variableSymbol : "Bez VS"} · ID {row.externalId}
            {:else}
              Přesná shoda se rovnou zapíše jako úhrada. Ostatní platby zůstanou ke kontrole.
            {/if}
          </Dialog.Description>
        </Dialog.Header>
        <fieldset class="grid min-w-0 gap-4 text-sm" disabled={busy}>
          {#if row}
            {#if ignoring}
              <p>Platba zůstane v přehledu mezi vyřazenými. Stav faktur se nezmění.</p>
            {:else}
              {#if row.reason}<p class="rounded-lg bg-muted p-3 font-medium">
                  {discrepancyLabel(row)}
                </p>{/if}
              {#if selected}
                <div class="grid gap-2 rounded-lg border p-4 wrap-anywhere">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <p class="font-semibold">
                      {selected.number} · {selected.customer?.fields.name}
                    </p>
                    <Button
                      type="button"
                      variant="link"
                      class="h-auto p-0"
                      onclick={() => (selected = undefined)}
                    >
                      Změnit fakturu
                    </Button>
                  </div>
                  <p>
                    {selected.variableSymbol ? "VS " + selected.variableSymbol : "Bez VS"} · {selected.paymentMethod ===
                    "bank"
                      ? invoiceBankAccount(selected)
                      : "Hotově"} · {date(selected.issueDate)}
                  </p>
                  <p>
                    Zbývá uhradit <strong>{money(selected.settlement!.outstandingHalere)}</strong>
                  </p>
                  {#if selected.variableSymbol !== row.variableSymbol || selected.paymentMethod !== "bank" || invoiceBankAccount(selected) !== row.account || row.paidOn < selected.issueDate}
                    <p class="text-amber-800 dark:text-amber-200">
                      Údaje platby se neshodují s fakturou. Před potvrzením je ověřte.
                    </p>
                  {/if}
                </div>
                <p class="font-medium">
                  {difference > 0
                    ? "Po spárování zbude doplatit " + money(difference) + "."
                    : difference < 0
                      ? "Vznikne přeplatek " + money(-difference) + "."
                      : "Faktura bude plně uhrazena."}
                </p>
              {:else}
                <BankInvoicePicker {organizationId} symbol={row.variableSymbol} onselect={choose} />
              {/if}
            {/if}
          {:else}
            <Button
              type="button"
              variant="outline"
              aria-expanded={picking}
              onclick={() => (picking = !picking)}
            >
              <FileText />
              {picking ? "Skrýt výběr faktury" : "Předvyplnit z faktury"}
            </Button>
            {#if picking}
              <BankInvoicePicker {organizationId} symbol="" onselect={choose} />
            {/if}
            <div class="grid min-w-0 gap-4 sm:grid-cols-2">
              <Field.Field class="min-w-0 gap-2">
                <Field.Label for="bank-amount">Částka v Kč</Field.Label>
                <Input
                  id="bank-amount"
                  inputmode="decimal"
                  bind:value={amount}
                  placeholder="0,00"
                  class="max-md:h-11"
                />
              </Field.Field>
              <Field.Field class="min-w-0 gap-2">
                <Field.Label for="bank-date">Datum přijetí</Field.Label>
                <DatePicker
                  id="bank-date"
                  label="Datum přijetí"
                  bind:value={paidOn}
                  max={today()}
                  disabled={busy}
                />
              </Field.Field>
              <Field.Field class="min-w-0 gap-2">
                <Field.Label for="bank-reference">Variabilní symbol</Field.Label>
                <Input
                  id="bank-reference"
                  inputmode="numeric"
                  bind:value={variableSymbol}
                  maxlength={10}
                  placeholder="Volitelné"
                  class="max-md:h-11"
                />
              </Field.Field>
              <Field.Field class="min-w-0 gap-2">
                <Field.Label for="bank-account">Cílový účet</Field.Label>
                <NativeSelect.Root
                  id="bank-account"
                  bind:value={account}
                  class="w-full max-md:[&_select]:h-11"
                >
                  {#each accounts as value}
                    <NativeSelect.Option {value}>{value}</NativeSelect.Option>
                  {/each}
                </NativeSelect.Root>
              </Field.Field>
            </div>
            <Field.Field class="gap-2">
              <Field.Label for="bank-id">ID transakce</Field.Label>
              <Input id="bank-id" bind:value={externalId} maxlength={100} class="max-md:h-11" />
              <Field.Description>Platbu se stejným ID započítáme jen jednou.</Field.Description>
            </Field.Field>
          {/if}
        </fieldset>
      </div>
      <div class="grid gap-3 border-t p-4 sm:px-6">
        {#if problem}<p role="alert" class="text-destructive text-sm">{problem}</p>{/if}
        <Dialog.Footer class="flex-row flex-wrap items-center justify-end max-md:[&_button]:h-11">
          {#if row && !ignoring}
            <Button
              type="button"
              variant="ghost"
              class="mr-auto px-2"
              disabled={busy}
              onclick={() => {
                ignoring = true;
                problem = "";
              }}
            >
              Vyřadit
            </Button>
          {/if}
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onclick={() => (ignoring ? (ignoring = false) : (open = false))}
          >
            {ignoring ? "Zpět" : "Zrušit"}
          </Button>
          <Button
            type="submit"
            disabled={busy || (!!row && !selected && !ignoring)}
            variant={ignoring ? "destructive" : "default"}
          >
            {busy
              ? "Ukládám…"
              : !row
                ? "Přidat platbu"
                : ignoring
                  ? "Vyřadit platbu"
                  : difference < 0
                    ? "Spárovat s přeplatkem"
                    : "Spárovat"}
          </Button>
        </Dialog.Footer>
      </div>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label="Zavřít"
        class="absolute top-3 right-3"
        disabled={busy}
        onclick={() => (open = false)}
      >
        <X />
      </Button>
    </form>
  </Dialog.Content>
</Dialog.Root>
