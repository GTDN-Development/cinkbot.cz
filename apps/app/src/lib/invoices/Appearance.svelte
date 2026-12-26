<script lang="ts">
  import { Check, ExternalLink } from "@lucide/svelte";
  import { appearanceColors, type InvoiceAppearance } from "@cinkbot/core/supplier";
  import { czechIban } from "@cinkbot/core/invoice";
  import * as Field from "@cinkbot/ui/field";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import * as RadioGroup from "@cinkbot/ui/radio-group";
  import { Switch } from "@cinkbot/ui/switch";

  import TemplatePreview from "./TemplatePreview.svelte";
  import { templateLabels } from "./templates.ts";

  let {
    value,
    onchange,
    account,
    bankHref,
    transfer = true,
    compact = false,
    allowOriginalTemplate = false,
    ready = true,
    logo = null,
    stamp = null,
    stampOptions,
  }: {
    value: InvoiceAppearance;
    onchange: (appearance: InvoiceAppearance) => void;
    account: string;
    bankHref?: string;
    transfer?: boolean;
    compact?: boolean;
    allowOriginalTemplate?: boolean;
    ready?: boolean;
    logo?: string | null;
    stamp?: string | null;
    stampOptions?: { saved?: string | null; profile?: string | null };
  } = $props();

  const availableStampId = $derived(stampOptions?.saved ?? stampOptions?.profile);

  type Template = InvoiceAppearance["template"];
  const hints = {
    "classic-v2": "Platba a termíny ve zvýrazněném bloku.",
    "compact-v1": "Více položek na jedné stránce.",
    "bold-v1": "Částka v barevném záhlaví.",
    "classic-v1": "Původní rozvržení s částkou pod položkami.",
  } satisfies Record<Template, string>;
  const templateIds = Object.keys(templateLabels) as Template[];
  // Keep the saved choice available if the user tries a different layout before saving.
  const templates = $derived(
    templateIds.filter(
      (id) => id !== "classic-v1" || allowOriginalTemplate || value.template === id
    )
  );
  const colors = {
    plum: "Švestková",
    graphite: "Grafitová",
    navy: "Modrá",
    forest: "Zelená",
    rust: "Cihlová",
  } satisfies Record<InvoiceAppearance["color"], string>;
  const swatches = Object.keys(colors) as InvoiceAppearance["color"][];
  const accent = $derived(appearanceColors[value.color]);

  function chooseTemplate(template: string) {
    const choice = templates.find((item) => item === template);
    if (choice) onchange({ ...value, template: choice });
  }

  function chooseColor(color: string) {
    const choice = swatches.find((item) => item === color);
    if (choice) onchange({ ...value, color: choice });
  }
</script>

{#if ready && !compact}
  <Field.Set class="min-w-0">
    <Field.Legend variant="label">Šablona faktury</Field.Legend>
    <RadioGroup.Root
      aria-label="Šablona faktury"
      name="template"
      class="grid-cols-1 gap-3 @min-[29rem]/panel:grid-cols-3"
      value={value.template}
      onValueChange={chooseTemplate}
    >
      {#each templates as template (template)}
        <Field.Label
          for={template}
          class="has-data-checked:border-primary has-data-checked:ring-primary min-w-0 cursor-pointer items-stretch has-data-checked:bg-background has-data-checked:ring-1"
        >
          <Field.Field
            orientation="horizontal"
            class="gap-3 @min-[29rem]/panel:flex-col @min-[29rem]/panel:items-stretch"
          >
            <TemplatePreview {template} {accent} {logo} {stamp} qrPayment={value.qrPayment} />
            <div class="min-w-0 space-y-1">
              <Field.Title>
                <RadioGroup.Item
                  id={template}
                  value={template}
                  aria-label={templateLabels[template]}
                  aria-describedby={template + "-hint"}
                />
                {templateLabels[template]}
              </Field.Title>
              <Field.Description id={template + "-hint"} class="text-[13px]">
                {hints[template]}
              </Field.Description>
            </div>
          </Field.Field>
        </Field.Label>
      {/each}
    </RadioGroup.Root>
  </Field.Set>
{:else}
  <Field.Field class="min-w-0 gap-2">
    <Field.Label for="template">Šablona faktury</Field.Label>
    <NativeSelect.Root
      id="template"
      name="template"
      aria-describedby="template-hint"
      class="w-full max-md:[&_select]:h-11"
      bind:value={() => value.template, chooseTemplate}
    >
      {#each templates as template}
        <NativeSelect.Option value={template} selected={value.template === template}>
          {templateLabels[template]}
        </NativeSelect.Option>
      {/each}
    </NativeSelect.Root>
    <Field.Description id="template-hint" class="text-[13px]">
      {hints[value.template]}
    </Field.Description>
  </Field.Field>
{/if}

<Field.Field class="min-w-0 gap-2">
  {#if ready}
    <Field.Title>
      Barva <span class="font-normal text-muted-foreground">{colors[value.color]}</span>
    </Field.Title>
    <RadioGroup.Root
      name="color"
      aria-label="Barva"
      class="-ml-1.5 flex flex-wrap gap-0"
      value={value.color}
      onValueChange={chooseColor}
    >
      {#each swatches as color}
        <span class="relative grid size-11 place-items-center">
          <RadioGroup.Item
            value={color}
            title={colors[color]}
            aria-label={colors[color]}
            style={"background-color: " + appearanceColors[color]}
            class="size-8 border-none after:-inset-1.5 data-checked:outline-2 data-checked:outline-offset-2 data-checked:outline-foreground [&>div]:hidden"
          />
          {#if color === value.color}
            <Check aria-hidden="true" class="pointer-events-none absolute size-4 text-white" />
          {/if}
        </span>
      {/each}
    </RadioGroup.Root>
  {:else}
    <Field.Label for="color">Barva</Field.Label>
    <NativeSelect.Root id="color" name="color" class="w-full">
      {#each swatches as color}
        <NativeSelect.Option value={color} selected={value.color === color}>
          {colors[color]}
        </NativeSelect.Option>
      {/each}
    </NativeSelect.Root>
  {/if}
</Field.Field>

{#if stampOptions?.saved && stampOptions.profile && stampOptions.saved !== stampOptions.profile}
  <Field.Field class="col-span-full min-w-0 gap-2">
    <Field.Label for="includeStamp">Razítko a podpis</Field.Label>
    <NativeSelect.Root
      id="includeStamp"
      class="w-full max-md:[&_select]:h-11"
      bind:value={() => value.stampId ?? "", (id) => onchange({ ...value, stampId: id || null })}
    >
      <NativeSelect.Option value={stampOptions.saved}>Ponechat původní obrázek</NativeSelect.Option>
      <NativeSelect.Option value={stampOptions.profile}>Převzít z nastavení</NativeSelect.Option>
      <NativeSelect.Option value="">Bez razítka a podpisu</NativeSelect.Option>
    </NativeSelect.Root>
  </Field.Field>
{:else if availableStampId}
  <Field.Field orientation="horizontal" class="col-span-full justify-between">
    <Field.Content>
      <Field.Label for="includeStamp">Razítko a podpis</Field.Label>
      <Field.Description id="stamp-hint" class="text-[13px]">
        Zobrazit pod celkovou částkou na této faktuře.
      </Field.Description>
    </Field.Content>
    <Switch
      id="includeStamp"
      aria-describedby="stamp-hint"
      checked={!!value.stampId}
      onCheckedChange={(checked) =>
        onchange({ ...value, stampId: checked ? availableStampId : null })}
    />
  </Field.Field>
{/if}

{#if transfer}
  <Field.Field orientation="horizontal" class="col-span-full justify-between">
    <Field.Content>
      <Field.Label for="qrPayment">QR platba</Field.Label>
      <Field.Description id="qr-hint" class="text-[13px]">
        {#if value.qrPayment && !account}
          Pro QR platbu nejdřív doplňte bankovní účet.
        {:else if value.qrPayment && !czechIban(account)}
          Pro účet {account} nelze vytvořit QR kód. Zkontrolujte číslo účtu.
        {:else if !value.qrPayment}
          Odběratel zadá platební údaje ručně.
        {:else}
          QR kód se zobrazí ve výsledném PDF při platbě převodem.
        {/if}
        {#if value.qrPayment && !czechIban(account)}
          {#if bankHref}
            <a
              class="inline-flex items-baseline gap-1 font-medium underline underline-offset-2"
              href={bankHref}
              target="_blank"
              rel="noopener"
              title="Otevřít v nové kartě"
            >
              {account ? "Zkontrolovat účty" : "Doplnit účet"}
              <ExternalLink class="size-3" aria-hidden="true" />
            </a>
          {:else}
            O úpravu účtu požádejte vlastníka profilu.
          {/if}
        {/if}
      </Field.Description>
    </Field.Content>
    {#if ready}
      <Switch
        id="qrPayment"
        aria-describedby="qr-hint"
        checked={value.qrPayment}
        onCheckedChange={(qrPayment) => onchange({ ...value, qrPayment })}
      />
    {:else}
      <NativeSelect.Root id="qrPayment" name="qrPayment">
        <NativeSelect.Option value="yes" selected={value.qrPayment}>Ano</NativeSelect.Option>
        <NativeSelect.Option value="no" selected={!value.qrPayment}>Ne</NativeSelect.Option>
      </NativeSelect.Root>
    {/if}
  </Field.Field>
{/if}
