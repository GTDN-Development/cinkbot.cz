<script lang="ts">
  import { ExternalLink, FileCheck, Settings2 } from "@lucide/svelte";
  import {
    totalsByVatRate,
    calculateDraftTotals,
    invoiceBankAccount,
    paymentQrPayload,
    type Invoice,
    type InvoiceInput,
  } from "@cinkbot/core/invoice";
  import SupplierNotice from "./SupplierNotice.svelte";
  import { Button } from "@cinkbot/ui/button";
  import * as Card from "@cinkbot/ui/card";
  import { Separator } from "@cinkbot/ui/separator";
  import { viewHref } from "../navigation.ts";
  import type { WorkspaceData } from "../workspace.ts";
  import { money } from "./format.ts";
  import { editorPanel, reserveFooter } from "./footer.ts";

  let {
    profile,
    draft,
    issued,
    paidHalere,
    pending,
    unchanged,
    onsave,
    onissue,
    onpreview,
  }: {
    profile: WorkspaceData["profile"];
    draft: InvoiceInput;
    issued: Invoice | null;
    paidHalere: number;
    pending: "save" | "issue" | "preview" | null;
    unchanged: boolean;
    onsave: () => void;
    onissue: () => void;
    onpreview: () => void;
  } = $props();

  const supplier = $derived(draft.supplier.fields);
  const initials = $derived(
    supplier.name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0])
      .join("")
      .toUpperCase()
  );
  const payer = $derived(supplier.vatStatus === "payer");
  const totals = $derived.by(() => {
    try {
      return calculateDraftTotals(draft.items);
    } catch {
      return null;
    }
  });
  const showTax = $derived(payer || issued?.supplier.fields.vatStatus === "payer");
  const qrUnavailable = $derived(
    draft.appearance?.qrPayment &&
      draft.paymentMethod === "bank" &&
      invoiceBankAccount(draft) &&
      totals &&
      draft.items.length > 0 &&
      !paymentQrPayload(invoiceBankAccount(draft), totals.grossHalere, null)
  );
  const amountsChanged = $derived(
    issued &&
      totals &&
      (issued.totals.grossHalere !== totals.grossHalere ||
        issued.totals.vatHalere !== totals.vatHalere ||
        (showTax &&
          JSON.stringify(totalsByVatRate(issued.items)) !==
            JSON.stringify(totalsByVatRate(draft.items))))
  );
</script>

<aside
  aria-label="Souhrn faktury"
  class="min-w-0 lg:sticky lg:top-[calc(var(--header-height)+1.5rem)] lg:col-start-2 lg:row-start-1"
>
  <Card.Root size="sm">
    <Card.Content class="grid gap-1.5">
      <h2 class="text-xs text-muted-foreground">Vystavuje</h2>
      <div class="flex items-center gap-2.5">
        <span
          aria-hidden="true"
          class="bg-primary text-primary-foreground grid size-9 shrink-0 place-items-center rounded-lg text-xs font-semibold"
        >
          {initials}
        </span>
        <div class="min-w-0 flex-1 wrap-anywhere">
          <p class="font-semibold">{supplier.name}</p>
          <p class="text-xs text-muted-foreground">
            {supplier.ico ? "IČO " + supplier.ico + " · " : ""}{payer
              ? "plátce DPH"
              : supplier.vatStatus === "identified"
                ? "identifikovaná osoba"
                : "neplátce DPH"}
          </p>
        </div>
        {#if profile.role === "owner"}
          <Button
            size="icon-sm"
            class="max-md:size-11"
            variant="ghost"
            href={viewHref(profile.slug, "supplier")}
            target="_blank"
            rel="noopener"
            title="Fakturační údaje v nové kartě"
            aria-label="Upravit údaje dodavatele v nové kartě"
          >
            <Settings2 />
          </Button>
        {/if}
      </div>
      <SupplierNotice {profile} {draft} issued={!!issued} />
    </Card.Content>
    <Separator class="max-lg:hidden" />
    <Card.Content
      {@attach reserveFooter}
      data-invoice-actions
      class={[
        editorPanel,
        "@container/actions max-lg:items-center max-sm:grid-cols-2",
        issued
          ? "sm:max-lg:grid-cols-[1fr_1fr_auto]"
          : "sm:max-lg:grid-cols-[minmax(0,1fr)_auto_auto_auto]",
      ]}
    >
      {#if totals && payer}
        <dl
          class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 tabular-nums max-lg:hidden [&>dd]:text-right [&>dt]:text-muted-foreground"
        >
          <dt>Bez DPH</dt>
          <dd>{money(totals.netHalere)}</dd>
          {#each totalsByVatRate(draft.items) as group}
            <dt>DPH {group.rate} %</dt>
            <dd>{money(group.vatHalere)}</dd>
          {/each}
        </dl>
      {/if}
      {#if issued && amountsChanged}
        <div class="min-w-0 wrap-anywhere tabular-nums">
          <p class="text-xs text-muted-foreground">Původně</p>
          <p class="text-xl font-medium tracking-tight lg:mt-1">
            {money(issued.totals.grossHalere)}
          </p>
          {#if showTax}
            <p class="text-xs text-muted-foreground">DPH {money(issued.totals.vatHalere)}</p>
          {/if}
        </div>
      {/if}
      <div class={["min-w-0 wrap-anywhere", issued && !amountsChanged && "max-lg:col-span-2"]}>
        <p class="text-xs text-muted-foreground">
          {amountsChanged ? "Po úpravě" : issued ? "Celkem na faktuře" : "Celkem k úhradě"}
        </p>
        <p
          class="text-xl font-semibold tracking-tight wrap-anywhere tabular-nums lg:mt-1 lg:text-3xl"
        >
          {totals ? money(totals.grossHalere) : "—"}
        </p>
        {#if totals && amountsChanged && showTax}
          <p class="text-xs text-muted-foreground">DPH {money(totals.vatHalere)}</p>
        {:else if totals && payer}
          <p class="text-xs text-muted-foreground lg:hidden">DPH {money(totals.vatHalere)}</p>
        {/if}
      </div>
      {#if paidHalere && totals}
        {@const remaining = totals.grossHalere - paidHalere}
        <p class="text-sm tabular-nums max-lg:col-span-full" role="status">
          Uhrazeno {money(paidHalere)} ·
          <strong>{remaining < 0 ? "Přeplatek" : "Zbývá"} {money(Math.abs(remaining))}</strong>
        </p>
      {/if}
      {#if amountsChanged}
        <p role="status" class="text-xs leading-relaxed text-muted-foreground max-lg:col-span-full">
          Při změně částky nebo DPH může být potřeba opravný doklad.
        </p>
      {/if}
      <div
        class={[
          "grid grid-cols-2 gap-2",
          issued
            ? "max-sm:col-span-2 sm:max-lg:col-start-3 sm:max-lg:row-start-1"
            : "max-lg:contents",
        ]}
      >
        <Button class="max-lg:h-11" variant="outline" onclick={onpreview} disabled={!!pending}>
          {pending === "preview" ? "Připravuji…" : "Náhled"}<ExternalLink />
        </Button>
        <Button
          class="max-lg:h-11"
          variant={issued ? "default" : "outline"}
          aria-keyshortcuts="Control+s Meta+s"
          onclick={onsave}
          disabled={!!pending || unchanged}
        >
          {pending === "save" ? "Ukládám…" : issued ? "Uložit změny" : "Uložit koncept"}
        </Button>
      </div>
      {#if !issued}
        <Button
          size="lg"
          class="h-auto min-h-11 whitespace-normal max-sm:px-1.5 lg:-mt-2"
          disabled={!!pending}
          onclick={onissue}
        >
          <FileCheck class="@max-[21rem]/actions:hidden" />{pending === "issue"
            ? "Vystavuji…"
            : "Vystavit fakturu"}
        </Button>
      {/if}
      {#if qrUnavailable}
        <p role="status" class="text-xs leading-relaxed max-lg:col-span-full">
          Pro tento účet nebo částku nelze vytvořit QR kód.
        </p>
      {/if}
      <p class="text-xs leading-relaxed text-muted-foreground max-lg:hidden">
        {issued
          ? "Předchozí verze zůstane dostupná v historii faktury."
          : "Při vystavení dostane faktura číslo. Odběrateli ji můžete odeslat z detailu faktury."}
      </p>
    </Card.Content>
  </Card.Root>
</aside>
