<script lang="ts">
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { ChevronDown, Eye, Plus } from "@lucide/svelte";
  import { renderEmailTemplate } from "@cinkbot/core/invoice-email";
  import { formatInvoiceNumber, formatVariableSymbol } from "@cinkbot/core/supplier";
  import { buttonVariants } from "@cinkbot/ui/button";
  import * as DropdownMenu from "@cinkbot/ui/dropdown-menu";
  import * as Field from "@cinkbot/ui/field";
  import * as ToggleGroup from "@cinkbot/ui/toggle-group";
  import { Input } from "@cinkbot/ui/input";
  import { Textarea } from "@cinkbot/ui/textarea";
  import type { SupplierEditor } from "./editor.svelte.ts";

  let {
    editor,
    ready,
    fromAddress,
  }: {
    editor: SupplierEditor;
    ready: boolean;
    fromAddress: string;
  } = $props();

  const draft = $derived(editor.draft);
  const errors = $derived(editor.validation.errors);
  const year = $derived(draft.seriesYear);
  const templates = [
    {
      kind: "invoice",
      label: "Faktura",
      subject: "emailSubject",
      body: "emailTemplate",
      suffix: "e-mailu s fakturou",
    },
    {
      kind: "reminder",
      label: "Upomínka",
      subject: "reminderSubject",
      body: "reminderTemplate",
      suffix: "upomínky",
    },
  ] as const;
  type Template = (typeof templates)[number];
  type MailField = Template["subject" | "body"];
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

  let pendingInsert: { field: MailField; token: string } | undefined;
  let noSpace = $state<{ field: MailField; value: string }>();
  function insert(field: MailField, token: string) {
    const input = document.getElementById(field);
    if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) return;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    const next = input.value.slice(0, start) + token + input.value.slice(end);
    input.focus();
    // Reject the whole replacement if the placeholder would be truncated.
    if (next.length > input.maxLength) {
      noSpace = { field, value: input.value };
      return;
    }
    noSpace = undefined;
    // Only the native editing command records the replacement in the browser's undo stack.
    if (document.activeElement === input) {
      input.setSelectionRange(start, end);
      try {
        document.execCommand?.("insertText", false, token);
      } catch {
        // Fall back to the exact replacement below if the browser blocks this command.
      }
    }
    if (input.value !== next) {
      input.value = next;
      input.setSelectionRange(start + token.length, start + token.length);
    }
    draft[field] = input.value;
  }

  // WebKit needs an explicit tab stop to scroll a long preview with the keyboard.
  function previewScroll(node: HTMLElement) {
    const observer = new ResizeObserver(() => {
      if (node.scrollHeight > node.clientHeight) node.tabIndex = 0;
      else node.removeAttribute("tabindex");
    });
    observer.observe(node);
    observer.observe(node.firstElementChild!);
    return () => observer.disconnect();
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

{#snippet fieldHeader(template: Template, field: MailField)}
  {@const subject = template.subject === field}
  <div class="flex items-center justify-between gap-2">
    <Field.Label for={field}>
      <span>
        {subject ? "Předmět" : "Text"}
        <span class={selected === template.kind ? "sr-only noscript:not-sr-only" : ""}>
          {template.suffix}
        </span>
      </span>
    </Field.Label>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        type="button"
        aria-label={subject ? "Vložit údaj do předmětu" : "Vložit údaj do textu"}
        class={buttonVariants({
          size: "xs",
          variant: "ghost",
          class: "-mr-2 text-[13px] text-muted-foreground max-md:-my-1 max-md:h-11 noscript:hidden",
        })}
      >
        <Plus />Vložit údaj
      </DropdownMenu.Trigger>
      <DropdownMenu.Content
        align="end"
        class="w-60"
        onCloseAutoFocus={(event) => {
          if (pendingInsert?.field !== field) return;
          event.preventDefault();
          insert(field, pendingInsert.token);
          pendingInsert = undefined;
        }}
      >
        {#each [["Číslo faktury", "{číslo}"], [template.kind === "invoice" ? "Částka" : "Zbývá uhradit", "{částka}"], ["Datum splatnosti", "{splatnost}"]] as [name, token]}
          <DropdownMenu.Item
            class="justify-between max-md:min-h-11"
            onSelect={() => (pendingInsert = { field, token })}
          >
            {name}
            <span class="text-xs text-muted-foreground">{token}</span>
          </DropdownMenu.Item>
        {/each}
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  </div>
{/snippet}

{#snippet fieldError(field: MailField)}
  {#if errors[field]}
    <Field.Error id={field + "-error"}>{errors[field]}</Field.Error>
  {:else if noSpace?.field === field && noSpace.value === draft[field]}
    <Field.Error role="alert">Údaj se nevejde. Zkraťte text a zkuste to znovu.</Field.Error>
  {/if}
{/snippet}

<section
  id="sablony"
  tabindex="-1"
  data-settings-section
  class="grid min-w-0 gap-4"
  aria-labelledby="mail-title"
>
  <div id="upominky" tabindex="-1" data-settings-section>
    <h2 class="text-lg font-semibold tracking-tight" id="mail-title">E-mailové šablony</h2>
    <p class="mt-1 text-sm text-muted-foreground">Prázdná pole doplníme výchozím textem.</p>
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
          {@render fieldHeader(template, subject)}
          <Input
            id={subject}
            name={subject}
            bind:value={draft[subject]}
            maxlength={200}
            aria-invalid={!!errors[subject]}
            aria-describedby={errors[subject] ? subject + "-error" : undefined}
            oninput={() => (noSpace = undefined)}
            class="max-md:h-11"
            placeholder={template.kind === "invoice"
              ? "Faktura {číslo} – " + draft.name
              : "Připomenutí úhrady faktury č. {číslo}"}
          />
          {@render fieldError(subject)}
        </Field.Field>
        <Field.Field class="min-w-0 gap-1.5" data-invalid={!!errors[body]}>
          {@render fieldHeader(template, body)}
          <Textarea
            id={body}
            name={body}
            bind:value={draft[body]}
            maxlength={5000}
            class="min-h-28"
            aria-invalid={!!errors[body]}
            aria-describedby={errors[body] ? body + "-error" : undefined}
            oninput={() => (noSpace = undefined)}
            placeholder={template.kind === "invoice"
              ? "Dobrý den, v příloze posílám fakturu {číslo} na {částka} se splatností {splatnost}."
              : "Dobrý den, u faktury č. {číslo} zbývá uhradit {částka}."}
          />
          <Field.Description class="hidden text-[13px] noscript:block">
            Do předmětu i zprávy můžete vložit {"{číslo}"}, {"{částka}"} a {"{splatnost}"}.
            {#if template.kind === "reminder"}V upomínce se částka rovná zbývajícímu dluhu.{/if}
          </Field.Description>
          {@render fieldError(body)}
        </Field.Field>
        <details
          class="group/preview min-w-0 rounded-lg border text-sm wrap-anywhere noscript:hidden"
          ontoggle={(event) => {
            if (event.currentTarget.open) event.currentTarget.scrollIntoView({ block: "nearest" });
          }}
        >
          <summary
            class="flex min-h-11 items-center gap-2 rounded-lg px-3 py-2 font-medium hover:bg-muted"
          >
            <Eye class="size-4 text-muted-foreground" />
            Náhled {template.kind === "invoice" ? "e-mailu" : "upomínky"}
            <ChevronDown
              class="ml-auto size-4 text-muted-foreground group-open/preview:rotate-180"
            />
          </summary>
          <div class="grid gap-3 border-t p-4">
            <p class="text-[13px] text-muted-foreground">Ukázkové údaje</p>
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
            <div
              role="region"
              aria-label={"Náhled textu " + template.suffix}
              class="focus-visible:outline-ring max-h-64 overflow-auto border-t focus-visible:outline-2 focus-visible:outline-offset-2"
              {@attach previewScroll}
            >
              <p class="pt-3 whitespace-pre-wrap">{example.message}</p>
            </div>
          </div>
        </details>
        {#if example.subject.length > 200 || example.message.length > 10000}
          <Field.Error>
            Po doplnění údajů může být text příliš dlouhý. Předmět může mít 200 znaků a zpráva 10
            000.
          </Field.Error>
        {/if}
      </div>
    {/if}
  {/each}
</section>
