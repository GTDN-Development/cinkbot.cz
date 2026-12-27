<script lang="ts">
  import { connectionAccess } from "../integration-permissions.ts";
  import { Badge } from "@cinkbot/ui/badge";
  import ConnectionPermissions from "./ConnectionPermissions.svelte";
  import { page } from "$app/state";
  import { onResume, refreshOnReuse } from "../refresh.svelte.ts";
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
  refreshOnReuse(() => connections);
  onResume(() => {
    if (!revoking && !connections.loading) void connections.refresh().catch(() => undefined);
  });

  async function permissionsSaved(name: string, mcp: boolean) {
    problem = "";
    notice =
      "Oprávnění pro " +
      name +
      " jsou uložená." +
      (mcp ? " V aplikaci obnovte seznam nástrojů." : "");
    try {
      await connections.refresh();
    } catch {
      problem = "Aktuální oprávnění se nepodařilo načíst. Obnovte stránku.";
    }
  }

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
        {@const access = connectionAccess(grant, connections.current.allowedScopes)}
        {@const channel = grant.resource.endsWith("/mcp") ? "MCP" : "REST API"}
        {@const detail =
          channel +
          " · " +
          date.format(new Date(grant.createdAt)) +
          " · #" +
          grant.id.slice(0, 6).toUpperCase()}
        <li class="@container/grant min-w-0">
          <Item.Root
            variant="outline"
            class="grid grid-cols-1 items-center gap-2 @min-[32rem]/grant:grid-cols-[auto_minmax(0,1fr)_auto]"
          >
            <Item.Media variant="icon" class="hidden self-start pt-0.5 @min-[32rem]/grant:flex">
              <Plug />
            </Item.Media>
            <Item.Content class="min-w-0">
              <Item.Title class="line-clamp-none max-w-full">{grant.name}</Item.Title>
              <Item.Description class="line-clamp-none text-[13px]">
                {channel} · #{grant.id.slice(0, 6).toUpperCase()} · {grant.lastUsedAt
                  ? "Poslední použití " + date.format(new Date(grant.lastUsedAt))
                  : "Připojeno " + date.format(new Date(grant.createdAt))}
              </Item.Description>
            </Item.Content>
            <div
              class="col-span-full flex flex-wrap gap-1.5 @min-[32rem]/grant:col-span-1 @min-[32rem]/grant:col-start-2"
            >
              {#each access.sections as group (group.id)}
                <Badge variant="secondary">
                  {group.id === "background" ? "Na pozadí" : group.title}
                </Badge>
              {:else}
                <Badge variant="outline">
                  {access.disabled ? "Aplikace je zakázaná" : "Aktuálně bez přístupu"}
                </Badge>
              {/each}
              {#if access.restricted.length && !access.disabled}
                <Badge variant="outline">Omezeno rolí</Badge>
              {/if}
            </div>
            <Item.Actions
              class="@max-[32rem]/grant:mt-1 @min-[32rem]/grant:col-start-3 @min-[32rem]/grant:row-span-2 @min-[32rem]/grant:row-start-1 @min-[32rem]/grant:gap-1"
            >
              <ConnectionPermissions
                {grant}
                {organizationId}
                {detail}
                {access}
                mcp={channel === "MCP"}
                onsaved={permissionsSaved}
              />
              <AlertDialog.Root>
                <AlertDialog.Trigger
                  disabled={!!revoking}
                  aria-busy={revoking === grant.id}
                  title="Odebrat přístup"
                  class={buttonVariants({
                    variant: "outline",
                    size: "sm",
                    class:
                      "max-md:h-11 @max-[32rem]/grant:border-transparent @max-[32rem]/grant:text-muted-foreground @max-[32rem]/grant:shadow-none",
                  })}
                >
                  {#if revoking === grant.id}<LoaderCircle
                      class="animate-spin motion-reduce:animate-none"
                    />{:else}<Unplug />{/if}<span>
                    Odebrat <span class="@max-[22rem]/grant:sr-only">přístup</span>
                  </span>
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
          <Empty.Root class="border @max-[28rem]/panel:gap-3 @max-[28rem]/panel:p-5">
            <Empty.Header>
              <Empty.Media variant="icon"><Plug /></Empty.Media>
              <Empty.Title>Žádné propojené aplikace</Empty.Title>
              <Empty.Description>
                U každé připojené aplikace tu můžete upravit oprávnění nebo jí odebrat přístup.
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
  <section aria-labelledby="mcp-title" class="grid min-w-0 gap-3 rounded-xl border p-4 text-sm">
    <h3 id="mcp-title" class="text-base font-semibold">Připojit aplikaci přes MCP</h3>
    <p class="text-muted-foreground">
      Ve webové nebo desktopové aplikaci přidejte vzdálený MCP server a vložte jeho adresu.
    </p>
    <div class="grid min-w-0 gap-1.5">
      <span class="font-medium">Adresa MCP serveru</span>
      <CopyLink
        value={page.url.origin + "/mcp"}
        label="Adresa MCP serveru"
        action="Kopírovat adresu MCP serveru"
      />
    </div>
    <p class="text-muted-foreground">
      Zvolte <strong class="font-medium text-foreground">Streamable HTTP</strong> a
      {#if connections.current?.registrationEnabled}
        <strong class="font-medium text-foreground">OAuth</strong> s automatickou registrací (DCR). API
        klíč nepotřebujete.
      {:else}
        <strong class="font-medium text-foreground">OAuth</strong>.
        {#if connections.current}O registraci aplikace požádejte správce serveru.{/if}
      {/if}
    </p>
    <p class="text-muted-foreground">
      V Cinkbotu pak vyberte fakturační profil a nastavte oprávnění pro každou aplikaci zvlášť.
    </p>
  </section>
  <div class="grid min-w-0 gap-1.5 text-sm">
    <span class="font-medium">Adresa REST API</span>
    <CopyLink
      value={page.url.origin + "/api/v1"}
      label="Adresa REST API"
      action="Kopírovat adresu REST API"
    />
  </div>
  <a
    class="inline-flex w-fit items-center text-sm underline underline-offset-4 max-md:min-h-11"
    href="/api/v1/openapi.json"
    target="_blank"
    rel="noopener noreferrer"
  >
    Specifikace REST API (OpenAPI)<span class="sr-only"> v nové kartě</span>
  </a>
</section>
