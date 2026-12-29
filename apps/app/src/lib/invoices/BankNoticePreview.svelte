<script lang="ts">
  import { tick } from "svelte";
  import { ChevronDown, FileSearch, Landmark, X } from "@lucide/svelte";
  import {
    maxNoticeLength,
    noticeBanks,
    noticeComparison,
    parseBankNotice,
  } from "@cinkbot/core/bank-notices";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Dialog from "@cinkbot/ui/dialog";
  import { Switch } from "@cinkbot/ui/switch";
  import { Textarea } from "@cinkbot/ui/textarea";
  import { accountLabel } from "../account-label.ts";
  import { compareTransfer } from "../bank.remote.ts";
  import { discrepancyLabel } from "./bank.ts";
  import { date, money } from "./format.ts";

  let {
    organizationId,
    accounts,
    bankAccountLabels,
    disabled,
  }: {
    organizationId: string;
    accounts: string[];
    bankAccountLabels?: Record<string, string>;
    disabled: boolean;
  } = $props();

  const examples = [
    [
      "Air Bank",
      `zůstatek na účtu Dílna číslo 123457/3030 se zvýšil o částku 4 200,50 CZK. Dostupný zůstatek k 5.3.2025 v 10:34 je 18 096,70 CZK.
Příchozí úhrada z účtu Ateliér číslo 789001/2010
Částka: 4 200,50 CZK
Datum zaúčtování: 5.3.2025
Variabilní symbol: 20250003
Kód transakce: 810000000003`,
    ],
    [
      "Fio banka",
      `zůstatek účtu 789001 se 6.3.2025 v 14:02 zvýšil o 980 CZK.
Další parametry
Typ pohybu: Bezhotovostní příjem
Protistrana: 123457/3030
ID pokynu: 85000000001
Variabilní symbol: 20250004
Aktuální zůstatek: 8 523,70 CZK`,
    ],
    [
      "Denní zůstatek",
      "dostupný zůstatek ke dni 5.3.2025 v 23:59 na účtu s názvem Dílna, číslo 123457/3030 je 17 666,70 CZK.",
    ],
  ] as const;
  const balanceLabels = {
    available: "Disponibilní zůstatek",
    current: "Zůstatek z avíza",
    booked: "Účetní zůstatek",
  };
  type Result = Awaited<ReturnType<typeof compareTransfer>>;
  const outcomes = {
    match: "Účet, variabilní symbol i částka k úhradě souhlasí.",
    duplicate: "Tento pohyb už je mezi testovacími platbami.",
    possible_duplicate: "Podobná úhrada už je v historii faktury. Zkontrolujte duplicitu.",
    conflict: "Pod stejným ID už je uložená jiná testovací platba.",
    unregistered: "Účet z avíza není v tomto profilu nastavený.",
    future: "Datum přijetí platby je v budoucnosti.",
  } satisfies Record<Exclude<Result["status"], "review">, string>;

  let raw = $state("");
  let preview = $state(false);
  let reveal = $state(false);
  let problem = $state("");
  let busy = $state(false);
  let result = $state.raw<Result>();
  let heading = $state<HTMLHeadingElement>();
  let input = $state<HTMLTextAreaElement | null>(null);
  let feedback = $state<HTMLElement>();
  const notice = $derived(preview ? parseBankNotice(raw, reveal, undefined, accounts) : null);
  const transfer = $derived(notice?.transfer);
  const comparison = $derived(notice && noticeComparison(notice));
  let generation = 0;

  async function showFeedback() {
    await tick();
    feedback?.focus({ preventScroll: true });
    feedback?.scrollIntoView({ block: "nearest" });
  }

  function clear() {
    generation++;
    raw = "";
    reveal = preview = busy = false;
    problem = "";
    result = undefined;
  }

  async function inspect(text: string) {
    raw = text;
    preview = true;
    if (!notice) {
      preview = false;
      problem =
        text.length > maxNoticeLength
          ? "Text je příliš dlouhý. Vložte jen obsah jednoho avíza."
          : "Avízo se nepodařilo rozpoznat. Vložte text jedné české zprávy v Kč bez předmětu a přeposlané historie.";
      return showFeedback();
    }
    problem = "";
    await tick();
    heading?.focus();
  }

  async function compare() {
    if (busy || !comparison) return;
    const request = generation;
    busy = true;
    problem = "";
    try {
      const match = await compareTransfer({ organizationId, ...comparison });
      if (request === generation) result = match;
    } catch {
      if (request === generation) problem = "Porovnání se nepodařilo. Zkuste to znovu.";
    } finally {
      if (request === generation) {
        busy = false;
        await showFeedback();
      }
    }
  }
</script>

<Dialog.Root
  onOpenChange={(open) => {
    if (!open) clear();
  }}
>
  <Dialog.Trigger
    {disabled}
    class={buttonVariants({ variant: "outline", class: "max-md:h-11 max-sm:w-full" })}
  >
    <FileSearch /> Náhled avíza
  </Dialog.Trigger>
  <Dialog.Content
    showCloseButton={false}
    class="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-0 wrap-anywhere max-sm:h-dvh max-sm:max-h-dvh max-sm:max-w-full max-sm:rounded-none sm:max-w-lg [@media(max-height:30rem)]:block [@media(max-height:30rem)]:overflow-y-auto"
  >
    <Dialog.Header class="gap-1 border-b p-4 pr-14 text-left sm:pl-5">
      <Dialog.Title>Náhled bankovního avíza</Dialog.Title>
      <Dialog.Description>
        Pouze ke kontrole. Nevytvoří platbu ani nezmění fakturu.
      </Dialog.Description>
    </Dialog.Header>
    <Dialog.Close
      class={buttonVariants({
        variant: "ghost",
        size: "icon-sm",
        class: "absolute top-3 right-3 max-md:size-11",
      })}
    >
      <X /><span class="sr-only">Zavřít</span>
    </Dialog.Close>
    <div class="grid min-w-0 content-start gap-4 overflow-y-auto overscroll-contain p-4 sm:p-5">
      {#if !notice}
        <div class="grid gap-2">
          <label for="notice-text" class="font-medium">Text e-mailu z banky</label>
          <Textarea
            id="notice-text"
            class="h-40 resize-none"
            autocomplete="off"
            spellcheck={false}
            autocapitalize="off"
            bind:ref={input}
            bind:value={raw}
            oninput={() => (problem = "")}
            placeholder="Vložte obsah jednoho avíza bez předmětu…"
          />
          <p class="text-xs text-muted-foreground">
            Text se zpracuje jen v tomto okně. Z vloženého textu nelze ověřit odesílatele.
          </p>
        </div>
        <div class="grid gap-2">
          <p class="font-medium">Vyzkoušet na ukázce</p>
          <div class="flex flex-wrap gap-2">
            {#each examples as [label, body]}
              <Button variant="outline" size="sm" class="max-md:h-11" onclick={() => inspect(body)}>
                {label}
              </Button>
            {/each}
          </div>
        </div>
        <details class="group text-muted-foreground">
          <summary class="flex cursor-pointer items-center gap-1 py-1 hover:text-foreground">
            Které banky lze vyzkoušet? <ChevronDown class="size-4 group-open:rotate-180" />
          </summary>
          <p class="mt-2">{noticeBanks.join(", ")}.</p>
          <p class="mt-1">
            Rozpoznáme jen některé české zprávy v Kč. U části bank lze údaje pouze zobrazit.
          </p>
        </details>
      {:else}
        <div class="grid gap-3 rounded-xl border p-4">
          <h3 class="flex items-center gap-2 font-semibold" bind:this={heading} tabindex="-1">
            <Landmark class="text-primary size-4" />{notice.bank}
          </h3>
          {#if transfer}
            <p class="text-xl font-semibold tabular-nums">{money(transfer.amountHalere)}</p>
          {/if}
          <dl
            class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 tabular-nums [&_dd]:text-right [&_dd]:font-medium [&_dt]:text-muted-foreground"
          >
            <dt>Účet</dt>
            <dd>{accountLabel(notice.account, bankAccountLabels)}</dd>
            {#if transfer}
              <dt>Variabilní symbol</dt>
              <dd>{transfer.variableSymbol || "Neuveden"}</dd>
              <dt>Datum platby</dt>
              <dd>{transfer.paidOn ? date(transfer.paidOn) : "Neuvedeno"}</dd>
              {#if transfer.reference}
                <dt>ID pohybu</dt>
                <dd>{transfer.reference}</dd>
              {/if}
            {/if}
          </dl>
          {#if notice.hasBalance}
            <div class="grid gap-2 border-t pt-3">
              <div class="flex items-center justify-between gap-2">
                <label for="show-notice-balance">Zobrazit zůstatek z avíza</label>
                <Switch id="show-notice-balance" bind:checked={reveal} />
              </div>
              {#if notice.balance}
                {@const balance = notice.balance}
                <div class="grid gap-0.5 rounded-lg bg-muted p-3" aria-live="polite">
                  <span class="text-xs text-muted-foreground">{balanceLabels[balance.kind]}</span>
                  <span class="font-semibold tabular-nums">{money(balance.amountHalere)}</span>
                  <span class="text-xs text-muted-foreground">
                    {balance.date && balance.time
                      ? "Stav k " + date(balance.date) + " v " + balance.time
                      : "Banka neuvedla čas zůstatku."}
                  </span>
                </div>
              {/if}
            </div>
          {/if}
        </div>
        {#if !comparison}
          <p class="text-muted-foreground">
            {#if !transfer}Tato zpráva obsahuje zůstatek bez příchozí úhrady.
            {:else if transfer.ownTransfer}Převod mezi vlastními účty. Po přijetí by zůstal ke
              kontrole.
            {:else if transfer.uncertainDirection}Nelze ověřit směr platby.
            {:else if notice.account.includes("*")}Číslo účtu je částečně skryté.
            {:else}Pro porovnání potřebujeme datum přijetí i variabilní symbol.{/if}
          </p>
        {:else}
          {#if !transfer?.reference}
            <p class="text-muted-foreground">
              Bez ID pohybu nelze spolehlivě vyloučit duplicitní platbu.
            </p>
          {/if}
          {#if result}
            <div
              class="bg-accent text-accent-foreground grid scroll-m-4 gap-1 rounded-lg p-3"
              role="status"
              tabindex="-1"
              bind:this={feedback}
            >
              {#if result.invoiceNumber}<span class="font-semibold">
                  Faktura {result.invoiceNumber}
                </span>{/if}
              <span>
                {result.status === "review"
                  ? discrepancyLabel({
                      reason: result.reason ?? null,
                      expectedHalere: result.expectedHalere ?? null,
                      amountHalere: comparison.amountHalere,
                    })
                  : outcomes[result.status]}
              </span>
            </div>
          {:else}
            <p class="text-xs text-muted-foreground">
              Při porovnání odešleme na server jen číslo účtu, částku, datum, variabilní symbol a
              případné ID pohybu. Zůstatek zůstane v tomto okně.
            </p>
          {/if}
        {/if}
      {/if}
      {#if problem}<p
          role="alert"
          class="text-destructive scroll-m-4"
          tabindex="-1"
          bind:this={feedback}
        >
          {problem}
        </p>{/if}
    </div>
    <Dialog.Footer class="border-t p-4 sm:px-5 max-md:[&_button]:h-11">
      {#if notice}
        <Button
          variant="outline"
          onclick={async () => {
            clear();
            await tick();
            input?.focus();
          }}
        >
          Jiné avízo
        </Button>
        {#if comparison && !result}
          <Button disabled={busy} onclick={compare}>
            {busy ? "Porovnávám…" : "Porovnat s fakturami"}
          </Button>
        {:else}
          <Dialog.Close class={buttonVariants()}>Hotovo</Dialog.Close>
        {/if}
      {:else}
        <Button disabled={!raw.trim()} onclick={() => inspect(raw)}>Načíst avízo</Button>
      {/if}
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
