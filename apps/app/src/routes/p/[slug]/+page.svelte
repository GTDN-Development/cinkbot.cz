<script lang="ts">
  import { onMount } from "svelte";
  import { invalidate } from "$app/navigation";
  import { FilePenLine, Plus } from "@lucide/svelte";
  import { missingSupplierFields } from "@cinkbot/core/supplier";
  import { Badge } from "@cinkbot/ui/badge";
  import { Button } from "@cinkbot/ui/button";
  import Activity from "#lib/dashboard/Activity.svelte";
  import Customers from "#lib/dashboard/Customers.svelte";
  import GettingStarted from "#lib/dashboard/GettingStarted.svelte";
  import OverviewCards from "#lib/dashboard/OverviewCards.svelte";
  import Trend from "#lib/dashboard/Trend.svelte";
  import { today } from "#lib/invoices/format.ts";
  import { invoiceHref, viewHref } from "#lib/navigation.ts";
  import { getWorkspace } from "#lib/workspace.ts";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
  const workspace = getWorkspace();
  const profile = $derived(data.profile);
  const dashboard = $derived(data.dashboard);
  const invoices = $derived(viewHref(profile.slug, "invoices"));
  const incomplete = $derived(data.settings && missingSupplierFields(data.settings).length > 0);
  let stale = $state(false);
  const day = new Intl.DateTimeFormat("cs-CZ", {
    weekday: "long",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    timeZone: "Europe/Prague",
  });

  async function refresh() {
    try {
      await invalidate("app:dashboard", true);
      stale = false;
    } catch {
      stale = true;
    }
  }

  onMount(() => {
    // Use the browser clock only to notice midnight. The server decides which invoices are overdue.
    let seenDay = today();
    let waking = false;
    async function wake() {
      if (waking || document.hidden || !navigator.onLine) return;
      waking = true;
      seenDay = today();
      await refresh();
      waking = false;
    }
    const timer = setInterval(() => {
      if (today() !== seenDay) void wake();
    }, 60_000);
    workspace.refresh = refresh;
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);
    window.addEventListener("online", wake);
    return () => {
      clearInterval(timer);
      if (workspace.refresh === refresh) delete workspace.refresh;
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
      window.removeEventListener("online", wake);
    };
  });
</script>

<header class="mb-6 flex flex-wrap items-center justify-between gap-4">
  <div class="min-w-0 wrap-anywhere">
    <h1 class="text-2xl font-semibold tracking-tight">Přehled</h1>
    <p class="mt-1 text-muted-foreground">
      <time datetime={dashboard.today} class="inline-block first-letter:uppercase">
        {day.format(new Date(dashboard.today))}
      </time>
      · {profile.name}
    </p>
  </div>
  <div class="flex flex-wrap gap-2">
    <Button variant="outline" class="max-md:h-11" href={invoices + "?status=draft"}>
      <FilePenLine />Koncepty <Badge variant="secondary">{dashboard.draftCount}</Badge>
    </Button>
    {#if profile.role !== "accountant"}
      <Button
        variant={incomplete ? "outline" : "default"}
        class="max-md:h-11"
        href={invoiceHref(profile.slug, "nova")}
      >
        <Plus />Nová faktura
      </Button>
    {/if}
  </div>
</header>

<div class="grid min-w-0 gap-4">
  {#if stale}
    <div role="alert" class="flex flex-wrap items-center gap-2 text-sm">
      Přehled se nepodařilo obnovit.
      <Button variant="outline" onclick={refresh}>Zkusit znovu</Button>
    </div>
  {/if}
  {#if incomplete || !dashboard.recent.length}
    <GettingStarted {profile} settings={data.settings} year={Number(dashboard.today.slice(0, 4))} />
  {/if}
  <OverviewCards data={dashboard} href={invoices} />
  {#if dashboard.recent.length}
    <div class="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <Trend data={dashboard} />
      <Customers data={dashboard} slug={profile.slug} />
    </div>
    <Activity {profile} data={dashboard} />
  {/if}
</div>
