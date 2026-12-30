<script lang="ts">
  import { invalidate, onNavigate } from "$app/navigation";
  import {
    Archive,
    ArchiveRestore,
    ArrowDown,
    ArrowLeft,
    ChevronDown,
    CircleAlert,
    Ellipsis,
    LoaderCircle,
    Mail,
    MapPin,
    Pencil,
    Phone,
    Plus,
    StickyNote,
  } from "@lucide/svelte";
  import type { Customer } from "@cinkbot/core/directory";
  import * as Alert from "@cinkbot/ui/alert";
  import { Badge } from "@cinkbot/ui/badge";
  import { Button } from "@cinkbot/ui/button";
  import * as DropdownMenu from "@cinkbot/ui/dropdown-menu";
  import CustomerBilling from "#lib/directory/CustomerBilling.svelte";
  import { billingChanged } from "#lib/directory/changes.ts";
  import CorrectionDialog from "#lib/invoices/CorrectionDialog.svelte";
  import CustomerEditor from "#lib/directory/CustomerEditor.svelte";
  import { archiveCustomer } from "#lib/directory.remote.ts";
  import InvoiceList from "#lib/invoices/InvoiceList.svelte";
  import { customerHref, invoiceHref, viewHref } from "#lib/navigation.ts";
  import { getWorkspace } from "#lib/workspace.ts";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
  const workspace = getWorkspace();
  const profile = $derived(data.profile);
  const editable = $derived(profile.role !== "accountant");
  const customer = $derived(data.customer);
  const back = $derived(
    workspace.customerReturn?.detail === customerHref(profile.slug, customer.id)
      ? workspace.customerReturn.list
      : viewHref(profile.slug, "customers") + (customer.archived ? "?archived=true" : "")
  );
  const address = $derived(
    [customer.street, [customer.postalCode, customer.city].filter(Boolean).join(" ")]
      .filter(Boolean)
      .join(", ")
  );
  let editing = $state.raw<Customer>();
  let updated = $state.raw<Customer>();
  const offerUpdate = $derived(
    editable &&
      !customer.archived &&
      updated?.id === customer.id &&
      updated.version <= customer.version &&
      (data.billing.issued.count > 0 || data.billing.years.length > 1)
  );
  let pending = $state(false);
  let problem = $state("");
  let editButton = $state<HTMLButtonElement | null>(null);
  let billing = $state<CustomerBilling>();

  onNavigate(({ to }) => {
    if (to?.url.pathname !== customerHref(profile.slug, customer.id)) {
      delete workspace.customerReturn;
    }
  });

  function refresh() {
    void billing?.refreshRows();
    return invalidate("app:customer", true);
  }
  function close() {
    editing = undefined;
    editButton?.focus({ preventScroll: true });
  }
  async function toggleArchive() {
    if (pending) return;
    pending = true;
    problem = "";
    try {
      const result = await archiveCustomer({
        organizationId: profile.id,
        id: customer.id,
        version: customer.version,
        archived: !customer.archived,
      });
      if (!result.ok)
        problem =
          result.reason === "conflict"
            ? "Kontakt se mezitím změnil. Zkontrolujte aktuální údaje."
            : "Kontakt se nepodařilo upravit. Zkontrolujte přístup k profilu.";
      await refresh();
    } catch {
      problem = "Výsledek změny se nepodařilo ověřit. Obnovte stránku.";
    } finally {
      pending = false;
    }
  }
</script>

<svelte:head>
  <title>{customer.name} · Kontakty · {profile.name} · Cinkbot</title>
</svelte:head>

<header class="mb-5 grid min-w-0 gap-3 wrap-anywhere">
  <div class="-mx-2 -mb-2 flex items-center justify-between text-muted-foreground">
    <Button href={back} class="max-md:h-11" size="sm" variant="ghost">
      <ArrowLeft />Kontakty
    </Button>
    <Button href="#faktury" class="h-11 md:hidden" size="sm" variant="ghost">
      Faktury <ArrowDown />
    </Button>
  </div>
  <div class="flex flex-wrap items-center justify-between gap-3">
    <div class="min-w-0 basis-full sm:flex-1">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h1 class="text-2xl font-semibold tracking-tight">{customer.name}</h1>
        {#if customer.archived}<Badge variant="secondary">V archivu</Badge>{/if}
        {#if !editable}<Badge variant="outline">Jen pro čtení</Badge>{/if}
      </div>
      {#if customer.ico || customer.dic}
        <p class="mt-1 text-muted-foreground">
          {[customer.ico && "IČO " + customer.ico, customer.dic && "DIČ " + customer.dic]
            .filter(Boolean)
            .join(" · ")}
        </p>
      {/if}
    </div>
    {#if editable}
      <div class="flex flex-wrap items-center gap-2 max-sm:w-full">
        <Button
          class="max-md:h-11 max-sm:flex-1 noscript:hidden"
          variant="outline"
          aria-haspopup="dialog"
          bind:ref={editButton}
          disabled={pending}
          onclick={() => {
            problem = "";
            updated = undefined;
            editing = customer;
          }}
        >
          <Pencil />Upravit
        </Button>
        {#if customer.archived}
          <Button
            class="max-md:h-11 max-sm:flex-1 noscript:hidden"
            disabled={pending}
            onclick={toggleArchive}
          >
            {#if pending}<LoaderCircle
                class="animate-spin motion-reduce:animate-none"
              />{:else}<ArchiveRestore />{/if}Obnovit kontakt
          </Button>
        {:else}
          <Button
            class="max-md:h-11 max-sm:flex-1"
            href={invoiceHref(profile.slug, "nova") + "?customer=" + customer.id}
          >
            <Plus />Nová faktura
          </Button>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger disabled={pending}>
              {#snippet child({ props })}
                <Button
                  {...props}
                  variant="outline"
                  size="icon"
                  class="max-md:size-11 noscript:hidden"
                  aria-label="Další akce kontaktu"
                >
                  {#if pending}<LoaderCircle
                      class="animate-spin motion-reduce:animate-none"
                    />{:else}<Ellipsis />{/if}
                </Button>
              {/snippet}
            </DropdownMenu.Trigger>
            <DropdownMenu.Content align="end">
              <DropdownMenu.Item class="max-md:min-h-11" onSelect={toggleArchive}>
                <Archive />Archivovat kontakt
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Root>
        {/if}
      </div>
    {/if}
  </div>
  {#if customer.email || customer.phone || address}
    <div class="flex min-w-0 flex-wrap gap-x-5 gap-y-1 max-sm:flex-col">
      {#if customer.email}
        <a
          class="flex w-fit max-w-full min-w-0 items-center gap-2 underline-offset-4 hover:underline max-md:min-h-11"
          href={"mailto:" + customer.email}
        >
          <Mail class="size-4 shrink-0 text-muted-foreground" />{customer.email}
        </a>
      {/if}
      {#if customer.phone}
        <a
          class="flex w-fit max-w-full items-center gap-2 underline-offset-4 hover:underline max-md:min-h-11"
          href={"tel:" + customer.phone}
        >
          <Phone class="size-4 shrink-0 text-muted-foreground" />{customer.phone}
        </a>
      {/if}
      {#if address}
        <p class="flex items-center gap-2 text-muted-foreground">
          <MapPin class="size-4 shrink-0" />{address}
        </p>
      {/if}
    </div>
  {/if}
  {#if offerUpdate}
    <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/60 px-3 py-2">
      <p class="text-sm" role="status">Údaje kontaktu jsou uložené.</p>
      <CorrectionDialog
        party={customer}
        slug={profile.slug}
        refresh={() => workspace.refresh?.()}
      />
    </div>
  {/if}
  {#if customer.note}
    <div class="flex min-w-0 items-start gap-2 rounded-lg bg-muted/60 px-3 py-2.5">
      <StickyNote class="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      {#if customer.note.length > 160 || customer.note.split("\n").length > 3}
        <details class="group/note min-w-0 flex-1">
          <summary
            class="flex w-fit cursor-pointer list-none items-center gap-2 font-medium max-md:-my-2.5 max-md:min-h-11 [&::-webkit-details-marker]:hidden"
          >
            Interní poznámka <ChevronDown class="size-4 group-open/note:rotate-180" />
          </summary>
          <p class="mt-1 whitespace-pre-wrap">{customer.note}</p>
        </details>
      {:else}
        <div class="min-w-0 whitespace-pre-wrap">
          <span class="mr-2 font-medium max-sm:block">Interní poznámka</span>{customer.note}
        </div>
      {/if}
    </div>
  {/if}
  {#if problem}
    <Alert.Root variant="destructive">
      <CircleAlert /><Alert.Description>{problem}</Alert.Description>
    </Alert.Root>
  {/if}
</header>

{#key customer.id}
  <CustomerBilling
    bind:this={billing}
    data={data.billing}
    activity={data.activity}
    filters={data.filters}
    slug={profile.slug}
  />
  <section
    id="faktury"
    tabindex="-1"
    class="mt-7 min-w-0 scroll-mt-[calc(var(--header-height)+1.5rem)]"
    aria-label="Faktury kontaktu"
  >
    <InvoiceList {profile} {customer} userId={data.user.id} onrefresh={refresh}>
      {#snippet customerActions()}
        {#if editable && !customer.archived && !offerUpdate}
          <CorrectionDialog
            party={customer}
            slug={profile.slug}
            refresh={() => workspace.refresh?.()}
          />
        {/if}
      {/snippet}
    </InvoiceList>
  </section>
  {#if editing && editing.id === customer.id && editable}
    <CustomerEditor
      organizationId={profile.id}
      record={editing}
      onclose={close}
      onsaved={(saved) => {
        if (editing && billingChanged(editing, saved)) updated = saved;
        close();
        void refresh();
      }}
      onrefresh={refresh}
    />
  {/if}
{/key}
