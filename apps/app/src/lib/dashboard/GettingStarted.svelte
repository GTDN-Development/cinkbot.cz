<script lang="ts">
  import { Building2, ChevronRight, FileText, Landmark, Users } from "@lucide/svelte";
  import {
    missingSupplierFields,
    formatInvoiceNumber,
    type SupplierSettings,
  } from "@cinkbot/core/supplier";
  import { Button } from "@cinkbot/ui/button";
  import * as Card from "@cinkbot/ui/card";
  import * as Item from "@cinkbot/ui/item";
  import { accountLabel } from "../account-label.ts";
  import type { WorkspaceData } from "../workspace.ts";
  import { labels, viewHref } from "../navigation.ts";
  import { count } from "./format.ts";
  import { roles } from "../roles.ts";

  let {
    settings,
    profile,
    year,
  }: { settings: SupplierSettings | null; profile: WorkspaceData["profile"]; year: number } =
    $props();
  const needsSetup = $derived(settings && missingSupplierFields(settings).length > 0);

  function setupSteps(settings: SupplierSettings) {
    const { ico, city, bankAccount, dueDays } = settings;
    const due = dueDays === 0 ? "v den vystavení" : count(dueDays, "den", "dny", "dní");
    return [
      {
        target: "supplier",
        icon: Building2,
        detail: `IČO ${ico} · ${city}`,
      },
      {
        target: "bank",
        icon: Landmark,
        detail: bankAccount
          ? accountLabel(bankAccount, settings.bankAccountLabels)
          : "Přidat účet pro platby převodem",
      },
      {
        target: "defaults",
        icon: FileText,
        detail: `Příští číslo ${formatInvoiceNumber(settings, year)} · splatnost ${due}`,
      },
      {
        target: "team",
        icon: Users,
        detail: "Přizvat účetní nebo fakturanta",
      },
    ] as const;
  }
</script>

{#if settings}
  <Card.Root size="sm" class="min-w-0 gap-2 sm:[--card-spacing:--spacing(5)]!">
    <Card.Header class="flex flex-wrap items-center justify-between gap-2">
      <div class="grid gap-1">
        <Card.Title><h2 class="text-base font-semibold">Nastavení fakturace</h2></Card.Title>
        {#if needsSetup}<Card.Description>
            Pro vystavení první faktury doplňte údaje dodavatele.
          </Card.Description>{/if}
      </div>
      {#if needsSetup}
        <Button class="max-md:h-11 max-sm:w-full" href={viewHref(profile.slug, "setup")}>
          Dokončit nastavení <ChevronRight />
        </Button>
      {/if}
    </Card.Header>
    {#if !needsSetup}
      <Card.Content>
        <Item.Group class="grid min-w-0 gap-x-8 gap-y-0 md:grid-cols-2">
          {#each setupSteps(settings) as step (step.target)}
            <div role="listitem" class="min-w-0 border-t">
              <Item.Root class="-mx-3 h-full w-auto flex-nowrap gap-3 px-3 py-3">
                {#snippet child({ props })}
                  <a {...props} href={viewHref(profile.slug, step.target)}>
                    <Item.Media variant="icon"><step.icon /></Item.Media>
                    <Item.Content class="min-w-0 gap-0.5">
                      <Item.Title>{labels[step.target]}</Item.Title>
                      <Item.Description class="line-clamp-none text-[13px] wrap-anywhere">
                        {step.detail}
                      </Item.Description>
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
    {/if}
  </Card.Root>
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
