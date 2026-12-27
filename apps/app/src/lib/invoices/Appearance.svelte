<script lang="ts">
  import { Check, ExternalLink } from "@lucide/svelte";
  import { appearanceColors, invoiceAccent, type InvoiceAppearance } from "@cinkbot/core/supplier";
  import { czechIban } from "@cinkbot/core/invoice";
  import * as Field from "@cinkbot/ui/field";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import * as RadioGroup from "@cinkbot/ui/radio-group";
  import { Switch } from "@cinkbot/ui/switch";

  import TemplatePreview from "./TemplatePreview.svelte";
  import { checkColor, colorLabels } from "../colors.ts";
  import { currentTemplates, templateLabels } from "./templates.ts";

  let {
    value,
    onchange,
    account,
    bankHref,
    transfer = true,
    compact = false,
    savedTemplate,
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
    savedTemplate?: InvoiceAppearance["template"];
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
    "classic-v2": "Platba a termíny ve zvýrazněném bloku.",
    "compact-v1": "Částka v barevném pruhu pod položkami.",
    "bold-v1": "Částka v barevném záhlaví.",
    "classic-v1": "Původní rozvržení s částkou pod položkami.",
  } satisfies Record<Template, string>;
  const templateIds = Object.keys(templateLabels) as Template[];
  // Keep the saved choice available if the user tries a different layout before saving.
  const templates = $derived(
    templateIds.filter(
      (id) => id in currentTemplates || savedTemplate === id || value.template === id
    )
  );
  const swatches = Object.keys(appearanceColors) as InvoiceAppearance["color"][];

  function chooseTemplate(template: string) {
    const choice = templates.find((item) => item === template);
    if (choice) onchange({ ...value, template: choice });
  }

  function chooseColor(color: string) {
    const choice = swatches.find((item) => item === color);
    if (choice) onchange({ ...value, color: choice });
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
              accent={invoiceAccent(template, value.color)}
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

<Field.Field class="@container/palette min-w-0 gap-2">
  <Field.Title class="noscript:hidden">
    Barva <span class="font-normal text-muted-foreground">{colorLabels[value.color]}</span>
  </Field.Title>
  <RadioGroup.Root
    name={ready ? "color" : undefined}
    disabled={!ready}
    aria-label={ready ? "Barva" : undefined}
    class="-ml-1.5 max-w-66 grid-cols-6 gap-0 @min-[24.75rem]/palette:max-w-99 @min-[24.75rem]/palette:grid-cols-9 noscript:hidden"
    value={value.color}
    onValueChange={chooseColor}
  >
    {#each swatches as color (color)}
      <span class="relative grid h-11 place-items-center">
        <RadioGroup.Item
          value={color}
          title={colorLabels[color]}
          aria-label={colorLabels[color]}
          style={"background-color: " + appearanceColors[color]}
          class="size-7 border-foreground/15 after:-inset-1 disabled:opacity-100 aria-checked:outline-2 aria-checked:outline-offset-2 aria-checked:outline-foreground aria-checked:outline-solid @min-[16.5rem]/palette:size-8 @min-[16.5rem]/palette:after:-inset-1.5 [&>div]:hidden"
        />
        {#if color === value.color}
          <Check
            aria-hidden="true"
            strokeWidth={3}
            color={checkColor(color)}
            class="pointer-events-none absolute size-4"
          />
        {/if}
      </span>
    {/each}
  </RadioGroup.Root>
  {#if !ready}
    <Field.Label for="color" class="hidden noscript:flex">Barva</Field.Label>
    <NativeSelect.Root
      id="color"
      name="color"
      class="hidden w-full noscript:block max-md:[&_select]:h-11"
    >
      {#each swatches as color}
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
