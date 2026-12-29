<script lang="ts">
  import { ExternalLink } from "@lucide/svelte";
  import { accountLabel } from "../account-label.ts";
  import { paletteKeys } from "@cinkbot/core/profile-colors";
  import {
    appearanceColors,
    fruitInkFor,
    isFruitInk,
    type InvoiceAppearance,
  } from "@cinkbot/core/supplier";
  import { czechIban } from "@cinkbot/core/invoice";
  import * as Field from "@cinkbot/ui/field";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import * as RadioGroup from "@cinkbot/ui/radio-group";
  import { Switch } from "@cinkbot/ui/switch";

  import TemplatePreview from "./TemplatePreview.svelte";
  import ColorPicker from "../components/ColorPicker.svelte";
  import { colorLabels, type ColorOption } from "../colors.ts";
  import { currentTemplates, templateLabels } from "./templates.ts";

  let {
    value,
    onchange,
    account,
    bankAccountLabels,
    bankHref,
    transfer = true,
    compact = false,
    savedAppearance,
    ready = true,
    logo = null,
    stamp = null,
    stampOptions,
  }: {
    value: InvoiceAppearance;
    onchange: (appearance: InvoiceAppearance) => void;
    account: string;
    bankAccountLabels?: Record<string, string>;
    bankHref?: string;
    transfer?: boolean;
    compact?: boolean;
    savedAppearance?: InvoiceAppearance;
    ready?: boolean;
    logo?: string | null;
    stamp?: string | null;
    stampOptions?: { saved?: string | null; profile?: string | null };
  } = $props();

  const availableStampId = $derived(stampOptions?.saved ?? stampOptions?.profile);

  type Template = InvoiceAppearance["template"];
  const hints = {
    "classic-v3": "Platební údaje a termíny vedle sebe.",
    "compact-v2": "Více položek na jedné stránce.",
    "bold-v2": "Celková částka hned v záhlaví.",
    "classic-v2": "Platba a termíny v jednom bloku.",
    "compact-v1": "Částka na konci faktury.",
    "bold-v1": "Velká částka v záhlaví.",
    "classic-v1": "Původní rozvržení s částkou pod položkami.",
  } satisfies Record<Template, string>;
  const templateIds = Object.keys(templateLabels) as Template[];
  // Keep the saved choice available if the user tries a different layout before saving.
  const templates = $derived(
    templateIds.filter(
      (id) => id in currentTemplates || savedAppearance?.template === id || value.template === id
    )
  );
  type Color = InvoiceAppearance["color"];
  const swatches = $derived.by(() => {
    const options: (ColorOption & { value: Color })[] = paletteKeys.map((key) => ({
      key,
      value: fruitInkFor(key),
    }));
    for (const color of new Set([savedAppearance?.color, value.color])) {
      if (color && !isFruitInk(color)) {
        options.push({ value: color, label: colorLabels[color], hex: appearanceColors[color] });
      }
    }
    return options;
  });

  function chooseTemplate(template: string) {
    const choice = templates.find((item) => item === template);
    if (choice) onchange({ ...value, template: choice });
  }

  function chooseColor(color: string) {
    const choice = swatches.find((item) => item.value === color);
    if (choice) onchange({ ...value, color: choice.value });
  }
</script>

<!-- Keep the preview grid and palette in the first paint. Only the native
     controls submit values when scripting is disabled. -->
{#if !compact}
  <Field.Set class="min-w-0 noscript:hidden">
    <Field.Legend variant="label">Šablona faktury</Field.Legend>
    <RadioGroup.Root
      aria-label={ready ? "Šablona faktury" : undefined}
      name={ready ? "template" : undefined}
      disabled={!ready}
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
            <TemplatePreview
              {template}
              color={value.color}
              {logo}
              {stamp}
              qrPayment={value.qrPayment}
            />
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
{/if}
{#if compact || !ready}
  <Field.Field class={["min-w-0 gap-2", !compact && "hidden noscript:flex"]}>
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
  <Field.Title class="noscript:hidden">
    Barva <span class="font-normal text-muted-foreground">{colorLabels[value.color]}</span>
  </Field.Title>
  <div class="noscript:hidden">
    <ColorPicker
      name="color"
      label="Barva"
      value={value.color}
      options={swatches}
      onchange={chooseColor}
      disabled={!ready}
    />
  </div>
  {#if !isFruitInk(value.color)}
    <Field.Description>
      Uložená barva zachovává původní vzhled faktury. Nové odstíny zvýrazní jen částku a jednu
      linku.
    </Field.Description>
  {/if}
  {#if !ready}
    <Field.Label for="color" class="hidden noscript:flex">Barva</Field.Label>
    <NativeSelect.Root
      id="color"
      name="color"
      class="hidden w-full noscript:block max-md:[&_select]:h-11"
    >
      {#each swatches as { value: color }}
        <NativeSelect.Option value={color} selected={value.color === color}>
          {colorLabels[color]}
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
          Pro účet {accountLabel(account, bankAccountLabels)} nelze vytvořit QR kód. Zkontrolujte číslo
          účtu.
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
    <Switch
      id={ready ? "qrPayment" : undefined}
      class="noscript:hidden"
      disabled={!ready}
      aria-describedby="qr-hint"
      checked={value.qrPayment}
      onCheckedChange={(qrPayment) => onchange({ ...value, qrPayment })}
    />
    {#if !ready}
      <NativeSelect.Root id="qrPayment" name="qrPayment" class="hidden noscript:block">
        <NativeSelect.Option value="yes" selected={value.qrPayment}>Ano</NativeSelect.Option>
        <NativeSelect.Option value="no" selected={!value.qrPayment}>Ne</NativeSelect.Option>
      </NativeSelect.Root>
    {/if}
  </Field.Field>
{/if}
