<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { renderEmailTemplate } from "@cinkbot/core/invoice-email";
  import {
    formatInvoiceNumber,
    formatVariableSymbol,
    type SupplierSettings,
  } from "@cinkbot/core/supplier";
  import * as Field from "@cinkbot/ui/field";
  import * as ToggleGroup from "@cinkbot/ui/toggle-group";
  import { Input } from "@cinkbot/ui/input";
  import { Textarea } from "@cinkbot/ui/textarea";

  let {
    draft = $bindable(),
    ready,
    year,
    fromAddress,
    errors,
  }: {
    draft: SupplierSettings;
    ready: boolean;
    year: number;
    fromAddress: string;
    errors: Partial<Record<keyof SupplierSettings, string>>;
  } = $props();

  const templates = [
    {
      kind: "invoice",
      label: "Faktura",
      subject: "emailSubject",
      body: "emailTemplate",
      bodyLabel: "Text e-mailu s fakturou",
      subjectLabel: "Předmět e-mailu s fakturou",
    },
    {
      kind: "reminder",
      label: "Upomínka",
      subject: "reminderSubject",
      body: "reminderTemplate",
      bodyLabel: "Text upomínky",
      subjectLabel: "Předmět upomínky",
    },
  ] as const;
  let selected = $derived(page.url.hash === "#upominky" ? "reminder" : "invoice");
  function selectTemplate(value: string) {
    if (!value || value === selected) return;
    selected = value;
    // Keep an existing deep link in sync. A repeat visit to the same hash only scrolls.
    if (page.url.hash === "#sablony" || page.url.hash === "#upominky") {
      void goto(value === "reminder" ? "#upominky" : "#sablony", {
        replace: true,
        reset: false,
        state: page.state,
      });
    }
  }
  const sampleNumber = $derived(!errors.nextNumber && !errors.numberPrefix && !errors.numberDigits);
  const preview = $derived(
    templates.map(({ kind, subject, body }) =>
      renderEmailTemplate(kind, draft[subject], draft[body], {
        number: sampleNumber ? formatInvoiceNumber(draft, year) : year + "-001",
        variableSymbol:
          draft.variableSymbol && sampleNumber ? formatVariableSymbol(draft, year) : null,
        dueDate: year + "-05-15",
        amountHalere: kind === "invoice" ? 1250000 : 250000,
        supplierName: draft.name,
        bankAccount: draft.defaultPaymentMethod === "bank" ? draft.bankAccount : "",
      })
    )
  );
</script>

<section id="sablony" tabindex="-1" class="grid min-w-0 gap-4" aria-labelledby="mail-title">
  <div id="upominky" tabindex="-1">
    <h2 class="text-lg font-semibold tracking-tight" id="mail-title">E-mailové šablony</h2>
    <p class="text-sm text-muted-foreground">
      Prázdná pole použijí výchozí text. Před odesláním můžete zprávu upravit.
    </p>
  </div>
  <ToggleGroup.Root
    type="single"
    disabled={!ready}
    aria-label="Typ e-mailu"
    class="bg-secondary w-full max-w-sm rounded-lg p-1 noscript:hidden"
    spacing={1}
    value={selected}
    onValueChange={selectTemplate}
  >
    {#each templates as template (template.kind)}
      <ToggleGroup.Item
        class="h-8 flex-1 px-2 data-[state=on]:bg-background data-[state=on]:shadow-xs max-md:h-11"
        value={template.kind}
      >
        {template.label}
      </ToggleGroup.Item>
    {/each}
  </ToggleGroup.Root>
  {#each templates as template, index (template.kind)}
    {@const subject = template.subject}
    {@const body = template.body}
    {@const example = preview[index]}
    {#if !ready || selected === template.kind || errors[subject] || errors[body]}
      <div
        class={[
          "min-w-0 gap-4",
          !ready && selected !== template.kind ? "hidden noscript:grid" : "grid",
        ]}
      >
        <Field.Field class="min-w-0 gap-1.5" data-invalid={!!errors[subject]}>
          <Field.Label for={subject}>{template.subjectLabel}</Field.Label>
          <Input
            id={subject}
            name={subject}
            bind:value={draft[subject]}
            maxlength={200}
            aria-invalid={!!errors[subject]}
            class="max-md:h-11"
            placeholder={template.kind === "invoice"
              ? "Faktura {číslo} – " + draft.name
              : "Připomenutí úhrady faktury č. {číslo}"}
          />
          {#if errors[subject]}<Field.Error>{errors[subject]}</Field.Error>{/if}
        </Field.Field>
        <Field.Field class="min-w-0 gap-1.5" data-invalid={!!errors[body]}>
          <Field.Label for={body}>{template.bodyLabel}</Field.Label>
          <Textarea
            id={body}
            name={body}
            bind:value={draft[body]}
            maxlength={5000}
            class="min-h-28"
            aria-invalid={!!errors[body]}
            aria-describedby={body + "-hint"}
            placeholder={template.kind === "invoice"
              ? "Dobrý den, v příloze posílám fakturu {číslo} na {částka} se splatností {splatnost}."
              : "Dobrý den, u faktury č. {číslo} zbývá uhradit {částka}."}
          />
          <Field.Description class="text-[13px]" id={body + "-hint"}>
            Do předmětu i zprávy můžete vložit {"{číslo}"}, {"{částka}"} a {"{splatnost}"}.
            {#if template.kind === "reminder"}V upomínce se částka rovná zbývajícímu dluhu.{/if}
          </Field.Description>
          {#if errors[body]}<Field.Error>{errors[body]}</Field.Error>{/if}
        </Field.Field>
        <div
          class="grid min-w-0 gap-3 rounded-lg bg-muted p-4 text-sm wrap-anywhere noscript:hidden"
        >
          <h3 class="font-medium">
            Náhled {template.kind === "invoice" ? "e-mailu s fakturou" : "upomínky"}
            <span class="font-normal text-muted-foreground">· ukázkové údaje</span>
          </h3>
          <dl
            class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-[13px] [&>dt]:text-muted-foreground"
          >
            <dt>Odesílatel</dt>
            <dd>{fromAddress || "Odesílání není nastavené"}</dd>
            <dt>Odpovědi</dt>
            <dd>{draft.email || "Doplňte e-mail ve fakturačním profilu"}</dd>
            <dt>Předmět</dt>
            <dd class="font-medium">{example.subject}</dd>
          </dl>
          <p class="max-h-64 overflow-auto border-t pt-3 whitespace-pre-wrap">{example.message}</p>
          {#if example.subject.length > 200 || example.message.length > 10000}
            <Field.Error>
              Po doplnění údajů může být text příliš dlouhý. Předmět může mít 200 znaků a zpráva 10
              000.
            </Field.Error>
          {/if}
        </div>
      </div>
    {/if}
  {/each}
</section>
