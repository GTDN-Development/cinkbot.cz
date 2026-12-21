<script lang="ts">
  import { Building2, ChevronRight, CircleCheck, Landmark, Users } from "@lucide/svelte";
  import {
    missingSupplierFields,
    formatInvoiceNumber,
    type SupplierSettings,
  } from "@cinkbot/core/supplier";
  import { Button } from "@cinkbot/ui/button";
  import * as Card from "@cinkbot/ui/card";
  import * as Item from "@cinkbot/ui/item";
  import type { WorkspaceData } from "../workspace.ts";
  import { labels, viewHref } from "../navigation.ts";
  import { roles } from "../roles.ts";

  let {
    settings,
    profile,
    year,
  }: { settings: SupplierSettings | null; profile: WorkspaceData["profile"]; year: number } =
    $props();
  const needsSetup = $derived(settings && missingSupplierFields(settings).length > 0);

  function setupSteps(settings: SupplierSettings) {
    const { ico, street, postalCode, city, bankAccount } = settings;
    const missing = [];
    if (!ico) missing.push("IČO");
    if (!street || !postalCode || !city) missing.push("adresu sídla");
    return [
      {
        target: "supplier",
        icon: missing.length ? Building2 : CircleCheck,
        detail: missing.length
          ? `Doplňte ${missing.join(" a ")}.`
          : `IČO ${ico} · ${street}, ${postalCode} ${city}`,
      },
      {
        target: "bank",
        icon: bankAccount ? CircleCheck : Landmark,
        detail: bankAccount || "Zadejte účet pro platby převodem.",
      },
      {
        target: "team",
        icon: Users,
        detail: "Podle potřeby přizvěte účetní nebo fakturanta.",
      },
    ] as const;
  }
</script>

{#if settings}
  {@const days = settings.dueDays}
  <div class="grid items-start gap-5 lg:grid-cols-[2fr_1fr]">
    <Card.Root>
      <Card.Header>
        <Card.Title><h2>Nastavení fakturace</h2></Card.Title>
        {#if needsSetup}
          <Card.Description>Pro vystavení první faktury doplňte údaje dodavatele.</Card.Description>
          <div class="mt-2">
            <Button class="max-md:h-11" href={viewHref(profile.slug, "setup")}>
              Dokončit nastavení <ChevronRight />
            </Button>
          </div>
        {/if}
      </Card.Header>
      <Card.Content>
        <Item.Group class="gap-0 divide-y">
          {#each setupSteps(settings) as step (step.target)}
            <div role="listitem">
              <Item.Root class="-mx-3 w-auto px-3">
                {#snippet child({ props })}
                  <a {...props} href={viewHref(profile.slug, step.target)}>
                    <Item.Media variant="icon"><step.icon /></Item.Media>
                    <Item.Content class="min-w-0">
                      <Item.Title>{labels[step.target]}</Item.Title>
                      <Item.Description class="line-clamp-none">{step.detail}</Item.Description>
                    </Item.Content>
                    <Item.Actions>
                      <ChevronRight class="size-4 text-muted-foreground" />
                    </Item.Actions>
                  </a>
                {/snippet}
              </Item.Root>
            </div>
          {/each}
        </Item.Group>
      </Card.Content>
    </Card.Root>
    <Card.Root>
      <Card.Header>
        <Card.Title><h2>Výchozí hodnoty faktur</h2></Card.Title>
      </Card.Header>
      <Card.Content>
        <dl class="grid gap-4">
          <div>
            <dt class="text-muted-foreground">Číslo příští faktury</dt>
            <dd class="mt-1 text-2xl font-bold tracking-tight tabular-nums">
              {formatInvoiceNumber(settings, year)}
            </dd>
          </div>
          <div class="flex flex-wrap justify-between gap-2">
            <dt class="text-muted-foreground">Splatnost</dt>
            <dd class="font-medium">
              {days === 0
                ? "V den vystavení"
                : days === 1
                  ? "1 den"
                  : days + (days < 5 ? " dny" : " dní")}
            </dd>
          </div>
        </dl>
      </Card.Content>
      <Card.Footer class="flex flex-wrap gap-2">
        <Button href={viewHref(profile.slug, "defaults")} variant="outline" class="max-md:h-11">
          Upravit splatnost a číslování
        </Button>
      </Card.Footer>
    </Card.Root>
  </div>
{:else}
  <Item.Root variant="outline">
    <Item.Media variant="icon"><Users /></Item.Media>
    <Item.Content>
      <Item.Title>{roles[profile.role]}</Item.Title>
      <Item.Description class="line-clamp-none">
        Přístup k tomuto profilu spravuje jeho vlastník.
      </Item.Description>
    </Item.Content>
    <Item.Actions>
      <Button href={viewHref(profile.slug, "team")} variant="outline" class="max-md:h-11">
        Váš přístup
      </Button>
    </Item.Actions>
  </Item.Root>
{/if}
