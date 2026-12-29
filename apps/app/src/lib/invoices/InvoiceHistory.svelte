<script lang="ts">
  import {
    ArrowRight,
    FileCheck,
    FilePenLine,
    LockKeyhole,
    LockKeyholeOpen,
    Pencil,
    X,
  } from "@lucide/svelte";
  import type { InvoiceDetail } from "@cinkbot/core/invoice";
  import { buttonVariants } from "@cinkbot/ui/button";
  import * as Card from "@cinkbot/ui/card";
  import * as Dialog from "@cinkbot/ui/dialog";
  import { visibleChanges } from "./history.ts";
  import InvoicePdfLink from "./InvoicePdfLink.svelte";

  let {
    detail,
    path,
    bankAccountLabels,
  }: { detail: InvoiceDetail; path: string; bankAccountLabels?: Record<string, string> } = $props();

  const labels = {
    created: "Koncept vytvořen",
    updated: "Koncept upraven",
    issued: "Faktura vystavena",
    corrected: "Faktura upravena",
    locked: "Doklad zamčen",
    unlocked: "Doklad odemčen",
  };
  const time = new Intl.DateTimeFormat("cs-CZ", {
    timeZone: "Europe/Prague",
    dateStyle: "medium",
    timeStyle: "short",
  });
  const corrected = $derived(detail.events.some((event) => event.type === "corrected"));
</script>

<Card.Root size="sm" id="historie" class="scroll-mt-32" aria-labelledby="history-title">
  <Card.Header>
    <Card.Title><h2 id="history-title">{corrected ? "Historie změn" : "Události"}</h2></Card.Title>
  </Card.Header>
  <Card.Content>
    <ol>
      {#each detail.events as event (event.lockVersion ? "lock-" + event.lockVersion : event.version)}
        {@const changes = visibleChanges(event.changes, bankAccountLabels)}
        {@const first = changes[0]}
        {@const current = event.version === detail.latestVersion}
        <li
          class="relative flex min-w-0 gap-3 pb-5 not-last:before:absolute not-last:before:inset-y-0 not-last:before:left-3 not-last:before:border-l last:pb-0"
        >
          <span
            class={[
              "ring-card relative flex size-6 shrink-0 items-center justify-center rounded-full ring-4",
              current && corrected && !event.lockVersion
                ? "bg-primary text-primary-foreground"
                : "bg-muted",
            ]}
          >
            {#if event.type === "issued"}<FileCheck class="size-3.5" />
            {:else if event.type === "locked"}<LockKeyhole class="size-3.5" />
            {:else if event.type === "unlocked"}<LockKeyholeOpen class="size-3.5" />
            {:else if event.type === "created"}<FilePenLine class="size-3.5" />
            {:else}<Pencil class="size-3.5" />{/if}
          </span>
          <div class="min-w-0 flex-1 wrap-anywhere">
            <p class="font-medium">
              {detail.invoice.importedFrom && event.type === "issued"
                ? "Faktura importována"
                : detail.invoice.credit && event.type === "issued"
                  ? "Doklad vystaven"
                  : labels[event.type]}
            </p>
            <p class="text-[13px] text-muted-foreground">
              {event.actor} · <time datetime={event.at}>{time.format(new Date(event.at))}</time>
            </p>
            {#if first}
              {#if first.field === "totals.grossHalere"}
                <p class="mt-1 flex flex-wrap items-center gap-x-1.5 tabular-nums">
                  <span class="sr-only">Celkem původně</span>
                  <span class="text-muted-foreground">{first.before}</span>
                  <ArrowRight class="size-3.5 text-muted-foreground" />
                  <span class="sr-only">Nově</span><strong class="font-semibold">
                    {first.after}
                  </strong>
                </p>
              {:else}
                <p class="mt-1 text-[13px]">
                  {first.label}{changes.length > 1 ? " a další změny" : ""}
                </p>
              {/if}
            {/if}
            {#if corrected && (event.type === "issued" || event.type === "corrected")}
              <div class="flex flex-wrap items-center gap-x-3">
                {#if event.type === "corrected"}
                  <Dialog.Root>
                    <Dialog.Trigger
                      class={buttonVariants({
                        variant: "link",
                        class: "h-7 px-0 text-[13px] underline max-md:h-11 noscript:hidden",
                      })}
                    >
                      Zobrazit změny
                    </Dialog.Trigger>
                    <Dialog.Content
                      showCloseButton={false}
                      class="grid max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-0 max-sm:h-dvh max-sm:max-h-dvh max-sm:max-w-full max-sm:rounded-none sm:max-w-2xl"
                    >
                      <Dialog.Header class="min-w-0 p-4 pr-12 text-left sm:p-6 sm:pr-12">
                        <Dialog.Title class="wrap-anywhere">
                          Změny faktury {detail.invoice.number}
                        </Dialog.Title>
                        <Dialog.Description class="wrap-anywhere">
                          {event.actor} · {time.format(new Date(event.at))}
                        </Dialog.Description>
                      </Dialog.Header>
                      <div class="min-w-0 overflow-y-auto border-y">
                        {#if changes.length}
                          <div
                            class="sticky top-0 hidden grid-cols-3 gap-3 border-b bg-muted px-6 py-2 text-[13px] font-medium text-muted-foreground sm:grid"
                            aria-hidden="true"
                          >
                            <span>Údaj</span><span>Původně</span><span>Nově</span>
                          </div>
                          <dl class="divide-y">
                            {#each changes as change}
                              <div
                                class="grid min-w-0 gap-1.5 px-4 py-3 wrap-anywhere sm:grid-cols-3 sm:gap-3 sm:px-6"
                              >
                                <dt class="font-medium">
                                  {change.label}
                                  {#if change.item}<span
                                      class="block text-[13px] font-normal text-muted-foreground"
                                    >
                                      {change.item}
                                    </span>{/if}
                                </dt>
                                <dd
                                  class="grid min-w-0 grid-cols-[4.5rem_1fr] text-muted-foreground tabular-nums sm:block"
                                >
                                  <span class="text-[13px] sm:sr-only">Původně</span>
                                  <span class="whitespace-pre-line">{change.before}</span>
                                </dd>
                                <dd
                                  class="grid min-w-0 grid-cols-[4.5rem_1fr] tabular-nums sm:block"
                                >
                                  <span class="text-[13px] text-muted-foreground sm:sr-only">
                                    Nově
                                  </span>
                                  <span class="whitespace-pre-line">{change.after}</span>
                                </dd>
                              </div>
                            {/each}
                          </dl>
                        {:else}
                          <p class="p-4 text-muted-foreground sm:p-6">
                            Podrobný seznam změn není k dispozici. Porovnejte obě verze PDF.
                          </p>
                        {/if}
                      </div>
                      <Dialog.Footer class="min-w-0 flex-col gap-2 p-4 sm:flex-wrap sm:px-6">
                        <InvoicePdfLink
                          {path}
                          version={event.version - 1}
                          class={buttonVariants({ variant: "outline", class: "max-md:h-11" })}
                        >
                          Před úpravou · PDF
                        </InvoicePdfLink>
                        <InvoicePdfLink
                          {path}
                          version={event.version}
                          class={buttonVariants({ variant: "outline", class: "max-md:h-11" })}
                        >
                          Po úpravě · PDF
                        </InvoicePdfLink>
                      </Dialog.Footer>
                      <Dialog.Close
                        aria-label="Zavřít"
                        class={buttonVariants({
                          variant: "ghost",
                          size: "icon-sm",
                          class: "absolute top-2 right-2 max-md:size-11 md:top-4 md:right-4",
                        })}
                      >
                        <X />
                      </Dialog.Close>
                    </Dialog.Content>
                  </Dialog.Root>
                {/if}
                {#if !current}
                  <InvoicePdfLink
                    class={buttonVariants({
                      variant: "link",
                      class: "h-7 px-0 text-[13px] underline max-md:h-11",
                    })}
                    {path}
                    version={event.version}
                  >
                    {event.type === "issued" ? "Původní PDF" : "PDF této verze"}
                  </InvoicePdfLink>
                {/if}
              </div>
            {/if}
          </div>
        </li>
      {/each}
    </ol>
  </Card.Content>
</Card.Root>
