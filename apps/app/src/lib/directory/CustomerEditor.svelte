<script lang="ts">
  import { untrack } from "svelte";
  import { page } from "$app/state";
  import { ExternalLink } from "@lucide/svelte";
  import { customerFields, type Customer, type CustomerFields } from "@cinkbot/core/directory";
  import * as Field from "@cinkbot/ui/field";
  import { Input } from "@cinkbot/ui/input";
  import { Textarea } from "@cinkbot/ui/textarea";
  import {
    checkCustomerIco,
    lookupCustomer,
    openCustomer,
    saveCustomer,
  } from "../directory.remote.ts";
  import { customerHref } from "../navigation.ts";
  import AresLookup from "../settings/AresLookup.svelte";
  import { compareFields } from "./changes.ts";
  import EditorSheet from "./EditorSheet.svelte";

  let {
    organizationId,
    record,
    invoice = false,
    prefill,
    onclose,
    onsaved,
    onrefresh,
  }: {
    organizationId: string;
    record: Customer | null;
    invoice?: boolean;
    prefill?: Partial<Pick<CustomerFields, "name" | "ico">>;
    onclose: () => void;
    onsaved: (record: Customer) => void;
    onrefresh?: () => void;
  } = $props();

  // Keep the profile and version the user opened even if the list refreshes.
  const { initial, profile, defaults } = untrack(() => ({
    initial: record,
    profile: organizationId,
    defaults: prefill,
  }));
  const requestId = initial ? undefined : crypto.randomUUID();
  let customer = $state.raw(initial);
  function formValues(customer: Customer | null): CustomerFields {
    return {
      name: customer?.name ?? defaults?.name ?? "",
      ico: customer?.ico ?? defaults?.ico ?? "",
      dic: customer?.dic ?? "",
      street: customer?.street ?? "",
      city: customer?.city ?? "",
      postalCode: customer?.postalCode ?? "",
      email: customer?.email ?? "",
      phone: customer?.phone ?? "",
      note: customer?.note ?? "",
    };
  }
  const original = $derived(formValues(customer));
  const draft = $state(formValues(initial));
  const dirty = $derived(JSON.stringify(draft) !== JSON.stringify(original));
  const validation = $derived(customerFields.safeParse(draft));
  let submitted = $state(false);
  let aresPending = $state(false);
  const invalid = $derived(
    submitted ? (validation.error?.issues.map((issue) => issue.path[0]) ?? []) : []
  );

  // This hint is advisory. Only the database can enforce uniqueness at save time.
  let duplicate = $state.raw<Awaited<ReturnType<typeof checkCustomerIco>>["match"]>(null);
  $effect(() => {
    const ico = draft.ico.trim();
    duplicate = null;
    if (ico === customer?.ico || !/^\d{8}$/.test(ico)) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const request = checkCustomerIco({ organizationId: profile, ico });
        if (request.ready || request.error) await request.refresh();
        const { match } = await request;
        if (active && match && match.id !== customer?.id) duplicate = match;
      } catch {
        // A failed hint must not block manual entry.
      }
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  });

  const fields = {
    ico: ["IČO", 8, "IČO musí mít 8 číslic."],
    name: ["Jméno nebo název firmy", 100, "Zadejte jméno nebo název firmy."],
    dic: ["DIČ", 12, "Zadejte CZ a 8 až 10 číslic."],
    street: ["Ulice a číslo", 200, "Zkontrolujte ulici a číslo."],
    city: ["Obec", 100, "Zkontrolujte název obce."],
    postalCode: ["PSČ", 6, "Zadejte pětimístné PSČ."],
    email: ["Kontaktní e-mail", 254, "Zadejte platnou e-mailovou adresu."],
    phone: ["Telefon", 30, "Zkontrolujte formát telefonu."],
  } as const;

  async function compare() {
    if (!customer) return null;
    const request = openCustomer({ organizationId: profile, id: customer.id });
    if (request.ready || request.error) await request.refresh();
    const latest = await request;
    if (latest.archived !== customer.archived) return null;
    const local = validation.success ? validation.data : { ...draft };
    return compareFields(
      original,
      local,
      formValues(latest),
      (key) => (key === "note" ? "Poznámka" : fields[key][0]),
      (merged) => {
        customer = latest;
        Object.assign(draft, merged);
      }
    );
  }

  function save() {
    submitted = true;
    if (!validation.success) return;
    const data = { organizationId: profile, ...validation.data };
    return saveCustomer(
      customer ? { ...data, id: customer.id, version: customer.version } : { ...data, requestId }
    );
  }
</script>

{#snippet field(key: keyof typeof fields, placeholder?: string)}
  {@const [label, maxlength, message] = fields[key]}
  {@const id = "customer-" + key}
  {@const longName = key === "name" && draft.name.length > maxlength}
  {@const error = longName || invalid.includes(key)}
  {@const hint =
    key === "email"
      ? "customer-email-hint"
      : key === "ico" && duplicate
        ? "existing-customer"
        : undefined}
  <Field.Field class="min-w-0 gap-1.5" data-invalid={error}>
    <Field.Label for={id}>{label}</Field.Label>
    <div class="flex flex-wrap gap-2">
      <Input
        {id}
        name={key}
        type={key === "email" ? "email" : key === "phone" ? "tel" : "text"}
        inputmode={key === "ico" || key === "postalCode" ? "numeric" : undefined}
        autocomplete="off"
        required={key === "name"}
        {maxlength}
        {placeholder}
        class={key === "ico" ? "min-w-28 flex-1 max-md:h-11" : "max-md:h-11"}
        bind:value={draft[key]}
        aria-invalid={error}
        aria-describedby={error ? id + "-error" : hint}
      />
      {#if key === "ico"}
        <AresLookup
          {draft}
          organizationId={profile}
          lookup={lookupCustomer}
          onloadingchange={(value) => (aresPending = value)}
          onapply={(details) => Object.assign(draft, details)}
        />
      {/if}
    </div>
    {#if error}
      <Field.Error id={id + "-error"}>
        {longName ? "Zkraťte název na nejvýše " + maxlength + " znaků." : message}
      </Field.Error>
    {:else if key === "email"}
      <Field.Description id={hint} class="text-[13px]">
        Výchozí adresa pro zasílání faktur a upomínek.
      </Field.Description>
    {:else if key === "ico" && duplicate}
      <Field.Description id={hint} role="status">
        Toto IČO už máte uložené
        {duplicate.archived ? "v archivu." : "v kontaktech."}
        <a
          href={customerHref(page.params.slug!, duplicate.id)}
          target="_blank"
          rel="noopener noreferrer"
          class="font-medium text-foreground underline underline-offset-4"
        >
          {duplicate.name}
          <ExternalLink class="inline size-3" />
          <span class="sr-only">(otevře se v nové kartě)</span>
        </a>
      </Field.Description>
    {/if}
  </Field.Field>
{/snippet}

<EditorSheet
  title={invoice ? "Nový odběratel" : customer ? "Upravit kontakt" : "Nový kontakt"}
  description={invoice
    ? "Odběratele uložíme do kontaktů a doplníme na fakturu."
    : customer
      ? "Údaje na uložených fakturách zůstanou beze změny."
      : "Stačí jméno nebo název firmy."}
  submitLabel={invoice ? "Použít na faktuře" : customer ? "Uložit změny" : "Uložit kontakt"}
  {dirty}
  waiting={aresPending}
  {save}
  compare={customer ? compare : undefined}
  {onsaved}
  {onclose}
  {onrefresh}
>
  <Field.Group class="gap-4">
    {@render field("ico", "8 číslic")}
    <div class="grid gap-4 @sm/field-group:grid-cols-[2fr_1fr]">
      {@render field("name")}
      {@render field("dic", "CZ…")}
    </div>
    {@render field("street")}
    <div class="grid grid-cols-[1fr_2fr] gap-4">
      {@render field("postalCode")}
      {@render field("city")}
    </div>
    <div class="grid gap-4 @sm/field-group:grid-cols-2">
      {@render field("email")}
      {@render field("phone")}
    </div>
    {#if !invoice}
      <Field.Field class="gap-1.5" data-invalid={invalid.includes("note")}>
        <Field.Label for="customer-note">Poznámka</Field.Label>
        <Textarea
          id="customer-note"
          name="note"
          maxlength={2000}
          placeholder="Poznámku uvidí i aplikace s přístupem ke kontaktům."
          bind:value={draft.note}
          aria-invalid={invalid.includes("note")}
          aria-describedby={invalid.includes("note") ? "customer-note-error" : undefined}
        />
        {#if invalid.includes("note")}
          <Field.Error id="customer-note-error">Zkontrolujte text poznámky.</Field.Error>
        {/if}
      </Field.Field>
    {/if}
  </Field.Group>
</EditorSheet>
