<script lang="ts">
  import { onMount } from "svelte";
  import * as Card from "@cinkbot/ui/card";
  import * as Field from "@cinkbot/ui/field";
  import { Button } from "@cinkbot/ui/button";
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
  const labels = {
    "directory:read": "Číst klienty a ceník",
    "directory:write": "Přidávat, upravovat a archivovat klienty a položky",
    "invoice:read": "Číst faktury a koncepty",
    "invoice:write": "Vytvářet, upravovat a mazat koncepty a vystavovat faktury",
    offline_access: "Obnovovat přístup bez dalšího přihlášení",
  };
  const enabled = $state({
    "directory:read": true,
    "directory:write": false,
    "invoice:read": false,
    "invoice:write": false,
    offline_access: false,
  });
  const available = $derived(
    data.scopes.filter(
      (scope) =>
        scope !== "offline_access" && !(scope.endsWith(":write") && profile?.role === "accountant")
    )
  );
  const allowed = $derived(available.some((scope) => enabled[scope]));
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
  <form method="POST" class="grid gap-5">
    <input type="hidden" name="owner" value={data.owner} />
    {#if data.businesses.length}
      <Field.Field>
        <Field.Label for="profile">Fakturační profil</Field.Label>
        <NativeSelect.Root
          id="profile"
          name="organizationId"
          class="w-full"
          bind:value={selected}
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
      <Field.Set>
        <Field.Legend>Co může aplikace dělat?</Field.Legend>
        <Field.Group class="gap-4">
          {#each data.scopes as scope}
            {@const blocked = scope.endsWith(":write") && profile?.role === "accountant"}
            <Field.Field orientation="horizontal" class="justify-between">
              <Field.Content>
                <Field.Label for={scope}>{labels[scope]}</Field.Label>
                {#if scope === "directory:read"}
                  <Field.Description id="read-details">
                    Aplikace uvidí také kontaktní údaje a poznámky u klientů.
                  </Field.Description>
                {:else if scope === "invoice:read"}
                  <Field.Description>
                    Aplikace uvidí i fakturační údaje a částky na dokladech v tomto profilu.
                  </Field.Description>
                {:else if scope === "invoice:write" && !blocked}
                  <Field.Description>
                    Aplikace může vystavit fakturu vaším jménem bez dalšího potvrzení.
                  </Field.Description>
                {:else if blocked}<Field.Description>
                    Vaše role umožňuje jen čtení.
                  </Field.Description>{/if}
              </Field.Content>
              {#if mounted}
                <Switch
                  id={scope}
                  name="scope"
                  value={scope}
                  aria-describedby={scope === "directory:read" ? "read-details" : undefined}
                  checked={!blocked && enabled[scope]}
                  onCheckedChange={(checked) => (enabled[scope] = checked)}
                  disabled={blocked}
                />
              {:else}
                <input
                  type="checkbox"
                  id={scope}
                  name="scope"
                  value={scope}
                  aria-describedby={scope === "directory:read" ? "read-details" : undefined}
                  bind:checked={enabled[scope]}
                  disabled={blocked}
                />
              {/if}
            </Field.Field>
          {/each}
        </Field.Group>
      </Field.Set>
      {#if !available.length}
        <p role="status" class="text-sm text-muted-foreground">
          Pro tento profil nemůžete povolit žádnou z požadovaných činností.
          {data.businesses.length > 1
            ? "Vyberte jiný profil nebo připojení zrušte."
            : "Přihlaste se jiným účtem nebo připojení zrušte."}
        </p>
      {:else if mounted && !allowed}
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
    <p class="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
      Přístup udělte jen aplikaci, kterou znáte. Po potvrzení se vrátíte na <span
        class="font-medium wrap-anywhere text-foreground"
      >
        {data.redirectUri}
      </span>.
    </p>
    {#if form?.message}<Field.Error role="alert">{form.message}</Field.Error>{/if}
    <div class="grid gap-2">
      {#if data.businesses.length}<Button
          type="submit"
          name="decision"
          value="allow"
          disabled={!available.length || (mounted && (!profile || !allowed))}
        >
          Povolit přístup
        </Button>{/if}
      <Button type="submit" name="decision" value="deny" variant="outline" formnovalidate>
        Zrušit
      </Button>
      <Button type="submit" name="decision" value="switch" variant="link" formnovalidate>
        Přihlásit se jiným účtem
      </Button>
    </div>
  </form>
</Card.Content>
