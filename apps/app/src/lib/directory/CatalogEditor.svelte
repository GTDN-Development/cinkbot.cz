<script lang="ts">
  import { untrack } from "svelte";
  import { catalogFields, type CatalogItem } from "@cinkbot/core/directory";
  import * as Field from "@cinkbot/ui/field";
  import * as InputGroup from "@cinkbot/ui/input-group";
  import { Input } from "@cinkbot/ui/input";
  import { Textarea } from "@cinkbot/ui/textarea";
  import { openCatalogItem, saveCatalogItem } from "../directory.remote.ts";
  import { compareFields } from "./changes.ts";
  import EditorSheet from "./EditorSheet.svelte";
  import { parsePrice, priceText } from "./price.ts";

  let {
    organizationId,
    record,
    onclose,
    onsaved,
    onrefresh,
  }: {
    organizationId: string;
    record: CatalogItem | null;
    onclose: () => void;
    onsaved: (record: CatalogItem) => void;
    onrefresh?: () => void;
  } = $props();

  const { initial, profile } = untrack(() => ({ initial: record, profile: organizationId }));
  const requestId = initial ? undefined : crypto.randomUUID();
  let item = $state.raw(initial);
  function formValues(item: CatalogItem | null) {
    return {
      name: item?.name ?? "",
      description: item?.description ?? "",
      unit: item?.unit ?? "ks",
      price: item ? priceText(item.priceHalere) : "",
    };
  }
  const original = $derived(formValues(item));
  const draft = $state(formValues(initial));
  const dirty = $derived(JSON.stringify(draft) !== JSON.stringify(original));
  const validation = $derived(
    catalogFields.safeParse({
      name: draft.name,
      description: draft.description,
      unit: draft.unit,
      priceHalere: parsePrice(draft.price),
    })
  );
  let submitted = $state(false);
  const invalid = $derived(
    submitted ? (validation.error?.issues.map((issue) => issue.path[0]) ?? []) : []
  );

  async function compare() {
    if (!item) return null;
    const request = openCatalogItem({ organizationId: profile, id: item.id });
    if (request.ready || request.error) await request.refresh();
    const latest = await request;
    if (latest.archived !== item.archived) return null;
    // Compare canonical amounts so "700", "700,00" and "700.00" agree.
    const local = validation.success ? formValues({ ...item, ...validation.data }) : { ...draft };
    return compareFields(
      original,
      local,
      formValues(latest),
      (key) =>
        ({
          name: "Název položky",
          description: "Popis",
          unit: "Jednotka",
          price: "Cena za jednotku (Kč)",
        })[key],
      (merged) => {
        item = latest;
        Object.assign(draft, merged);
      }
    );
  }

  function save() {
    submitted = true;
    if (!validation.success) return;
    const data = { organizationId: profile, ...validation.data };
    return saveCatalogItem(
      item ? { ...data, id: item.id, version: item.version } : { ...data, requestId }
    );
  }
</script>

<EditorSheet
  short
  title={item ? "Upravit položku" : "Přidat položku"}
  description={item
    ? "Položky na uložených fakturách zůstanou beze změny."
    : "Cenu můžete na každé faktuře upravit zvlášť."}
  submitLabel={item ? "Uložit změny" : "Uložit položku"}
  {dirty}
  {save}
  compare={item ? compare : undefined}
  {onsaved}
  {onclose}
  {onrefresh}
>
  <Field.Group class="gap-4">
    <Field.Field class="gap-1.5" data-invalid={invalid.includes("name")}>
      <Field.Label for="catalog-name">Název položky</Field.Label>
      <Input
        id="catalog-name"
        name="name"
        class="max-md:h-11"
        placeholder="Např. Školení BOZP"
        maxlength={200}
        required
        bind:value={draft.name}
        aria-invalid={invalid.includes("name")}
        aria-describedby={invalid.includes("name") ? "catalog-name-error" : undefined}
      />
      {#if invalid.includes("name")}
        <Field.Error id="catalog-name-error">Zadejte název položky.</Field.Error>
      {/if}
    </Field.Field>
    <Field.Field class="gap-1.5" data-invalid={invalid.includes("description")}>
      <Field.Label for="catalog-description">Popis</Field.Label>
      <Textarea
        id="catalog-description"
        name="description"
        placeholder="Nepovinný popis na faktuře"
        maxlength={1000}
        bind:value={draft.description}
        aria-invalid={invalid.includes("description")}
        aria-describedby={invalid.includes("description") ? "catalog-description-error" : undefined}
      />
      {#if invalid.includes("description")}
        <Field.Error id="catalog-description-error">Zkontrolujte popis položky.</Field.Error>
      {/if}
    </Field.Field>
    <div class="grid gap-4 @xs/field-group:grid-cols-[2fr_3fr]">
      <Field.Field class="min-w-0 gap-1.5" data-invalid={invalid.includes("unit")}>
        <Field.Label for="catalog-unit">Jednotka</Field.Label>
        <Input
          id="catalog-unit"
          name="unit"
          class="max-md:h-11"
          placeholder="Např. hodina"
          required
          maxlength={40}
          bind:value={draft.unit}
          aria-invalid={invalid.includes("unit")}
          aria-describedby={invalid.includes("unit") ? "catalog-unit-error" : undefined}
        />
        {#if invalid.includes("unit")}
          <Field.Error id="catalog-unit-error">Zadejte jednotku.</Field.Error>
        {/if}
      </Field.Field>
      <Field.Field class="min-w-0 gap-1.5" data-invalid={invalid.includes("priceHalere")}>
        <Field.Label for="catalog-price">Cena za jednotku</Field.Label>
        <InputGroup.Root class="max-md:h-11">
          <InputGroup.Input
            id="catalog-price"
            name="price"
            inputmode="decimal"
            placeholder="0,00"
            required
            bind:value={draft.price}
            aria-invalid={invalid.includes("priceHalere")}
            aria-describedby={invalid.includes("priceHalere")
              ? "catalog-price-error"
              : "catalog-price-hint"}
          />
          <InputGroup.Addon align="inline-end">
            <InputGroup.Text>Kč</InputGroup.Text>
          </InputGroup.Addon>
        </InputGroup.Root>
        {#if invalid.includes("priceHalere")}
          <Field.Error id="catalog-price-error">
            Zadejte nezápornou cenu v Kč, např. 700,50.
          </Field.Error>
        {:else}
          <Field.Description id="catalog-price-hint" class="text-[13px]">
            Pro položku zdarma zadejte 0.
          </Field.Description>
        {/if}
      </Field.Field>
    </div>
  </Field.Group>
</EditorSheet>
