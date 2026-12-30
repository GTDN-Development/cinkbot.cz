<script lang="ts">
  import { missingReadScope } from "@cinkbot/core/scope-pairs";
  import { missingImportReads } from "../import-access.ts";
  import ImportReadHint from "./ImportReadHint.svelte";
  import { onMount } from "svelte";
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
  } from "../integration-permissions.ts";
  import { Switch } from "@cinkbot/ui/switch";

  let {
    scopes,
    available,
    enabled = $bindable(),
    disabled,
    mcp,
    accessTokenMinutes,
  }: {
    scopes: Scope[];
    available: Scope[];
    enabled: Partial<Record<Scope, boolean>>;
    disabled: boolean;
    mcp: boolean;
    accessTokenMinutes?: number;
  } = $props();

  // Existing connections can only switch previously consented operations.
  const editing = $derived(accessTokenMinutes === undefined);
  const importScopes: Scope[] = [
    "directory:read",
    "directory:write",
    "invoice:read",
    "invoice:write",
    "invoice:payments:read",
    "invoice:payments:write",
    "dashboard:read",
  ];
  const canImport = $derived(importScopes.every((scope) => available.includes(scope)));
  const importing = $derived(
    canImport && available.every((scope) => !!enabled[scope] === importScopes.includes(scope))
  );

  const permissions = $derived(
    groups
      .map(({ id, title }) => {
        const requested = scopes.filter((scope) => summary[scope][0] === id);
        const eligible = requested.filter((scope) => available.includes(scope));
        const checked = eligible.filter((scope) => enabled[scope]);
        return { id, title, requested, scopes: eligible, checked };
      })
      .filter((group) => group.requested.length)
  );
  const all = $derived(available.length > 0 && available.every((scope) => enabled[scope]));
  const canAct = $derived(available.some((scope) => scope !== "offline_access"));
  const canRead = $derived(available.some((scope) => summary[scope][0] === "read"));
  const reading = $derived(
    canRead && available.every((scope) => !!enabled[scope] === (summary[scope][0] === "read"))
  );
  const custom = $derived(
    !reading && !importing && !all && available.some((scope) => enabled[scope])
  );
  const needed = $derived(missingReadScope(available.filter((s) => enabled[s])));
  const editsProfile = $derived(available.includes("supplier:write") && enabled["supplier:write"]);
  const sends = $derived(available.some((scope) => summary[scope][0] === "send" && enabled[scope]));
  const issues = $derived(available.includes("invoice:write") && enabled["invoice:write"]);
  const missing = $derived(missingImportReads(available.filter((scope) => enabled[scope])));
  const requestedReads = $derived(missing.filter((scope) => available.includes(scope)));
  function toggle(scopes: Scope[], active: boolean) {
    for (const scope of scopes) enabled[scope] = active;
  }
  function preset(type: "read" | "import") {
    for (const scope of available)
      enabled[scope] =
        type === "read" ? summary[scope][0] === "read" : importScopes.includes(scope);
  }
  let mounted = $state(false);
  onMount(() => {
    mounted = true;
  });
</script>

<section class="grid min-w-0 gap-2" aria-labelledby="access-heading">
  <div class="flex flex-wrap items-center justify-between gap-1">
    <h2 class="text-base font-medium" id="access-heading">
      {editing && custom ? "Vlastní výběr" : "Oprávnění"}
    </h2>
    {#if canAct && (!editing || available.length > 1)}
      <div
        class="flex flex-wrap items-center gap-1 max-sm:w-full noscript:hidden max-md:[&>button]:h-11 max-sm:[&>button]:grow max-sm:[&>button]:px-1.5 max-sm:[&>button]:text-[13px]"
      >
        {#if canRead && permissions.length > 1}
          <Button
            type="button"
            size="sm"
            variant={reading ? "secondary" : "ghost"}
            aria-pressed={reading}
            disabled={!mounted || disabled}
            onclick={() => preset("read")}
          >
            Jen čtení
          </Button>
        {/if}
        {#if canImport}
          <Button
            type="button"
            size="sm"
            variant={importing ? "secondary" : "ghost"}
            aria-pressed={importing}
            disabled={!mounted || disabled}
            onclick={() => preset("import")}
          >
            Import dat
          </Button>
        {/if}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!mounted || disabled}
          onclick={() => toggle(available, !all)}
        >
          {all ? "Vypnout vše" : "Zapnout vše"}
        </Button>
      </div>
    {/if}
  </div>
  {#if importing}
    <p class="text-sm text-muted-foreground">
      Import zahrnuje čtení i zápis kontaktů, faktur a úhrad a čtení přehledu. Odesílání e-mailů je
      vypnuté.
    </p>
  {/if}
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
            disabled={disabled || !total}
            checked={total > 0 && count === total}
            indeterminate={count > 0 && count < total}
            onCheckedChange={(active) => toggle(group.scopes, active)}
          />
        {/if}
        <details class="group/permissions">
          <summary
            class="focus-visible:ring-ring flex min-h-15 cursor-pointer list-none items-center gap-2 rounded-lg py-2 pr-3 pl-11 hover:bg-muted/40 focus-visible:ring-2 focus-visible:outline-none noscript:pl-3 [&::-webkit-details-marker]:hidden"
          >
            <div class="min-w-0 grow">
              <div class="flex items-center gap-2">
                <span class="font-medium">{group.title}</span>
                {#if mounted && total > 1}
                  <span class="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {count}/{total}
                  </span>
                {/if}
              </div>
              <p class="text-xs leading-4 text-muted-foreground" id={"description-" + group.id}>
                {group.id === "background" && !count
                  ? `Pro přístup delší než ${accessTokenMinutes} minut`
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
              {@const blocked = !available.includes(scope)}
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
                    disabled={disabled || blocked}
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
  {#if mounted && !disabled && missing.length}
    <div class="rounded-lg border bg-muted/40 p-3 text-sm">
      <ImportReadHint {missing} {mcp} profileRead={!!enabled["supplier:read"]} />
      {#if requestedReads.length}
        <Button
          type="button"
          class="mt-2 max-md:h-11 max-sm:w-full"
          size="sm"
          variant="outline"
          {disabled}
          onclick={() => toggle(requestedReads, true)}
        >
          Doplnit čtení pro import
        </Button>
      {/if}
      {#if requestedReads.length < missing.length}
        <p class="mt-2 text-muted-foreground">
          {#if editing}
            Zbývající oprávnění nejsou pro toto propojení dostupná. Pokud je vaše role umožňuje,
            připojte aplikaci znovu ke stejnému profilu a doplňte čtení pro import.
          {:else}
            O {requestedReads.length ? "zbývající" : "tato"} oprávnění musí aplikace požádat při připojení.
          {/if}
        </p>
      {/if}
    </div>
  {/if}
  {#if mounted && needed}
    {@const { read, write } = needed}
    {@const profile = read === "supplier:read"}
    <div class="rounded-lg border bg-muted/40 p-3 text-sm" role="status">
      {#if profile}
        Pro úpravy fakturačního profilu je potřeba i jeho čtení.
      {:else}
        Pro tyto změny je potřeba i oprávnění „{labels[read]}“.
      {/if}
      {#if available.includes(read)}
        <Button
          type="button"
          class="mt-2 max-md:h-11 max-sm:w-full"
          size="sm"
          variant="outline"
          {disabled}
          onclick={() => toggle([read], true)}
        >
          {profile ? "Povolit čtení profilu" : "Povolit čtení"}
        </Button>
      {:else}
        Aplikace o něj musí požádat při připojení.
      {/if}
      <Button
        type="button"
        class="mt-2 max-md:h-11 max-sm:w-full"
        size="sm"
        variant="ghost"
        {disabled}
        onclick={() => toggle([write], false)}
      >
        {profile ? "Vypnout úpravy profilu" : "Vypnout související zápis"}
      </Button>
    </div>
  {/if}
  {#if mounted && editsProfile && enabled["supplier:read"]}
    <p role="status" class="text-sm font-medium">
      Aplikace může bez dalšího potvrzení měnit dodavatele pro nové faktury i adresu pro odpovědi.
    </p>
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
