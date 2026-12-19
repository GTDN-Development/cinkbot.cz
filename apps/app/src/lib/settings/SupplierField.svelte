<script lang="ts" module>
  import type { SupplierSettings } from "@cinkbot/core/supplier";

  export const fieldLengths = {
    ico: 8,
    dic: 12,
    name: 100,
    subtitle: 200,
    street: 200,
    city: 100,
    postalCode: 6,
    registry: 500,
    email: 254,
    phone: 30,
    numberPrefix: 20,
    bankAccount: 22,
  } satisfies Partial<Record<keyof SupplierSettings, number>>;
  export type TextField = keyof typeof fieldLengths;
</script>

<script lang="ts">
  import { onMount } from "svelte";
  import * as Field from "@cinkbot/ui/field";
  import { Input } from "@cinkbot/ui/input";
  import AresLookup from "./AresLookup.svelte";

  let {
    draft = $bindable(),
    field,
    label,
    placeholder,
    hint,
    error,
    required,
    onloadingchange,
  }: {
    draft: SupplierSettings;
    field: TextField;
    label: string;
    placeholder?: string;
    hint?: string;
    error?: string;
    required?: boolean;
    onloadingchange?: (pending: boolean) => void;
  } = $props();

  const mandatory = $derived(
    field === "name" ||
      (field === "dic" && draft.vatStatus !== "nonpayer") ||
      (field === "numberPrefix" && draft.numberFormat === "custom")
  );
  let ready = $state(false);
  onMount(() => {
    ready = true;
  });
</script>

<Field.Field class="min-w-0 gap-1.5" data-invalid={!!error}>
  <Field.Label for={field}>{label}</Field.Label>
  <div class="flex flex-wrap gap-2">
    <Input
      id={field}
      name={field}
      type={field === "email" ? "email" : field === "phone" ? "tel" : "text"}
      inputmode={field === "ico" || field === "postalCode" ? "numeric" : undefined}
      required={required ?? mandatory}
      maxlength={fieldLengths[field]}
      {placeholder}
      autocomplete="off"
      class={field === "ico" ? "min-w-28 flex-1 max-md:h-11" : "max-md:h-11"}
      aria-invalid={!!error}
      aria-describedby={error ? field + "-error" : hint ? field + "-hint" : undefined}
      bind:value={draft[field]}
    />
    {#if field === "ico" && ready}
      <AresLookup
        {draft}
        organizationId={draft.organizationId}
        {onloadingchange}
        onapply={(fields) => Object.assign(draft, fields)}
      />
    {/if}
  </div>
  {#if error}
    <Field.Error id={field + "-error"}>{error}</Field.Error>
  {/if}
  {#if hint}
    <Field.Description class="text-[13px]" id={field + "-hint"}>{hint}</Field.Description>
  {/if}
</Field.Field>
