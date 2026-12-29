<script lang="ts">
  import { goto } from "$app/navigation";
  import { navigating } from "$app/state";
  import { CalendarClock, ChartColumn, LoaderCircle, Plus, Search, SearchX } from "@lucide/svelte";
  import {
    periodLabel,
    type RecurringInvoice,
    type RecurringList as Results,
  } from "@cinkbot/core/recurring";
  import { Button } from "@cinkbot/ui/button";
  import * as Empty from "@cinkbot/ui/empty";
  import * as InputGroup from "@cinkbot/ui/input-group";
  import * as Table from "@cinkbot/ui/table";
  import { defaultPageSize } from "../pagination.ts";
  import { count } from "../dashboard/format.ts";
  import { labels, recurringHref, viewHref } from "../navigation.ts";
  import { compactLayout, type WorkspaceData } from "../workspace.ts";
  import { date, money, wrapAmount } from "./format.ts";
  import { recurringUrl, watchRecurring } from "./recurring.ts";
  import RecurringForecast from "./RecurringForecast.svelte";
  import RecurringPages from "./RecurringPages.svelte";

  let {
    profile,
    list,
    search,
    offset,
    limit,
  }: {
    profile: WorkspaceData["profile"];
    list: Results;
    search: string;
    offset: number;
    limit: number;
  } = $props();

  const path = $derived(viewHref(profile.slug, "recurring"));
  const editable = $derived(profile.role !== "accountant");
  const compact = compactLayout("(width < 48rem)");
  const groups = {
    blocked: "Ke kontrole",
    active: "Aktivní",
    paused: "Pozastavené",
    ended: "Ukončené",
  } satisfies Record<RecurringInvoice["status"], string>;
  const statuses = Object.keys(groups) as RecurringInvoice["status"][];
  let draft = $state<string>();
  const loading = $derived(draft !== undefined && draft.trim() !== search);
  watchRecurring(() => loading);

  async function find(term: string) {
    await goto(recurringUrl(path, term.trim(), limit), { replace: true, reset: false });
    // Keep characters typed while the previous server search was in flight.
    if (draft === term && term === term.trim()) draft = undefined;
  }

  $effect(() => {
    const term = draft;
    if (term === undefined || term.trim() === search || navigating.to) return;
    const timer = setTimeout(() => void find(term), 230);
    return () => clearTimeout(timer);
  });
</script>

{#snippet title(row: RecurringInvoice)}
  <a
    href={recurringHref(profile.slug, row.id)}
    class="focus-visible:outline-ring block w-fit max-w-full rounded-sm font-semibold wrap-anywhere hover:underline focus-visible:outline-2 max-md:after:absolute max-md:after:inset-0"
  >
    {row.name}
  </a>
  <p class="mt-0.5 text-[13px] wrap-anywhere text-muted-foreground">{row.customer.fields.name}</p>
  {#if row.problem}
    <p class="text-destructive mt-0.5 text-[13px] wrap-anywhere">
      {row.problem}
      {#if row.status === "blocked"}Vystavování je zastavené.{/if}
    </p>
  {/if}
{/snippet}

<header class="mb-5 flex flex-wrap items-center justify-between gap-3">
  <div class="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
    <h1 class="text-2xl font-semibold tracking-tight">{labels.recurring}</h1>
    {#if list.total}
      <p class="text-[13px] text-muted-foreground">
        {count(list.activeCount, "aktivní šablona", "aktivní šablony", "aktivních šablon")}
      </p>
    {/if}
  </div>
  {#if editable}
    <Button class="max-md:h-11 max-sm:w-full" href={path + "/nova"}>
      <Plus />Nová pravidelná faktura
    </Button>
  {/if}
</header>

{#if list.total || search || draft !== undefined}
  <form
    method="get"
    action={path}
    role="search"
    class="mb-4 flex gap-2 sm:max-w-sm"
    onsubmit={(event) => {
      event.preventDefault();
      void find(draft ?? search);
    }}
  >
    {#if limit !== defaultPageSize}<input type="hidden" name="limit" value={limit} />{/if}
    <InputGroup.Root class="max-md:h-11">
      <InputGroup.Input
        type="search"
        name="q"
        value={draft ?? search}
        oninput={(event) => (draft = event.currentTarget.value)}
        maxlength={200}
        autocomplete="off"
        placeholder="Název nebo odběratel"
        aria-label="Hledat pravidelnou fakturu"
      />
      <InputGroup.Addon>
        {#if loading}<LoaderCircle class="animate-spin motion-reduce:animate-none" />{:else}<Search
          />{/if}
      </InputGroup.Addon>
    </InputGroup.Root>
    {#if list.activeCount}
      <Button
        variant="outline"
        size="icon"
        class="size-11 md:hidden"
        href="#plan"
        aria-label="Plánovaná fakturace"
      >
        <ChartColumn />
      </Button>
    {/if}
    <noscript><Button type="submit" variant="outline">Hledat</Button></noscript>
  </form>
{/if}

<div class="flex min-w-0 flex-col">
  {#if list.activeCount}
    <div class="max-md:order-last max-md:mt-6">
      <RecurringForecast forecast={list.forecast} />
    </div>
  {/if}

  <div id="sablony" class="scroll-mt-[calc(var(--header-height)+1.5rem)]" aria-busy={loading}>
    {#each statuses as status}
      {@const rows = list.items.filter((row) => (row.problem ? "blocked" : row.status) === status)}
      {#if rows.length}
        <section class="mt-6 min-w-0 max-md:first:mt-0">
          <h2 class="mb-3 text-lg font-semibold tracking-tight">{groups[status]}</h2>
          {#if compact.current}
            <ul class="divide-y overflow-hidden rounded-xl border">
              {#each rows as row (row.id)}
                <li class="relative px-4 py-3 hover:bg-muted/50">
                  {@render title(row)}
                  <dl
                    class="mt-3 grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1 text-[13px] tabular-nums [&>dd]:text-right [&>dt]:text-muted-foreground"
                  >
                    {#if status === "active" || status === "blocked"}
                      <dt>{status === "blocked" ? "Plánovaný termín" : "Příští vystavení"}</dt>
                      <dd><time datetime={row.nextDate}>{date(row.nextDate)}</time></dd>
                    {/if}
                    <dt>Perioda</dt>
                    <dd>{periodLabel(row.interval)}</dd>
                    <dt>Odesílání</dt>
                    <dd>{row.sendTime ? "PDF v " + row.sendTime : "Bez odeslání"}</dd>
                    <dt>Bez DPH</dt>
                    <dd class="text-base font-semibold wrap-anywhere">
                      {wrapAmount(money(row.totals.netHalere))}
                    </dd>
                  </dl>
                </li>
              {/each}
            </ul>
          {:else}
            <div class="min-w-0 overflow-hidden rounded-xl border">
              <Table.Root aria-label={"Šablony · " + groups[status]} class="table-fixed">
                <Table.Header>
                  <Table.Row class="hover:bg-transparent">
                    <Table.Head scope="col" class="pl-4">Šablona a odběratel</Table.Head>
                    {#if status === "active" || status === "blocked"}
                      <Table.Head scope="col" class="w-[20%]">
                        {status === "blocked" ? "Plánovaný termín" : "Příští vystavení"}
                      </Table.Head>
                    {/if}
                    <Table.Head scope="col" class="w-[18%]">Perioda</Table.Head>
                    <Table.Head scope="col" class="w-[22%] pr-4 text-right">Bez DPH</Table.Head>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {#each rows as row (row.id)}
                    <Table.Row class="tabular-nums [&>td]:wrap-anywhere [&>td]:whitespace-normal">
                      <Table.Cell class="py-3 pl-4">{@render title(row)}</Table.Cell>
                      {#if status === "active" || status === "blocked"}
                        <Table.Cell>
                          <time datetime={row.nextDate}>{date(row.nextDate)}</time>
                        </Table.Cell>
                      {/if}
                      <Table.Cell>
                        {periodLabel(row.interval)}
                        <span class="mt-0.5 block text-[13px] text-muted-foreground">
                          {row.sendTime ? "PDF v " + row.sendTime : "Bez odeslání"}
                        </span>
                      </Table.Cell>
                      <Table.Cell class="pr-4 text-right font-semibold">
                        {wrapAmount(money(row.totals.netHalere))}
                      </Table.Cell>
                    </Table.Row>
                  {/each}
                </Table.Body>
              </Table.Root>
            </div>
          {/if}
        </section>
      {/if}
    {/each}
    <RecurringPages
      {path}
      {search}
      {offset}
      {limit}
      busy={loading}
      total={list.total}
      anchor="sablony"
      label="Stránky pravidelných faktur"
    />
    {#if !list.total}
      <Empty.Root class="min-h-48 border max-sm:gap-3 max-sm:px-5 max-sm:py-7 sm:min-h-64">
        <Empty.Header>
          <Empty.Media variant="icon">
            {#if search}<SearchX />{:else}<CalendarClock />{/if}
          </Empty.Media>
          <Empty.Title>
            {search ? "Nic jsme nenašli" : "Zatím žádné pravidelné faktury"}
          </Empty.Title>
          <Empty.Description>
            {#if search}
              Zkuste jiný název šablony nebo odběratele.
            {:else if editable}
              Nastavte, kdy se mají faktury vystavit a jestli je má odběratel dostat e-mailem.
            {:else}
              Pravidelnou fakturaci může nastavit vlastník nebo fakturant.
            {/if}
          </Empty.Description>
        </Empty.Header>
        {#if search}
          <Empty.Content>
            <Button
              href={recurringUrl(path, "", limit)}
              onclick={() => (draft = undefined)}
              variant="outline"
              class="max-md:h-11"
            >
              Vymazat hledání
            </Button>
          </Empty.Content>
        {/if}
      </Empty.Root>
    {/if}
  </div>
</div>
