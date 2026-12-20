<script lang="ts">
  import { CircleAlert, ExternalLink } from "@lucide/svelte";
  import { invoiceBankAccount, type InvoiceInput } from "@cinkbot/core/invoice";
  import { missingSupplierFields } from "@cinkbot/core/supplier";
  import * as Alert from "@cinkbot/ui/alert";
  import { Button } from "@cinkbot/ui/button";
  import { viewHref } from "../navigation.ts";
  import type { WorkspaceData } from "../workspace.ts";

  let {
    profile,
    draft,
    issued,
    expanded = false,
    save,
    disabled = false,
  }: {
    profile: WorkspaceData["profile"];
    draft: InvoiceInput;
    issued: boolean;
    expanded?: boolean;
    save?: () => void;
    disabled?: boolean;
  } = $props();

  const owner = $derived(profile.role === "owner");
  const missing = $derived(missingSupplierFields(draft.supplier.fields));
  const bank = $derived(draft.paymentMethod === "bank" && !invoiceBankAccount(draft));
  const list = new Intl.ListFormat("cs-CZ");
  const fields = $derived(
    list.format([
      ...(missing.includes("name") ? ["jméno nebo název"] : []),
      ...(missing.includes("ico") ? ["IČO"] : []),
      ...(missing.some((key) => key === "street" || key === "city" || key === "postalCode")
        ? ["adresa sídla"]
        : []),
      ...(missing.includes("dic") ? ["DIČ"] : []),
      ...(bank ? ["bankovní účet"] : []),
    ])
  );
</script>

{#snippet link(view: "supplier" | "bank", label: string)}
  <a
    class={[
      "font-medium underline underline-offset-2",
      expanded && "inline-flex items-baseline gap-1",
    ]}
    href={viewHref(profile.slug, view)}
    target="_blank"
    rel="noopener"
    title="Otevřít v nové kartě"
  >
    {label}{#if expanded}<ExternalLink class="size-3" aria-hidden="true" />{/if}
  </a>
{/snippet}

{#if missing.length || bank}
  {#if expanded}
    <Alert.Root class="mb-5 gap-y-1.5" variant="destructive">
      <CircleAlert />
      <Alert.Title>Na faktuře chybí {fields}.</Alert.Title>
      <Alert.Description class="grid min-w-0 gap-2 text-foreground!">
        {#if save && !issued}
          <div>Abyste nepřišli o rozpracovanou fakturu, uložte ji nejdřív jako koncept.</div>
        {/if}
        {#if owner}
          <div class="flex flex-wrap gap-x-4 gap-y-2">
            {#if missing.length}{@render link("supplier", "Doplnit fakturační údaje")}{/if}
            {#if bank}{@render link("bank", "Doplnit bankovní účet")}{/if}
          </div>
          <div class="text-muted-foreground">
            Nastavení se otevře v nové kartě. Po návratu zvolte „Porovnat změny“ a použijte nové
            údaje na faktuře.
          </div>
        {:else}
          <div>
            O doplnění údajů požádejte vlastníka profilu. Potom v nabídce Další akce zvolte
            „Zkontrolovat údaje“.
          </div>
        {/if}
        {#if save && !issued}
          <Button class="w-fit max-md:h-11" size="sm" variant="outline" onclick={save} {disabled}>
            Uložit jako koncept
          </Button>
        {/if}
      </Alert.Description>
    </Alert.Root>
  {:else}
    <p class="mt-1 text-[13px] leading-relaxed text-muted-foreground">
      {#if owner}
        {issued ? "Před uložením doplňte" : "Koncept můžete uložit. Před vystavením doplňte"}
        {#if missing.length}{@render link("supplier", "fakturační údaje")}{/if}{missing.length &&
        bank
          ? " a "
          : ""}{#if bank}{@render link("bank", "účet pro převod")}{/if}.
      {:else}
        Požádejte vlastníka profilu o doplnění {missing.length
          ? "fakturačních údajů"
          : ""}{missing.length && bank ? " a " : ""}{bank ? "účtu pro převod" : ""}.
      {/if}
    </p>
  {/if}
{/if}
