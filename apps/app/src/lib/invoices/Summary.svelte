<script lang="ts">
  import { Eye, FileCheck, LoaderCircle, Settings2 } from "@lucide/svelte";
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
  import { money, wrapAmount } from "./format.ts";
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
        "@container/actions",
        issued
          ? "max-sm:grid-cols-2 sm:max-lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
          : "max-lg:items-center max-sm:grid-cols-4 sm:max-lg:grid-cols-[minmax(0,1fr)_auto_auto_auto]",
      ]}
    >
      {#if totals && payer}
        <dl
          class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 wrap-anywhere tabular-nums max-lg:hidden [&>dd]:text-right [&>dt]:text-muted-foreground"
        >
          <dt>Bez DPH</dt>
          <dd>{wrapAmount(money(totals.netHalere))}</dd>
          {#each totalsByVatRate(draft.items) as group}
            <dt>DPH {group.rate} %</dt>
            <dd>{wrapAmount(money(group.vatHalere))}</dd>
          {/each}
        </dl>
      {/if}
      {#if issued && amountsChanged}
        <div class="min-w-0 wrap-anywhere tabular-nums">
          <p class="text-xs text-muted-foreground">Původně</p>
          <p
            class="text-xl font-medium tracking-tight text-balance lg:mt-1 max-lg:@max-xs/actions:text-base"
          >
            {wrapAmount(money(issued.totals.grossHalere))}
          </p>
          {#if showTax}
            <p class="text-xs text-muted-foreground">
              DPH {wrapAmount(money(issued.totals.vatHalere))}
            </p>
          {/if}
        </div>
      {/if}
      <div
        class={[
          "min-w-0 wrap-anywhere",
          issued
            ? !amountsChanged && "max-lg:col-span-2"
            : "max-sm:col-span-2 max-sm:@max-xs/actions:col-span-3",
        ]}
      >
        <p class="text-xs text-muted-foreground">
          {amountsChanged ? "Po úpravě" : issued ? "Celkem na faktuře" : "Celkem k úhradě"}
        </p>
        <p
          class={[
            "text-xl font-semibold tracking-tight text-balance wrap-anywhere tabular-nums lg:mt-1 lg:text-3xl",
            amountsChanged && "max-lg:@max-xs/actions:text-base",
          ]}
        >
          {totals ? wrapAmount(money(totals.grossHalere)) : "—"}
        </p>
        {#if totals && amountsChanged && showTax}
          <p class="text-xs text-muted-foreground">DPH {wrapAmount(money(totals.vatHalere))}</p>
        {:else if totals && payer}
          <p class="text-xs text-muted-foreground lg:hidden">
            DPH {wrapAmount(money(totals.vatHalere))}
          </p>
        {/if}
      </div>
      {#if paidHalere && totals}
        {@const remaining = totals.grossHalere - paidHalere}
        <p class="text-sm wrap-anywhere tabular-nums max-lg:col-span-full" role="status">
          Uhrazeno {wrapAmount(money(paidHalere))} ·
          <strong>
            {remaining < 0 ? "Přeplatek" : "Zbývá"}
            {wrapAmount(money(Math.abs(remaining)))}
          </strong>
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
            ? "max-sm:col-span-2 sm:max-lg:col-start-3 sm:max-lg:row-start-1 sm:max-lg:self-center"
            : "max-lg:contents",
        ]}
      >
        <Button
          class={[
            "max-lg:h-11",
            !issued &&
              "max-sm:col-span-2 max-sm:@max-xs/actions:col-span-1 max-sm:@max-xs/actions:px-0",
          ]}
          variant="outline"
          title="Náhled PDF v nové kartě"
          onclick={onpreview}
          aria-busy={pending === "preview"}
          disabled={!!pending}
        >
          {#if pending === "preview"}
            <LoaderCircle class="animate-spin motion-reduce:animate-none" />
          {:else}
            <Eye />
          {/if}
          <span class={issued ? undefined : "max-sm:@max-xs/actions:sr-only"}>Náhled</span>
        </Button>
        <Button
          class={[
            "whitespace-normal max-lg:h-auto max-lg:min-h-11 max-sm:px-1 @max-3xs/actions:text-[0.8rem]",
            !issued && "max-sm:col-span-2",
          ]}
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
          class="h-auto min-h-11 whitespace-normal max-sm:col-span-2 max-sm:px-1 lg:-mt-2 @max-3xs/actions:text-[0.8rem]"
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
