<script lang="ts">
  import { billingDetails, historicalAccount, type BillingField } from "@cinkbot/core/accounting";
  import * as Field from "@cinkbot/ui/field";
  import { Input } from "@cinkbot/ui/input";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import { Textarea } from "@cinkbot/ui/textarea";
  import InvoiceTagPicker from "./InvoiceTagPicker.svelte";
  import { fieldLabels } from "./source-changes.ts";
  import { availableFields, type Party } from "./corrections.ts";

  let {
    party,
    target,
    edited,
    pending,
    number = $bindable(),
    tag = $bindable(),
    source = $bindable(),
    account = $bindable(),
    fields = $bindable(),
    custom = $bindable(),
  }: {
    party: Party;
    target: string;
    edited: BillingField[];
    pending: boolean;
    number: string;
    tag: string;
    source: string;
    account: string;
    fields: BillingField[];
    custom: Partial<Record<BillingField, string>>;
  } = $props();

  const buyer = $derived("id" in party);
  const direct = $derived(!!target && source === "custom");
  const values: Partial<Record<BillingField, string>> = $derived(party);
  const correctingAccount = $derived(source === "account");
  const errors: Partial<Record<BillingField, string>> = {
    ico: "IČO musí mít 8 číslic.",
    dic: "Zadejte CZ a 8 až 10 číslic.",
    postalCode: "Zadejte pětimístné PSČ.",
    email: "Zadejte platný e-mail.",
    phone: "Zkontrolujte formát telefonu.",
  };
</script>

{#if !buyer && !target}
  <fieldset class="grid min-w-0 gap-3 sm:grid-cols-2" disabled={pending}>
    <Field.Field class="min-w-0 gap-2">
      <Field.Label for="bulk-number">Číslo faktury</Field.Label>
      <Input
        id="bulk-number"
        autocomplete="off"
        class="max-md:h-11"
        placeholder="Např. FB20250001"
        bind:value={number}
        maxlength={200}
      />
    </Field.Field>
    <Field.Field class="min-w-0 gap-2">
      <Field.Label for="bulk-tag">Štítek</Field.Label>
      <InvoiceTagPicker
        triggerId="bulk-tag"
        organizationId={party.organizationId}
        filter={tag}
        onfilter={(name) => (tag = name)}
        refresh={async (previous, next) => {
          if (previous?.name === tag) tag = next?.name ?? "";
        }}
      />
    </Field.Field>
  </fieldset>
{/if}
{#if !buyer}
  <div class="grid min-w-0 gap-2">
    <NativeSelect.Root
      aria-label="Údaje dodavatele"
      class="w-full max-md:[&_select]:h-11"
      bind:value={source}
      disabled={pending}
    >
      <NativeSelect.Option value="custom">
        {target ? "Upravit přímo na faktuře" : "Vlastní údaje"}
      </NativeSelect.Option>
      <NativeSelect.Option value="profile">Převzít z profilu</NativeSelect.Option>
      <NativeSelect.Option value="account">Opravit původní účet</NativeSelect.Option>
    </NativeSelect.Root>
    {#if correctingAccount}
      <p class="text-[13px] text-muted-foreground">
        Jen u převodů uhrazených v plné výši bez přeplatku. Účet v profilu ani úhrady se nezmění.
      </p>
    {:else if direct}
      <p class="text-[13px] text-muted-foreground">
        Změní se jen tato faktura. Údaje v profilu zůstanou stejné.
      </p>
    {/if}
  </div>
{/if}
{#if correctingAccount}
  {@const invalid = !!account && !historicalAccount.safeParse(account).success}
  <Field.Field class="min-w-0 gap-2">
    <Field.Label for="bulk-account">Číslo účtu na původní faktuře</Field.Label>
    <Input
      id="bulk-account"
      bind:value={account}
      disabled={pending}
      autocomplete="off"
      placeholder="Např. 19-2000145399/0800"
      aria-invalid={invalid}
      aria-describedby={invalid ? "bulk-account-error" : "bulk-account-help"}
      class="max-md:h-11"
    />
    {#if invalid}
      <Field.Error id="bulk-account-error">
        Zkontrolujte číslo českého účtu včetně předčíslí a kódu banky.
      </Field.Error>
    {/if}
    <p id="bulk-account-help" class="text-sm text-muted-foreground">
      Zadejte účet podle původního dokladu. Nahradí i účet zvolený přímo na faktuře.
    </p>
  </Field.Field>
{:else}
  <fieldset class="min-w-0" disabled={pending}>
    <legend class="mb-2 text-sm font-medium" class:sr-only={direct}>
      {buyer ? "Údaje z kontaktu" : "Údaje dodavatele"}
    </legend>
    <div class="grid items-start gap-x-5 sm:grid-cols-2">
      {#each availableFields(party) as key (key)}
        {@const editing = direct || (source === "custom" && fields.includes(key))}
        <div class="grid min-w-0 text-sm" class:border-t={!direct}>
          {#if direct}
            <Field.Label for={"correction-" + key} class="mb-2">{fieldLabels[key]}</Field.Label>
          {:else}
            <label class="flex min-w-0 cursor-pointer items-center gap-3 py-2.5">
              <input
                type="checkbox"
                class="accent-primary size-4 shrink-0"
                value={key}
                bind:group={fields}
                aria-label={fieldLabels[key]}
                aria-describedby={source === "profile" ? "value-" + key : undefined}
              />
              <span class="grid min-w-0 gap-0.5">
                <span class="font-medium">{fieldLabels[key]}</span>
                {#if source === "profile"}
                  <span id={"value-" + key} class="text-xs text-muted-foreground">
                    {values[key] || "Vymazat údaj"}
                  </span>
                {/if}
              </span>
            </label>
          {/if}
          {#if editing}
            {@const invalid = !billingDetails.shape[key].safeParse(custom[key]).success}
            {@const cleared = !custom[key]?.trim() && (!direct || edited.includes(key))}
            {@const hint = invalid || cleared ? "supplier-hint-" + key : undefined}
            <div class="grid min-w-0 gap-1 pb-3" class:pl-7={!direct}>
              {#if key === "registry"}
                <Textarea
                  id={"correction-" + key}
                  aria-label={fieldLabels[key]}
                  bind:value={custom[key]}
                  aria-invalid={invalid}
                  aria-describedby={hint}
                />
              {:else}
                <Input
                  id={"correction-" + key}
                  aria-label={fieldLabels[key]}
                  aria-invalid={invalid}
                  aria-describedby={hint}
                  autocomplete="off"
                  inputmode={key === "ico" || key === "postalCode" ? "numeric" : undefined}
                  class="bg-background max-md:h-11"
                  bind:value={custom[key]}
                />
              {/if}
              {#if invalid}
                <Field.Error id={hint}>
                  {errors[key] ??
                    (custom[key]?.trim() ? "Zkontrolujte hodnotu." : "Vyplňte tento údaj.")}
                </Field.Error>
              {:else if cleared}
                <p id={hint} class="text-xs text-muted-foreground">Tento údaj se vymaže.</p>
              {/if}
            </div>
          {/if}
        </div>
      {/each}
    </div>
  </fieldset>
{/if}
