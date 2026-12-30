<script lang="ts">
  import { missingReadScope } from "@cinkbot/core/scope-pairs";
  import { onMount } from "svelte";
  import * as Card from "@cinkbot/ui/card";
  import * as Field from "@cinkbot/ui/field";
  import { Button } from "@cinkbot/ui/button";
  import PermissionPicker from "../../lib/components/PermissionPicker.svelte";
  import type { Scope } from "../../lib/integration-permissions.ts";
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
  const allowed = $derived(available.some((scope) => scope !== "offline_access" && enabled[scope]));
  const canAct = $derived(available.some((scope) => scope !== "offline_access"));
  const needsRead = $derived(!!missingReadScope(available.filter((s) => enabled[s])));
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
  <form method="POST" class="grid grid-cols-1 gap-4">
    <input type="hidden" name="owner" value={data.owner} />
    {#if data.businesses.length}
      {#if data.businesses.length === 1}
        {@const business = data.businesses[0]}
        <input type="hidden" name="organizationId" value={business.id} />
        <div class="grid gap-1 rounded-lg border p-3 text-sm wrap-anywhere">
          <span class="text-xs text-muted-foreground">Fakturační profil</span>
          <strong class="font-medium">{business.name}</strong>
          <span class="text-muted-foreground">
            {business.ico ? "IČO " + business.ico + " · " : ""}{roles[business.role]}
          </span>
        </div>
      {:else}
        <Field.Field class="min-w-0">
          <Field.Label for="profile">Fakturační profil</Field.Label>
          <NativeSelect.Root
            id="profile"
            name="organizationId"
            class="w-full min-w-0 max-md:[&_select]:h-11"
            bind:value={selected}
            onchange={() => {
              enabled = { "directory:read": true };
            }}
            required
          >
            <NativeSelect.Option value="" selected disabled>Vyberte profil</NativeSelect.Option>
            {#each data.businesses as business}
              <NativeSelect.Option value={business.id}>
                {business.name}{business.ico ? " · IČO " + business.ico : ""} · {roles[
                  business.role
                ]}
              </NativeSelect.Option>
            {/each}
          </NativeSelect.Root>
          {#if profile}
            <Field.Description class="wrap-anywhere sm:hidden" aria-live="polite">
              {profile.name}{profile.ico ? " · IČO " + profile.ico : ""} · {roles[profile.role]}
            </Field.Description>
          {/if}
        </Field.Field>
      {/if}
      <PermissionPicker
        scopes={data.scopes}
        {available}
        bind:enabled
        disabled={!profile}
        mcp={data.resource === "MCP"}
        accessTokenMinutes={data.accessTokenMinutes}
      />
      <p class="text-sm text-muted-foreground">
        Schválené činnosti můžete v části Moje propojení později vypnout a znovu zapnout. Další
        oprávnění vyžadují nový souhlas.
      </p>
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
        <Button href="/novy-profil" target="_blank" rel="noopener noreferrer" class="max-md:h-11">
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
    <div class="flex flex-wrap gap-2 max-md:[&>button]:h-11">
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
          disabled={!canAct || (mounted && (!profile || !allowed || needsRead))}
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
