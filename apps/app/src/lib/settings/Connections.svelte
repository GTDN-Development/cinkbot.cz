<script lang="ts">
  import { page } from "$app/state";
  import { onMount } from "svelte";
  import { LoaderCircle, Plug, Unplug } from "@lucide/svelte";
  import * as AlertDialog from "@cinkbot/ui/alert-dialog";
  import * as Empty from "@cinkbot/ui/empty";
  import * as Item from "@cinkbot/ui/item";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import { getConnections, revokeConnection } from "../integrations.remote.ts";
  import { labels } from "../navigation.ts";
  import CopyLink from "../components/CopyLink.svelte";

  let { profile }: { profile: { id: string; name: string } } = $props();
  const organizationId = $derived(profile.id);
  const connections = $derived(getConnections({ organizationId }));
  let problem = $state("");
  let notice = $state("");
  let revoking = $state("");
  const date = new Intl.DateTimeFormat("cs-CZ", {
    dateStyle: "medium",
    timeStyle: "medium",
    timeZone: "Europe/Prague",
  });

  // Consent often happens in a different tab or an external OAuth client.
  onMount(() => {
    const refresh = () => {
      if (!revoking && !connections.loading)
        void connections.refresh().catch(() => {
          // The query exposes the error and the reload action below.
        });
    };
    if (connections.ready) refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  });

  async function revoke(grantId: string, name: string) {
    problem = "";
    notice = "";
    revoking = grantId;
    try {
      const result = await revokeConnection({ organizationId, grantId });
      await connections.refresh();
      if (result.ok) notice = "Přístup odebrán. Propojení s aplikací " + name + " bylo zrušeno.";
      else if (result.reason === "not_found") notice = "Toto propojení už bylo zrušeno.";
      else problem = "Přístup se nepodařilo odebrat.";
    } catch {
      problem = "Odebrání přístupu se nepodařilo ověřit. Načtěte stránku znovu.";
    } finally {
      revoking = "";
    }
  }
</script>

<section class="grid min-w-0 gap-5 wrap-anywhere">
  <div>
    <h2 class="text-lg font-semibold tracking-tight @max-[48rem]/section:sr-only">
      {labels.integrations}
    </h2>
    <p class="text-sm text-muted-foreground">
      Aplikace, kterým jste povolili přístup k profilu {profile.name}.
    </p>
  </div>
  {#if problem}<p role="alert" class="text-destructive">{problem}</p>{/if}
  {#if notice}<p role="status" class="text-sm">{notice}</p>{/if}
  {#if connections.error}
    <div role="alert" class="text-destructive flex flex-wrap items-center gap-2">
      Propojení nelze načíst.
      <Button
        variant="outline"
        size="sm"
        class="max-md:h-11"
        disabled={connections.loading}
        onclick={() => connections.refresh().catch(() => undefined)}
      >
        {connections.loading ? "Načítám…" : "Načíst znovu"}
      </Button>
    </div>
  {:else if connections.current}
    <ul class="grid gap-3">
      {#each connections.current.grants as grant (grant.id)}
        {@const read = grant.scopes.includes("directory:read")}
        {@const restricted =
          !connections.current.canWrite &&
          grant.scopes.some(
            (scope) =>
              scope.endsWith(":write") || scope === "invoice:send" || scope === "invoice:remind"
          )}
        {@const write = grant.scopes.includes("directory:write") && !restricted}
        {@const dashboard = grant.scopes.includes("dashboard:read")}
        {@const invoices = grant.scopes.includes("invoice:read")}
        {@const emails = grant.scopes.includes("invoice:emails:read")}
        {@const payments = grant.scopes.includes("invoice:payments:read")}
        {@const recordPayments = grant.scopes.includes("invoice:payments:write") && !restricted}
        {@const issue = grant.scopes.includes("invoice:write") && !restricted}
        {@const correct = grant.scopes.includes("invoice:corrections:write") && !restricted}
        {@const recurring = grant.scopes.includes("invoice:recurring:write") && !restricted}
        {@const credits = grant.scopes.includes("invoice:credits:write") && !restricted}
        {@const send = grant.scopes.includes("invoice:send") && !restricted}
        {@const remind = grant.scopes.includes("invoice:remind") && !restricted}
        {@const billingPermissions = [
          dashboard && "Čtení přehledu fakturace",
          invoices && "Čtení faktur a konceptů, export vystavených faktur",
          emails && "Čtení historie e-mailů s fakturami a upomínkami",
          payments && "Čtení jednotlivých úhrad faktur",
          recordPayments && "Zápis a rušení úhrad faktur",
          issue && "Správa konceptů a vystavování faktur",
          correct && "Opravy vystavených faktur",
          recurring && "Správa pravidelných faktur",
          credits && "Vystavování dobropisů a storno faktur",
          send && "Odesílání faktur e-mailem",
          remind && "Odesílání upomínek e-mailem",
        ]
          .filter(Boolean)
          .join(" · ")}
        {@const channel = grant.resource.endsWith("/mcp") ? "MCP" : "REST API"}
        {@const detail =
          channel +
          " · " +
          date.format(new Date(grant.createdAt)) +
          " · #" +
          grant.id.slice(0, 6).toUpperCase()}
        <li>
          <Item.Root variant="outline">
            <Item.Media variant="icon"><Plug /></Item.Media>
            <Item.Content class="min-w-36">
              <Item.Title class="max-w-full">{grant.name}</Item.Title>
              <Item.Description class="line-clamp-none">
                {detail}<br />
                {#if read || write}
                  {read && write ? "Čtení a úpravy" : read ? "Čtení" : "Úpravy"} kontaktů a ceníku
                {/if}
                {#if billingPermissions}
                  {#if read || write}<br />{/if}
                  {billingPermissions}
                {/if}
                {#if read || write || billingPermissions}
                  {grant.scopes.includes("offline_access") ? " · i bez vaší přítomnosti" : ""}
                {:else}
                  Aktuálně bez přístupu
                {/if}
                {#if restricted}
                  <br />Vaše role účetní umožňuje aplikaci pouze čtení.
                {/if}
              </Item.Description>
            </Item.Content>
            <Item.Actions>
              <AlertDialog.Root>
                <AlertDialog.Trigger
                  disabled={!!revoking}
                  aria-busy={revoking === grant.id}
                  class={buttonVariants({ variant: "outline", size: "sm", class: "max-md:h-11" })}
                >
                  {#if revoking === grant.id}<LoaderCircle
                      class="animate-spin motion-reduce:animate-none"
                    />{:else}<Unplug />{/if}Odebrat přístup
                </AlertDialog.Trigger>
                <AlertDialog.Content
                  class="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto wrap-anywhere"
                >
                  <AlertDialog.Header>
                    <AlertDialog.Title>Odebrat přístup?</AlertDialog.Title>
                    <AlertDialog.Description>
                      Aplikace {grant.name} ztratí přístup k profilu {profile.name} jen přes toto propojení.
                      <span class="mt-2 block font-medium text-foreground">{detail}</span>
                    </AlertDialog.Description>
                  </AlertDialog.Header>
                  <AlertDialog.Footer>
                    <AlertDialog.Cancel class="max-md:h-11">Zpět</AlertDialog.Cancel>
                    <AlertDialog.Action
                      variant="destructive"
                      class="max-md:h-11"
                      onclick={() => revoke(grant.id, grant.name)}
                    >
                      Odebrat přístup
                    </AlertDialog.Action>
                  </AlertDialog.Footer>
                </AlertDialog.Content>
              </AlertDialog.Root>
            </Item.Actions>
          </Item.Root>
        </li>
      {:else}
        <li>
          <Empty.Root class="border">
            <Empty.Header>
              <Empty.Media variant="icon"><Plug /></Empty.Media>
              <Empty.Title>Žádné propojené aplikace</Empty.Title>
              <Empty.Description>
                Propojení zahájíte v aplikaci, kterou chcete připojit. V Cinkbotu pak vyberete
                profil a povolíte přístup.
              </Empty.Description>
            </Empty.Header>
          </Empty.Root>
        </li>
      {/each}
    </ul>
  {:else}
    <p role="status" class="noscript:hidden">Načítám propojení…</p>
    <noscript><p>Pro správu propojených aplikací zapněte JavaScript.</p></noscript>
  {/if}
  <dl class="grid min-w-0 gap-4 text-sm">
    {#each [{ label: "Adresa MCP serveru", path: "/mcp", action: "Kopírovat adresu MCP serveru" }, { label: "Adresa REST API", path: "/api/v1", action: "Kopírovat adresu REST API" }] as endpoint}
      <div class="grid min-w-0 gap-1.5">
        <dt class="font-medium">{endpoint.label}</dt>
        <dd class="grid min-w-0 gap-1">
          <CopyLink
            value={page.url.origin + endpoint.path}
            label={endpoint.label}
            action={endpoint.action}
          />
        </dd>
      </div>
    {/each}
  </dl>
  <a
    class="w-fit text-sm underline underline-offset-4"
    href="/api/v1/openapi.json"
    target="_blank"
    rel="noopener noreferrer"
  >
    Specifikace REST API (OpenAPI)<span class="sr-only"> v nové kartě</span>
  </a>
</section>
