<script lang="ts">
  import { ShieldCheck } from "@lucide/svelte";
  import { Button } from "@cinkbot/ui/button";
  import PasswordField from "#lib/components/PasswordField.svelte";
  import { labels, type Scope } from "#lib/integration-permissions.ts";
  import { roles } from "#lib/roles.ts";
  import { viewHref } from "#lib/navigation.ts";
  import type { PageProps } from "./$types";
  let { data, form }: PageProps = $props();
  const review = $derived(data.review);
  const title = {
    invite: "Pozvat do týmu",
    cancel: "Zrušit pozvánku",
    remove: "Odebrat přístup k profilu",
    role: "Změnit roli v týmu",
    revoke: "Odpojit aplikaci",
    permissions: "Změnit oprávnění aplikace",
    accounts: "Změnit účty na fakturách",
    connect: "Připojit bankovní avíza",
    disconnect: "Odpojit bankovní avíza",
    rotate: "Vyměnit adresu pro avíza",
    update: "Změnit nastavení avíz",
    acknowledge: "Potvrdit vyřešení problému s avízy",
  };
  const time = new Intl.DateTimeFormat("cs-CZ", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Prague",
  });
  const yesNo = (value: boolean) => (value ? "Zapnuto" : "Vypnuto");
</script>

{#snippet accounts(list: { account: string; label: string }[], main: string)}
  <ul>
    {#each list as row}
      <li>
        <bdi class="font-medium tabular-nums">{row.account}</bdi>
        {row.label}{row.account === main ? " · výchozí" : ""}
      </li>
    {:else}
      <li>Žádný účet</li>
    {/each}
  </ul>
  {#if list.length && !main}Bez výchozího účtu{/if}
{/snippet}
{#snippet scopes(list: string[])}
  <ul class="list-disc ps-4">
    {#each list as scope}
      <li>{labels[scope as Scope] ?? scope}</li>
    {:else}
      <li>Žádná oprávnění</li>
    {/each}
  </ul>
{/snippet}
<section class="mx-auto grid max-w-xl gap-5 py-5 text-sm wrap-anywhere">
  <div class="flex items-center gap-2 font-semibold text-muted-foreground">
    <ShieldCheck class="size-5" />Potvrzení změny
  </div>
  {#if form && "done" in form && form.done}
    <h1 class="text-xl font-semibold" role="status">{form.done}</h1>
  {:else if review}
    {@const d = review.details}
    <header class="grid gap-2">
      <h1 class="text-2xl font-semibold tracking-tight">{title[d.action]}</h1>
      <p>
        Žádost od aplikace <strong><bdi>{review.source}</bdi></strong> pro profil
        <strong>{data.profile.name}</strong>. Platí do {time.format(new Date(review.expiresAt))} pražského
        času.
      </p>
    </header>
    <div class="bg-card grid min-w-0 gap-4 rounded-xl border p-4">
      {#if d.action === "accounts"}
        <div>
          <h2 class="mb-1 font-semibold">Stávající účty</h2>
          {@render accounts(d.before, d.previousDefault)}
        </div>
        <div>
          <h2 class="mb-1 font-semibold">Nové nastavení pro další faktury</h2>
          {@render accounts(d.after, d.nextDefault)}
        </div>
        {#if d.disconnect.length}
          <p class="text-destructive">
            Smažeme adresy pro příjem avíz i uložené zůstatky pro {d.disconnect
              .map((r) => r.account)
              .join(", ")}.
          </p>
        {/if}
      {:else if d.action === "permissions" || d.action === "revoke"}
        <p>
          <strong><bdi>{d.name}</bdi></strong> · {d.resource} · {d.grantId.slice(-6).toUpperCase()}
        </p>
        <div>
          <h2 class="mb-1 font-semibold">Dosavadní oprávnění</h2>
          {@render scopes(d.currentScopes)}
        </div>
        {#if d.action === "permissions"}
          <div>
            <h2 class="mb-1 font-semibold">Po schválení</h2>
            {@render scopes(d.scopes)}
            {#if d.scopes.includes("offline_access")}<p class="mt-2">
                Přístup na pozadí zůstane aktivní. Zrušíte ho odpojením aplikace.
              </p>{/if}
          </div>
        {:else}
          <p>Aplikace okamžitě ztratí přístup k tomuto profilu.</p>
        {/if}
      {:else if d.action === "invite" || d.action === "cancel" || d.action === "role" || d.action === "remove"}
        <p class="font-semibold"><bdi>{d.email}</bdi></p>
        {#if d.previousRole}<p>Dosavadní role · {roles[d.previousRole]}</p>{/if}
        {#if d.role}<p>Role · {roles[d.role]}</p>{/if}
        {#if d.action === "invite"}<p>
            Po potvrzení odešleme na tuto adresu pozvánku e-mailem.
          </p>{/if}
        {#if d.action === "remove"}<p>
            Člen okamžitě ztratí přístup k profilu včetně svých propojení.
          </p>{/if}
      {:else}
        <strong>{d.account}</strong>
        {#if d.action === "disconnect"}<p>
            Stávající adresa přestane fungovat a uložený zůstatek se smaže.
          </p>
        {:else if d.action === "rotate"}<p>
            Stávající adresa přestane fungovat. V bance nastavte novou adresu z nastavení účtu.
          </p>
        {:else if d.action === "acknowledge"}<p>Upozornění na problém s příjmem avíz se vymaže.</p>
        {:else if d.autoMatch !== undefined && d.trackBalance !== undefined}
          <p>Automatické párování · {yesNo(d.autoMatch)}</p>
          <p>Sledování zůstatku · {yesNo(d.trackBalance)}</p>
          {#if d.previousTrackBalance && !d.trackBalance}<p>Uložený zůstatek se smaže.</p>{/if}
        {/if}
      {/if}
    </div>
    <p>Potvrďte jen změnu, kterou jste sami zadali. Heslo zůstává v Cinkbotu.</p>
    <form method="POST" action="?/decide" class="grid gap-4">
      <input type="hidden" name="userId" value={data.user.id} />
      <input type="hidden" name="organizationId" value={data.profile.id} />
      <PasswordField label="Současné heslo" pending={false} />
      {#if form && "problem" in form && form.problem}<p role="alert" class="text-destructive">
          {form.problem}
        </p>{/if}
      <div class="flex flex-wrap gap-2">
        <Button type="submit" name="decision" value="approve" class="max-md:h-11">
          Potvrdit změnu
        </Button>
        <Button
          type="submit"
          variant="outline"
          name="decision"
          value="reject"
          formnovalidate
          class="max-md:h-11"
        >
          Zamítnout
        </Button>
      </div>
    </form>
  {:else}
    <h1 class="text-xl font-semibold">Žádost už není dostupná</h1>
    <p>
      Žádost mohla vypršet, změnit se nebo už byla vyřízená. Zkontrolujte přihlášený účet a případně
      požádejte o nový návrh.
    </p>
  {/if}
  <a class="underline underline-offset-4" href={viewHref(data.profile.slug, "overview")}>
    Zpět na přehled
  </a>
</section>
