<script lang="ts">
  import { tick, untrack } from "svelte";
  import { beforeNavigate, goto } from "$app/navigation";
  import { ArrowRight, Check, ExternalLink, LoaderCircle } from "@lucide/svelte";
  import { missingSupplierFields } from "@cinkbot/core/supplier";
  import { Button } from "@cinkbot/ui/button";
  import * as Card from "@cinkbot/ui/card";
  import * as Field from "@cinkbot/ui/field";
  import * as Questionnaire from "@cinkbot/ui/questionnaire";
  import { viewHref } from "../navigation.ts";
  import type { SupplierEditor } from "./editor.svelte.ts";
  import SupplierField, { fieldLengths } from "./SupplierField.svelte";

  let { editor, slug }: { editor: SupplierEditor; slug: string } = $props();
  const draft = $derived(editor.draft);
  const vat = [
    { value: "nonpayer", label: "Neplátce DPH" },
    { value: "payer", label: "Plátce DPH" },
    { value: "identified", label: "Identifikovaná osoba" },
  ] as const;
  const items = [
    { name: "vatStatus", choices: vat, required: true },
    { name: "bankAccount" },
  ] as const;
  const missing = $derived(missingSupplierFields(draft));
  let step = $state(untrack(() => (missing.length ? "vatStatus" : "bankAccount")));
  let attempted = $state(false);
  let form = $state<HTMLFormElement | null>(null);
  let submitting = $state(false);
  let leaving = false;
  let navigationFailed = $state(false);
  const disabled = $derived(submitting || !!editor.pending);
  beforeNavigate(() => {
    // Let navigation chosen while a save is in flight win over the default destination.
    if (submitting) leaving = true;
  });
  const errors = $derived.by(() => {
    const result = { ...editor.validation.errors };
    if (attempted) {
      for (const field of missing) {
        result[field] = {
          ico: "Zadejte osmimístné IČO.",
          name: "Zadejte jméno nebo název firmy.",
          street: "Doplňte ulici a číslo.",
          postalCode: "Doplňte PSČ.",
          city: "Doplňte obec.",
          dic: "Pro zvolený režim DPH doplňte DIČ.",
        }[field];
      }
    }
    return result;
  });
  const billingError = $derived(
    missing.length > 0 ||
      errors.ico ||
      errors.name ||
      errors.street ||
      errors.city ||
      errors.postalCode ||
      errors.dic ||
      errors.email
  );
  const accountError = $derived(
    errors.bankAccount ||
      (errors.additionalBankAccounts ? "Tento účet už máte mezi dalšími účty v nastavení." : "")
  );

  function focusError() {
    void tick().then(() =>
      form?.querySelector<HTMLElement>('fieldset:not([hidden]) [aria-invalid="true"]')?.focus()
    );
  }

  function goToStep(next: string) {
    if (disabled || editor.aresPending) return;
    if (next === "bankAccount") {
      attempted = true;
      if (billingError) {
        focusError();
        return;
      }
    }
    step = next;
    void tick().then(() => form?.scrollIntoView({ block: "start" }));
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (disabled || editor.aresPending) return;
    if (step === "vatStatus") return goToStep("bankAccount");
    if (billingError) {
      attempted = true;
      goToStep("vatStatus");
      focusError();
      return;
    }
    if (!editor.validation.value) {
      focusError();
      return;
    }
    submitting = true;
    leaving = false;
    navigationFailed = false;
    try {
      if (editor.dirty) {
        editor.save();
        await editor.pending;
      }
      if (editor.problem || editor.dirty) {
        await tick();
        document.querySelector<HTMLElement>("[data-save-error]")?.focus();
        return;
      }
      if (form?.isConnected && !leaving) {
        try {
          await goto(viewHref(slug, "overview"), { replace: true });
        } catch {
          navigationFailed = true;
        }
      }
    } finally {
      submitting = false;
    }
  }
</script>

<noscript>
  <h1 class="text-xl font-semibold">Nastavení fakturace</h1>
  <p class="mt-2 mb-4 text-muted-foreground">
    Bez JavaScriptu můžete vyplnit údaje v nastavení profilu.
  </p>
  <div class="flex flex-wrap gap-2">
    <Button href={viewHref(slug, "supplier")}>Fakturační údaje</Button>
    <Button variant="outline" href={viewHref(slug, "bank")}>Banka a platby</Button>
  </div>
</noscript>

<Questionnaire.Root
  bind:ref={form}
  method="post"
  class="mx-auto max-w-2xl scroll-mt-24 noscript:hidden [&_:is(input,button)]:scroll-my-24"
  aria-busy={disabled || editor.aresPending}
  {items}
  bind:item={() => step, goToStep}
  onSubmit={submit}
  onkeydowncapture={(event) => {
    if (
      step === "vatStatus" &&
      event.key === "Enter" &&
      !event.isComposing &&
      event.target instanceof HTMLInputElement &&
      (event.target.type === "text" || event.target.type === "email")
    ) {
      event.preventDefault();
      goToStep("bankAccount");
    }
  }}
>
  <Card.Root class="max-sm:[--card-spacing:1rem]">
    <Questionnaire.Item name="vatStatus" required aria-labelledby="billing-title">
      <Card.Header>
        <Questionnaire.Title id="billing-title">
          {#snippet child({ props })}<h1 {...props} class="text-xl font-semibold tracking-tight">
              Fakturační údaje
            </h1>{/snippet}
        </Questionnaire.Title>
        <Questionnaire.Description class="max-sm:col-span-full">
          Zadejte IČO a načtěte údaje z ARESu, nebo je vyplňte ručně.
        </Questionnaire.Description>
        <Card.Action class="max-sm:row-span-1">{@render progress()}</Card.Action>
      </Card.Header>
      <Card.Content class="grid min-w-0 gap-4">
        <SupplierField
          bind:draft={editor.draft}
          field="ico"
          label="IČO"
          placeholder="8 číslic"
          required
          error={errors.ico}
          onloadingchange={(value) => (editor.aresPending = value)}
        />
        <SupplierField
          bind:draft={editor.draft}
          field="name"
          label="Jméno a příjmení nebo název firmy"
          error={errors.name}
        />
        <div
          class="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 sm:grid-cols-[2fr_1fr_1.4fr]"
        >
          <div class="col-span-full min-w-0 sm:col-span-1">
            <SupplierField
              bind:draft={editor.draft}
              field="street"
              label="Ulice a číslo"
              required
              error={errors.street}
            />
          </div>
          <SupplierField
            bind:draft={editor.draft}
            field="postalCode"
            label="PSČ"
            required
            error={errors.postalCode}
          />
          <SupplierField
            bind:draft={editor.draft}
            field="city"
            label="Obec"
            required
            error={errors.city}
          />
        </div>
        <Field.Set class="gap-2">
          <Field.Legend variant="label" class="mb-1.5">Režim DPH</Field.Legend>
          <Questionnaire.Choices class="gap-2 sm:grid-cols-[1fr_1fr_1.4fr]">
            {#each vat as option (option.value)}
              <Questionnaire.Choice
                class="gap-2 px-3 py-3"
                value={option.value}
                checked={draft.vatStatus === option.value}
                onChange={() => (editor.draft.vatStatus = option.value)}
              >
                {option.label}
              </Questionnaire.Choice>
            {/each}
          </Questionnaire.Choices>
        </Field.Set>
        <SupplierField
          bind:draft={editor.draft}
          field="dic"
          label={draft.vatStatus === "nonpayer" ? "DIČ (nepovinné)" : "DIČ"}
          placeholder="CZ…"
          error={errors.dic}
        />
        <SupplierField
          bind:draft={editor.draft}
          field="email"
          label="E-mail na faktuře"
          hint={draft.email.trim()
            ? "Adresa se zobrazí v PDF faktury. Přijdou na ni odpovědi odběratelů."
            : "Adresu můžete doplnit později. K odeslání faktur e-mailem ji budete potřebovat."}
          error={errors.email}
        />
      </Card.Content>
    </Questionnaire.Item>

    <Questionnaire.Item name="bankAccount" aria-labelledby="bank-title" invalid={!!accountError}>
      <Card.Header>
        <Questionnaire.Title id="bank-title">
          {#snippet child({ props })}<h1 {...props} class="text-xl font-semibold tracking-tight">
              Platby převodem
            </h1>{/snippet}
        </Questionnaire.Title>
        <Questionnaire.Description class="max-sm:col-span-full">
          Účet se předvyplní na nových fakturách. Pro platby v hotovosti ho nepotřebujete.
        </Questionnaire.Description>
        <Card.Action class="max-sm:row-span-1">{@render progress()}</Card.Action>
      </Card.Header>
      <Card.Content class="grid min-w-0 gap-5">
        <div class="grid gap-1 rounded-lg bg-muted/50 p-4 text-sm wrap-anywhere">
          <p class="font-medium">{draft.name}</p>
          <p class="text-muted-foreground">{draft.street}, {draft.postalCode} {draft.city}</p>
          {#if draft.email.trim()}
            <p class="text-muted-foreground">{draft.email}</p>
          {/if}
          <p class="text-muted-foreground">
            IČO {draft.ico}{draft.dic ? " · DIČ " + draft.dic : ""} · {vat.find(
              (item) => item.value === draft.vatStatus
            )?.label}
          </p>
        </div>
        <Field.Field class="gap-1.5" data-invalid={!!accountError}>
          <Field.Label for="setup-account">Číslo účtu a kód banky</Field.Label>
          <Questionnaire.Input
            id="setup-account"
            maxlength={fieldLengths.bankAccount}
            placeholder="123456796/0100"
            autocomplete="off"
            value={draft.bankAccount}
            onChange={(event) =>
              (editor.draft.bankAccount = (event.currentTarget as HTMLInputElement).value)}
            {disabled}
            aria-invalid={!!accountError}
            aria-describedby={accountError ? "setup-account-error" : "setup-account-help"}
          />
          {#if accountError}
            <Field.Error id="setup-account-error">{accountError}</Field.Error>
          {:else}
            <Field.Description id="setup-account-help">
              Další účty můžete přidat v
              <a
                class="max-md:-my-2 max-md:inline-block max-md:py-2"
                href={viewHref(slug, "bank")}
                target="_blank"
                rel="noopener"
              >
                nastavení plateb<ExternalLink aria-hidden="true" class="ml-1 inline size-3" />
                <span class="sr-only">(otevře se v nové kartě)</span>
              </a>
            </Field.Description>
          {/if}
        </Field.Field>
        {#if navigationFailed}
          <p role="alert">
            Profil je uložený. Přehled se nepodařilo otevřít.
            <a href={viewHref(slug, "overview")} class="underline underline-offset-4">
              Otevřít přehled
            </a>
          </p>
        {/if}
      </Card.Content>
    </Questionnaire.Item>
    <Card.Footer>
      <Questionnaire.Actions
        class="flex flex-wrap justify-between max-[24rem]:flex-col-reverse max-[24rem]:items-stretch"
      >
        {#if step === "vatStatus"}
          <Button class="max-md:h-11 max-sm:px-1" variant="ghost" href={viewHref(slug, "overview")}>
            Nastavit později
          </Button>
          <Questionnaire.Next class="max-sm:grow" disabled={editor.aresPending || disabled}>
            Pokračovat <ArrowRight />
          </Questionnaire.Next>
        {:else}
          <Questionnaire.Previous {disabled}>Zpět</Questionnaire.Previous>
          {#if draft.bankAccount.trim()}
            <Questionnaire.Submit class="max-sm:grow" {disabled}>
              {#if disabled}
                {@render progressAction()}
              {:else}
                Uložit profil<Check />
              {/if}
            </Questionnaire.Submit>
          {:else}
            <Questionnaire.Skip class="max-sm:grow" variant="default" {disabled}>
              {#if disabled}
                {@render progressAction()}
              {:else}
                Uložit bez účtu
              {/if}
            </Questionnaire.Skip>
          {/if}
        {/if}
      </Questionnaire.Actions>
    </Card.Footer>
  </Card.Root>
</Questionnaire.Root>

{#snippet progressAction()}
  <LoaderCircle aria-hidden="true" class="animate-spin motion-reduce:animate-none" />
  {editor.pending ? "Ukládám…" : "Otevírám přehled…"}
{/snippet}

{#snippet progress()}
  <Questionnaire.Progress class="min-w-0 pt-1.5 whitespace-nowrap">
    {#snippet child({ props, current, total })}
      <div {...props} aria-label="Nastavení fakturace" aria-valuetext={current + " ze " + total}>
        Krok {current} ze {total}
      </div>
    {/snippet}
  </Questionnaire.Progress>
{/snippet}
