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
    "directory:read": "Číst kontakty a ceník",
    "directory:write": "Přidávat, upravovat a archivovat kontakty a položky ceníku",
    "dashboard:read": "Číst přehled fakturace",
    "invoice:read": "Číst faktury a koncepty",
    "invoice:emails:read": "Číst historii e-mailů s fakturami a upomínkami",
    "invoice:payments:read": "Číst jednotlivé úhrady faktur",
    "invoice:payments:write": "Zapisovat a rušit úhrady faktur",
    "invoice:locks:write": "Zamykat a odemykat vystavené doklady",
    "invoice:notes:read": "Číst interní poznámky u dokladů",
    "invoice:notes:write": "Přidávat a upravovat vlastní interní poznámky",
    "invoice:write": "Vytvářet, upravovat a mazat koncepty a vystavovat faktury",
    "invoice:corrections:write": "Opravovat vystavené faktury",
    "invoice:recurring:write": "Spravovat pravidelné faktury",
    "invoice:credits:write": "Vystavovat dobropisy a storno faktury",
    "invoice:send": "Odesílat faktury e-mailem",
    "invoice:remind": "Odesílat upomínky e-mailem",
    offline_access: "Obnovovat přístup bez dalšího přihlášení",
  };
  const enabled = $state({
    "directory:read": true,
    "directory:write": false,
    "dashboard:read": false,
    "invoice:read": false,
    "invoice:emails:read": false,
    "invoice:payments:read": false,
    "invoice:payments:write": false,
    "invoice:locks:write": false,
    "invoice:notes:read": false,
    "invoice:notes:write": false,
    "invoice:write": false,
    "invoice:corrections:write": false,
    "invoice:credits:write": false,
    "invoice:recurring:write": false,
    "invoice:send": false,
    "invoice:remind": false,
    offline_access: false,
  });
  const descriptions: Record<string, string> = {
    "directory:read": "Aplikace uvidí také kontaktní údaje a poznámky.",
    "dashboard:read":
      "Aplikace uvidí součty faktur a úhrad, dlužné částky, termíny splatnosti, poslední faktury a jména kontaktů s nejvyšším obratem i neaktivních kontaktů.",
    "invoice:read":
      "Aplikace uvidí fakturační údaje, částky, starší verze dokladů a celkový stav úhrady faktur. Uvidí také součty a průměrný termín úhrady podle kontaktů, šablony pravidelných faktur a plánované částky. Může exportovat vystavené faktury.",
    "invoice:emails:read":
      "Aplikace uvidí příjemce, předměty, celé texty zpráv a stav odeslání včetně dlužných částek v upomínkách.",
    "invoice:payments:read":
      "Aplikace uvidí částky, data a způsoby jednotlivých úhrad včetně poznámek a zrušených záznamů.",
    "invoice:payments:write":
      "Aplikace může bez dalšího potvrzení měnit stav úhrady faktur v Cinkbotu. Peníze se tím nepřevádějí.",
    "invoice:locks:write":
      "Aplikace může zamknout doklad proti úpravám i odemknout doklad zamčený jiným členem týmu.",
    "invoice:notes:read":
      "Aplikace uvidí texty interních poznámek členů týmu včetně autorů a času zápisu.",
    "invoice:notes:write":
      "Aplikace může vaším jménem psát poznámky pro tým a měnit i vaše dřívější poznámky.",
    "invoice:write": "Aplikace může vystavit fakturu vaším jménem bez dalšího potvrzení.",
    "invoice:corrections:write":
      "Aplikace může bez dalšího potvrzení změnit i částku nebo bankovní účet na vystavené faktuře. Původní verze zůstane v historii.",
    "invoice:recurring:write":
      "Aplikace může nastavit, upravit i zastavit automatické vystavování faktur. Naplánované šablony zůstanou v provozu i po odpojení aplikace.",
    "invoice:credits:write":
      "Aplikace může vystavit samostatný doklad na část nebo celou výši faktury. Sníží tím zůstatek faktury. Peníze se tím nepřevádějí.",
    "invoice:send":
      "Aplikace uvidí předvyplněný e-mail a může bez dalšího potvrzení odeslat fakturu v PDF i na jinou adresu, než má odběratel.",
    "invoice:remind":
      "Aplikace uvidí dlužnou částku, návrh zprávy s platebními údaji, příjemce, adresu pro odpověď a stav poslední upomínky. Po splatnosti může bez dalšího potvrzení poslat upomínku i na jinou adresu, než má odběratel.",
  };
  function blockedForProfile(scope: (typeof data.scopes)[number]) {
    return scope !== "offline_access" && !!profile && !profile.permissions.includes(scope);
  }
  const available = $derived(
    data.scopes.filter((scope) => scope !== "offline_access" && !blockedForProfile(scope))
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
                  aria-describedby={describedBy}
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
      Přístup povolte jen tehdy, pokud jste připojení sami zahájili. Název místní aplikace nelze
      ověřit. Po potvrzení se vrátíte na <span class="font-medium wrap-anywhere text-foreground">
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
