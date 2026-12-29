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
    defaultUnit: 40,
    bankAccount: 22,
  } satisfies Partial<Record<keyof SupplierSettings, number>>;
  export type TextField = keyof typeof fieldLengths;
</script>

<script lang="ts">
  import * as Field from "@cinkbot/ui/field";
  import { Input } from "@cinkbot/ui/input";
  import AresLookup from "./AresLookup.svelte";
  import type { SupplierEditor } from "./editor.svelte.ts";

  let {
    editor,
    field,
    label,
    placeholder,
    hint,
    error,
    required,
  }: {
    editor: SupplierEditor;
    field: TextField;
    label: string;
    placeholder?: string;
    hint?: string;
    error?: string;
    required?: boolean;
  } = $props();

  const draft = $derived(editor.draft);
  const mandatory = $derived(
    field === "name" ||
      (field === "dic" && draft.vatStatus !== "nonpayer") ||
      (field === "numberPrefix" &&
        draft.numberFormat === "custom" &&
        !["/", "."].includes(draft.numberSeparator))
  );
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
      class={field === "ico" ? "min-w-25 flex-1 max-md:h-11" : "max-md:h-11"}
      aria-invalid={!!error}
      aria-describedby={error ? field + "-error" : hint ? field + "-hint" : undefined}
      bind:value={draft[field]}
    />
    {#if field === "ico"}
      <AresLookup
        {draft}
        organizationId={draft.organizationId}
        onloadingchange={(value) => (editor.aresPending = value)}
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
