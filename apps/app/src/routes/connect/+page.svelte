<script lang="ts">
  import { missingImportReads } from "../../lib/import-access.ts";
  import ImportReadHint from "../../lib/components/ImportReadHint.svelte";
  import { onMount } from "svelte";
  import * as Card from "@cinkbot/ui/card";
  import * as Field from "@cinkbot/ui/field";
  import { Button } from "@cinkbot/ui/button";
  import { ChevronDownIcon } from "@lucide/svelte";
  import { Checkbox } from "@cinkbot/ui/checkbox";
  import {
    groups,
    summary,
    describe,
    labels,
    descriptions,
    type Scope,
  } from "../../lib/integration-permissions.ts";
  import { Switch } from "@cinkbot/ui/switch";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import { roles } from "../../lib/roles.ts";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
  let selected = $state<string>();
  const profile = $derived(
    data.businesses.length === 1
      ? data.businesses[0]
      : data.businesses.find((b) => b.id === selected)
  );
  let enabled = $state<Partial<Record<Scope, boolean>>>({ "directory:read": true });
  function blockedForProfile(scope: Scope) {
    return scope !== "offline_access" && !!profile && !profile.permissions.includes(scope);
  }
  const available = $derived(data.scopes.filter((scope) => !blockedForProfile(scope)));
  const permissions = $derived(
    groups
      .map(({ id, title }) => {
        const requested = data.scopes.filter((scope) => summary[scope][0] === id);
        const scopes = requested.filter((scope) => !blockedForProfile(scope));
        const checked = scopes.filter((scope) => enabled[scope]);
        return { id, title, requested, scopes, checked };
      })
      .filter((group) => group.requested.length)
  );
  const all = $derived(available.length > 0 && available.every((scope) => enabled[scope]));
  const allowed = $derived(available.some((scope) => scope !== "offline_access" && enabled[scope]));
  const canAct = $derived(available.some((scope) => scope !== "offline_access"));
  const canRead = $derived(available.some((scope) => summary[scope][0] === "read"));
  const editsProfile = $derived(available.includes("supplier:write") && enabled["supplier:write"]);
  const needsProfileRead = $derived(editsProfile && !enabled["supplier:read"]);
  const sends = $derived(available.some((scope) => summary[scope][0] === "send" && enabled[scope]));
  const issues = $derived(available.includes("invoice:write") && enabled["invoice:write"]);
  const missing = $derived(missingImportReads(available.filter((scope) => enabled[scope])));
  const requestedReads = $derived(missing.filter((scope) => available.includes(scope)));
  function toggle(scopes: Scope[], active: boolean) {
    for (const scope of scopes) enabled[scope] = active;
  }
  function onlyRead() {
    for (const scope of available) enabled[scope] = summary[scope][0] === "read";
  }
  let mounted = $state(false);
  onMount(() => {
    mounted = true;
  });
</script>

<Card.Header class="min-w-0 wrap-anywhere">
  <Card.Title><h1 class="text-xl">Připojit aplikaci {data.clientName}?</h1></Card.Title>
  <Card.Description>Účet {data.email} · {data.resource}</Card.Description>
</Card.Header>
<Card.Content class="min-w-0">
  <form method="POST" class="grid gap-4">
    <input type="hidden" name="owner" value={data.owner} />
    {#if data.businesses.length}
      <Field.Field>
        <Field.Label for="profile">Fakturační profil</Field.Label>
        <NativeSelect.Root
          id="profile"
          name="organizationId"
          class="w-full"
          bind:value={selected}
          onchange={() => {
            enabled = { "directory:read": true };
          }}
          required
        >
          {#if data.businesses.length > 1}<NativeSelect.Option value="" selected disabled>
              Vyberte profil
            </NativeSelect.Option>{/if}
          {#each data.businesses as business}
            <NativeSelect.Option value={business.id}>
              {business.name}{business.ico ? " · IČO " + business.ico : ""} · {roles[business.role]}
            </NativeSelect.Option>
          {/each}
        </NativeSelect.Root>
      </Field.Field>
      <section class="grid min-w-0 gap-2" aria-labelledby="access-heading">
        <div class="flex flex-wrap items-center justify-between gap-x-1">
          <h2 class="text-base font-medium" id="access-heading">Oprávnění</h2>
          {#if mounted && canAct}
            <div class="flex items-center gap-1">
              {#if canRead && permissions.length > 1}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={!profile}
                  onclick={onlyRead}
                >
                  Jen čtení
                </Button>
              {/if}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!profile}
                onclick={() => toggle(available, !all)}
              >
                {all ? "Vypnout vše" : "Zapnout vše"}
              </Button>
            </div>
          {/if}
        </div>
        <div class="min-w-0 divide-y rounded-lg border">
          {#each permissions as group (group.id)}
            {@const count = group.checked.length}
            {@const total = group.scopes.length}
            <div class="relative">
              {#if mounted}
                <Checkbox
                  class="data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary data-[state=indeterminate]:text-primary-foreground absolute top-5 left-3 size-5"
                  aria-label={group.title}
                  aria-describedby={"description-" + group.id}
                  disabled={!profile || !total}
                  checked={total > 0 && count === total}
                  indeterminate={count > 0 && count < total}
                  onCheckedChange={(active) => toggle(group.scopes, active)}
                />
              {/if}
              <details class="group/permissions">
                <summary
                  class="focus-visible:ring-ring flex min-h-15 cursor-pointer list-none items-center gap-2 rounded-lg py-2 pr-3 pl-11 hover:bg-muted/40 focus-visible:ring-2 focus-visible:outline-none [&::-webkit-details-marker]:hidden"
                >
                  <div class="min-w-0 grow">
                    <div class="flex items-center gap-2">
                      <span class="font-medium">{group.title}</span>
                      {#if mounted && total > 1}
                        <span class="text-xs text-muted-foreground tabular-nums">
                          {count}/{total}
                        </span>
                      {/if}
                    </div>
                    <p
                      class="text-xs leading-4 text-muted-foreground"
                      id={"description-" + group.id}
                    >
                      {group.id === "background" && !count
                        ? `Pro přístup delší než ${data.accessTokenMinutes} minut`
                        : describe(mounted && count ? group.checked : group.scopes)}
                    </p>
                  </div>
                  <ChevronDownIcon
                    class="size-4 shrink-0 text-muted-foreground group-open/permissions:rotate-180"
                    aria-hidden="true"
                  />
                </summary>
                <Field.Group class="gap-4 px-3 pt-1 pb-4">
                  {#each group.requested as scope (scope)}
                    {@const blocked = blockedForProfile(scope)}
                    {@const description = blocked
                      ? "Vaše role tuto činnost neumožňuje."
                      : descriptions[scope]}
                    {@const describedBy = description ? scope + "-details" : undefined}
                    <Field.Field orientation="horizontal" class="justify-between">
                      <Field.Content>
                        <Field.Label for={scope}>{labels[scope]}</Field.Label>
                        {#if description}
                          <Field.Description id={describedBy}>{description}</Field.Description>
                        {/if}
                      </Field.Content>
                      {#if mounted}
                        <Switch
                          id={scope}
                          name="scope"
                          value={scope}
                          aria-describedby={describedBy}
                          checked={!blocked && !!enabled[scope]}
                          onCheckedChange={(checked) => (enabled[scope] = checked)}
                          disabled={!profile || blocked}
                        />
                      {:else}
                        <input
                          type="checkbox"
                          id={scope}
                          name="scope"
                          value={scope}
                          aria-describedby={describedBy}
                          bind:checked={enabled[scope]}
                          disabled={blocked}
                        />
                      {/if}
                    </Field.Field>
                  {/each}
                </Field.Group>
              </details>
            </div>
          {/each}
        </div>
        {#if mounted && profile && missing.length}
          <div class="rounded-lg border bg-muted/40 p-3 text-sm">
            <ImportReadHint
              {missing}
              mcp={data.resource === "MCP"}
              profileRead={!!enabled["supplier:read"]}
            />
            {#if requestedReads.length}
              <Button
                type="button"
                class="mt-2"
                size="sm"
                variant="outline"
                onclick={() => toggle(requestedReads, true)}
              >
                Doplnit čtení pro import
              </Button>
            {/if}
            {#if requestedReads.length < missing.length}
              <p class="mt-2 text-muted-foreground">
                O {requestedReads.length ? "zbývající" : "tato"} oprávnění musí aplikace požádat při připojení.
              </p>
            {/if}
          </div>
        {/if}
        {#if mounted && editsProfile}
          {#if needsProfileRead}
            <div class="rounded-lg border bg-muted/40 p-3 text-sm" role="status">
              Pro úpravy fakturačního profilu je potřeba i jeho čtení.
              {#if available.includes("supplier:read")}
                <Button
                  type="button"
                  class="mt-2"
                  size="sm"
                  variant="outline"
                  onclick={() => toggle(["supplier:read"], true)}
                >
                  Povolit čtení profilu
                </Button>
              {:else}
                Aplikace o něj musí požádat při připojení.
              {/if}
              <Button
                type="button"
                class="mt-2"
                size="sm"
                variant="ghost"
                onclick={() => toggle(["supplier:write"], false)}
              >
                Vypnout úpravy profilu
              </Button>
            </div>
          {:else}
            <p role="status" class="text-sm font-medium">
              Aplikace může bez dalšího potvrzení měnit dodavatele pro nové faktury i adresu pro
              odpovědi.
            </p>
          {/if}
        {/if}
        {#if mounted && (issues || sends)}
          <p role="status" class="text-sm font-medium">
            Aplikace může vaším jménem bez dalšího potvrzení {issues && sends
              ? "vystavovat faktury a odesílat e-maily"
              : issues
                ? "vystavovat faktury"
                : "odesílat e-maily"}.
            {#if issues && sends}
              Na importovaných dokladech přitom může být i účet mimo profil.
            {/if}
          </p>
        {/if}
      </section>
      {#if !canAct}
        <p role="status" class="text-sm text-muted-foreground">
          Pro tento profil nemůžete povolit žádnou z požadovaných činností.
          {data.businesses.length > 1
            ? "Vyberte jiný profil nebo připojení zrušte."
            : "Přihlaste se jiným účtem nebo připojení zrušte."}
        </p>
      {:else if mounted && profile && !allowed}
        <p role="status" class="text-sm text-muted-foreground">Vyberte alespoň jednu činnost.</p>
      {/if}
    {:else}
      <div class="grid gap-3">
        <p>
          Nejprve si vytvořte fakturační profil. Potom se vraťte na tuto kartu a obnovte stránku.
        </p>
        <Button href="/novy-profil" target="_blank" rel="noopener noreferrer">
          Vytvořit profil v nové kartě
        </Button>
      </div>
    {/if}
    <p class="text-xs leading-5 text-muted-foreground">
      Přístup povolte, jen pokud jste připojení sami zahájili.
      {#if data.redirectUri.startsWith("http://")}Název místní aplikace nelze ověřit.{/if}
      Po potvrzení se vrátíte na
      <span class="font-medium wrap-anywhere text-foreground">
        {data.redirectUri}
      </span>.
    </p>
    {#if form?.message}<Field.Error role="alert">{form.message}</Field.Error>{/if}
    <div class="flex flex-wrap gap-2">
      <Button
        class="grow"
        type="submit"
        name="decision"
        value="deny"
        variant="outline"
        formnovalidate
      >
        Zrušit
      </Button>
      {#if data.businesses.length}<Button
          class="grow-[2]"
          type="submit"
          name="decision"
          value="allow"
          disabled={!canAct || (mounted && (!profile || !allowed || needsProfileRead))}
        >
          Povolit přístup
        </Button>{/if}
      <Button
        class="w-full"
        type="submit"
        name="decision"
        value="switch"
        variant="link"
        formnovalidate
      >
        Přihlásit se jiným účtem
      </Button>
    </div>
  </form>
</Card.Content>
