<script lang="ts">
  import { ExternalLink, FileCheck, Settings2 } from "@lucide/svelte";
  import {
    invoiceBankAccount,
    totalsByVatRate,
    calculateDraftTotals,
    type Invoice,
    type InvoiceInput,
  } from "@cinkbot/core/invoice";
  import { missingSupplierFields } from "@cinkbot/core/supplier";
  import { Button } from "@cinkbot/ui/button";
  import * as Card from "@cinkbot/ui/card";
  import { Separator } from "@cinkbot/ui/separator";
  import { viewHref } from "../navigation.ts";
  import type { WorkspaceData } from "../workspace.ts";
  import { money } from "./format.ts";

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
  const missingAddress = $derived(missingSupplierFields(supplier).length > 0);
  const missingBank = $derived(draft.paymentMethod === "bank" && !invoiceBankAccount(draft));
  const totals = $derived.by(() => {
    try {
      return calculateDraftTotals(draft.items);
    } catch {
      return null;
    }
  });
  const showTax = $derived(payer || issued?.supplier.fields.vatStatus === "payer");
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
      {#if missingAddress || missingBank}
        <p class="mt-1 text-[13px] leading-relaxed text-muted-foreground">
          {#if profile.role === "owner"}
            {issued ? "Před uložením doplňte" : "Koncept můžete uložit. Před vystavením doplňte"}
            {#if missingAddress}<a
                class="font-medium underline underline-offset-2"
                href={viewHref(profile.slug, "supplier")}
                target="_blank"
                rel="noopener"
              >
                fakturační údaje
              </a>{/if}{missingAddress && missingBank ? " a " : ""}{#if missingBank}<a
                class="font-medium underline underline-offset-2"
                href={viewHref(profile.slug, "bank")}
                target="_blank"
                rel="noopener"
              >
                účet pro převod
              </a>{/if}.
          {:else}
            Požádejte vlastníka profilu o doplnění {missingAddress
              ? "fakturačních údajů"
              : ""}{missingAddress && missingBank ? " a " : ""}{missingBank
              ? "účtu pro převod"
              : ""}.
          {/if}
        </p>
      {/if}
    </Card.Content>
    <Separator class="max-lg:hidden" />
    <Card.Content
      class="grid gap-4 max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-10 max-lg:grid-cols-2 max-lg:items-center max-lg:gap-2 max-lg:border-t max-lg:bg-background max-lg:pt-3 max-lg:pb-[calc(env(safe-area-inset-bottom)+.75rem)]"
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
        <p class="text-sm tabular-nums max-lg:col-span-2" role="status">
          Uhrazeno {money(paidHalere)} ·
          <strong>{remaining < 0 ? "Přeplatek" : "Zbývá"} {money(Math.abs(remaining))}</strong>
        </p>
      {/if}
      {#if amountsChanged}
        <p role="status" class="text-xs leading-relaxed text-muted-foreground max-lg:col-span-2">
          Při změně částky nebo DPH může být potřeba opravný doklad.
        </p>
      {/if}
      {#if !issued}
        <Button size="lg" class="h-11 max-sm:px-1.5" disabled={!!pending} onclick={onissue}>
          <FileCheck class="max-[23rem]:hidden" />{pending === "issue"
            ? "Vystavuji…"
            : "Vystavit fakturu"}
        </Button>
      {/if}
      <div class={["grid grid-cols-2 gap-2 max-lg:col-span-2", !issued && "lg:-mt-2"]}>
        <Button
          class="max-lg:h-11"
          variant={issued ? "default" : "outline"}
          aria-keyshortcuts="Control+s Meta+s"
          onclick={onsave}
          disabled={!!pending || unchanged}
        >
          {pending === "save" ? "Ukládám…" : issued ? "Uložit změny" : "Uložit koncept"}
        </Button>
        <Button class="max-lg:h-11" variant="outline" onclick={onpreview} disabled={!!pending}>
          {pending === "preview" ? "Připravuji…" : "Náhled"}<ExternalLink />
        </Button>
      </div>
      <p class="text-xs leading-relaxed text-muted-foreground max-lg:hidden">
        {issued
          ? "Předchozí verze zůstane dostupná v historii faktury."
          : "Číslo dostane faktura až při vystavení. Potom si ji můžete stáhnout jako PDF."}
      </p>
    </Card.Content>
  </Card.Root>
</aside>
