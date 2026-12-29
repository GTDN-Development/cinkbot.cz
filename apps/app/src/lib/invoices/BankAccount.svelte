<script lang="ts">
  import { onMount } from "svelte";
  import { accountLabel } from "../account-label.ts";
  import { ExternalLink } from "@lucide/svelte";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import * as Field from "@cinkbot/ui/field";
  import { Button } from "@cinkbot/ui/button";
  import type { getInvoiceBankAccounts } from "../invoices.remote.ts";
  import { viewHref } from "../navigation.ts";
  import type { WorkspaceData } from "../workspace.ts";

  let {
    accounts,
    profile,
    base,
    historical,
    saved,
    override = $bindable(),
  }: {
    accounts: ReturnType<typeof getInvoiceBankAccounts>;
    profile: WorkspaceData["profile"];
    base: string;
    historical: boolean;
    saved?: string | null;
    override: string | null | undefined;
  } = $props();

  const current = $derived(accounts.error ? undefined : accounts.current);
  const available = $derived(
    current ? [current.bankAccount, ...current.additionalBankAccounts].filter(Boolean) : []
  );
  // Retain the original choice even if the owner removed it since the last save.
  const choices = $derived([
    ...new Set([base, ...available, saved, override].filter((value): value is string => !!value)),
  ]);
  const removed = $derived(current && (override || base) && !available.includes(override || base));

  function refresh() {
    void accounts.refresh().catch(() => {
      // Keep the embedded account and expose a retry below.
    });
  }

  onMount(() => {
    if (accounts.ready) refresh();
  });
</script>

<Field.Field class="min-w-0 gap-2">
  <Field.Label for="invoice-account">Bankovní účet</Field.Label>
  <NativeSelect.Root
    id="invoice-account"
    class="w-full min-w-0 [&_select]:truncate max-md:[&_select]:h-11"
    aria-describedby="invoice-account-note"
    bind:value={() => override ?? base, (value) => (override = value === base ? null : value)}
  >
    {#if !base}<NativeSelect.Option value="">Bez účtu</NativeSelect.Option>{/if}
    {#each choices as account (account)}
      <NativeSelect.Option value={account}>
        {accountLabel(account, current?.bankAccountLabels)}{account === current?.bankAccount
          ? " · Výchozí"
          : ""}
      </NativeSelect.Option>
    {/each}
  </NativeSelect.Root>
  <Field.Description id="invoice-account-note" class="text-[13px] wrap-anywhere">
    {#if accounts.error}
      Účty se nepodařilo načíst.
      <Button
        variant="link"
        class="h-auto p-0 text-[13px] underline"
        disabled={accounts.loading}
        onclick={refresh}
      >
        {accounts.loading ? "Načítám…" : "Zkusit znovu"}
      </Button>
    {:else if !current}
      Načítám účty…
    {:else if removed && historical && !override}
      Původní účet se uloží pouze na této faktuře. Do profilu ho přidávat nemusíte.
    {:else if removed}
      {override && override !== saved
        ? "Tento účet už v profilu není. Vyberte jiný."
        : "Tento účet už v profilu není. Zkontrolujte, že je stále platný."}
    {:else if !available.length}
      {profile.role === "owner"
        ? "Přidejte účet v nastavení profilu."
        : "Požádejte vlastníka profilu o přidání účtu."}
    {:else}
      Výběr platí jen pro tuto fakturu.
    {/if}
  </Field.Description>
  {#if profile.role === "owner"}
    <Button
      variant="link"
      class="h-auto w-fit gap-1 p-0 text-[13px] [&_svg]:size-3.5"
      href={viewHref(profile.slug, "bank")}
      target="_blank"
      rel="noopener"
    >
      Spravovat účty <ExternalLink />
    </Button>
  {/if}
</Field.Field>
