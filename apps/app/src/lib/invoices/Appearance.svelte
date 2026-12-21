<script lang="ts">
  import { Check, ExternalLink, QrCode } from "@lucide/svelte";
  import { appearanceColors, type InvoiceAppearance } from "@cinkbot/core/supplier";
  import { czechIban } from "@cinkbot/core/invoice";
  import * as Field from "@cinkbot/ui/field";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import * as RadioGroup from "@cinkbot/ui/radio-group";
  import { Switch } from "@cinkbot/ui/switch";

  let {
    value,
    onchange,
    account,
    bankHref,
    transfer = true,
    compact = false,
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
    ready?: boolean;
    logo?: string | null;
    stamp?: string | null;
    stampOptions?: { saved?: string | null; profile?: string | null };
  } = $props();

  const availableStampId = $derived(stampOptions?.saved ?? stampOptions?.profile);

  const templates = [
    { id: "classic-v1", label: "Klasická", hint: "Částka pod položkami." },
    { id: "bold-v1", label: "Výrazná", hint: "Částka v barevném záhlaví." },
  ] as const;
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
    const choice = templates.find((item) => item.id === template);
    if (choice) onchange({ ...value, template: choice.id });
  }

  function chooseColor(color: string) {
    const choice = swatches.find((item) => item === color);
    if (choice) onchange({ ...value, color: choice });
  }
</script>

{#snippet thumbnail(bold: boolean)}
  <div aria-hidden="true" class="grid place-items-center rounded-md bg-muted p-3">
    <svg
      viewBox="0 0 100 141"
      class="w-full max-w-24 rounded-[3px] bg-white shadow-sm ring-1 ring-black/5"
      style:color={accent}
      fill="currentColor"
    >
      {#if bold}
        <rect width="100" height="43" />
        {#if logo}
          <rect x="7" y="16" width="21" height="11" fill="white" />
          <image href={logo} x="8" y="17" width="19" height="9" />
          <path fill="white" d="M32 10h26v3H32zm0 14h13v2H32zm0 6h30v5H32z" />
        {:else}
          <path fill="white" d="M9 10h26v3H9zm0 14h13v2H9zm0 6h33v5H9z" />
        {/if}
      {:else}
        {#if logo}<image href={logo} x="9" y="9" width="29" height="11" />{/if}
        <path d="M54 10h37v2H54zm0 5h28v4H54zm0 75h37v2H54zm16 6h21v4H70z" />
      {/if}
      {#each [9, 54] as x}
        <g transform={"translate(" + x + " " + (bold ? 53 : 29) + ")"}>
          <rect width="17" height="3" />
          <path opacity=".2" d="M0 6h32v2H0zm0 5h28v2H0zm0 5h20v2H0zm0 10h35v2H0zm0 5h31v2H0z" />
        </g>
      {/each}
      <path
        opacity=".28"
        transform={"translate(9 " + (bold ? 94 : 70) + ")"}
        d="M0 0h82v1H0zm0 6h25v2H0zm43 0h11v2H43zm22 0h17v2H65zM0 13h82v1H0z"
      />
      {#if value.qrPayment}
        <rect x={bold ? 68 : 9} y={bold ? 14 : 90} width="23" height="23" fill="white" />
        <QrCode x={bold ? 70 : 9} y={bold ? 16 : 90} size={19} />
      {/if}
      {#if stamp}<image href={stamp} x="66" y="113" width="25" height="11" />{/if}
      <path opacity=".2" d="M9 128h34v2H9zm61 0h21v2H70z" />
    </svg>
  </div>
{/snippet}

{#if ready && !compact}
  <Field.Set class="min-w-0">
    <Field.Legend variant="label">Šablona faktury</Field.Legend>
    <RadioGroup.Root
      aria-label="Šablona faktury"
      name="template"
      class="grid-cols-2 gap-3"
      value={value.template}
      onValueChange={chooseTemplate}
    >
      {#each templates as template (template.id)}
        <Field.Label
          for={template.id}
          class="has-data-checked:border-primary has-data-checked:ring-primary items-stretch has-data-checked:bg-background has-data-checked:ring-1"
        >
          <Field.Field class="gap-2.5 @max-[24rem]/panel:p-2">
            {@render thumbnail(template.id === "bold-v1")}
            <Field.Title class="gap-2">
              <RadioGroup.Item id={template.id} value={template.id} aria-label={template.label} />
              {template.label}
            </Field.Title>
            <Field.Description class="text-[13px]">{template.hint}</Field.Description>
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
      class="w-full max-md:[&_select]:h-11"
      bind:value={() => value.template, chooseTemplate}
    >
      {#each templates as template}
        <NativeSelect.Option value={template.id} selected={value.template === template.id}>
          {template.label}
        </NativeSelect.Option>
      {/each}
    </NativeSelect.Root>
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
