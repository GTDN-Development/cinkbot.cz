<script lang="ts">
  import { bankForAccount } from "@cinkbot/core/bank";
  import { tick } from "svelte";
  import { invalidate } from "$app/navigation";
  import {
    ChevronDown,
    CircleAlert,
    ExternalLink,
    Landmark,
    MailPlus,
    RefreshCw,
    SlidersHorizontal,
    Unplug,
    X,
  } from "@lucide/svelte";
  import { Badge } from "@cinkbot/ui/badge";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Dialog from "@cinkbot/ui/dialog";
  import { Switch } from "@cinkbot/ui/switch";
  import { saveBankConnection, type getBankConnections } from "../bank.remote.ts";
  import CopyLink from "../components/CopyLink.svelte";

  type Connection = Awaited<ReturnType<typeof getBankConnections>>[number];

  let {
    organizationId,
    account,
    caption,
    connection,
    disabled,
  }: {
    organizationId: string;
    account: string;
    caption: string;
    connection?: Connection;
    disabled: boolean;
  } = $props();

  const bank = $derived(bankForAccount(account));
  const bankName = $derived(bank?.name);
  const issues = {
    format: "Některé avízo se nepodařilo rozpoznat. Zkontrolujte pohyb v bance.",
    account: "Účet v avízu nesouhlasí. Zkontrolujte adresu nastavenou pro tento účet.",
    conflict: "Pod stejným ID dorazily různé údaje. Zkontrolujte platbu v bance.",
    balance_conflict: "Banka uvedla pro stejný čas různé zůstatky. Ověřte aktuální stav v bance.",
  } satisfies Record<NonNullable<Connection["problem"]>, string>;
  const received = new Intl.DateTimeFormat("cs-CZ", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/Prague",
  });
  const uid = $props.id();
  let open = $state(false);
  let saving = $state(false);
  let error = $state("");
  let notice = $state("");
  let view = $state<"edit" | "rotate" | "disconnect">("edit");
  let original = $state.raw<Connection>();
  let autoMatch = $state(false);
  let trackBalance = $state(false);
  const stale = $derived(
    original?.id !== connection?.id || original?.version !== connection?.version
  );
  const changed = $derived(
    !!original && (autoMatch !== original.autoMatch || trackBalance !== original.trackBalance)
  );
  let title = $state<HTMLElement | null>(null);

  function toggle(next: boolean) {
    if (saving) return;
    notice = "";
    if (next) {
      // Keep the version the owner saw, including across a refresh on tab resume.
      original = connection;
      autoMatch = connection?.autoMatch ?? false;
      trackBalance = connection?.trackBalance ?? false;
      view = "edit";
      error = "";
    }
    open = next;
  }

  async function changeView(next: typeof view) {
    view = next;
    error = notice = "";
    await tick();
    title?.focus();
  }

  function request(acknowledge: boolean): Parameters<typeof saveBankConnection>[0] {
    if (!original) return { organizationId, action: "connect", account, autoMatch, trackBalance };
    const key = { organizationId, id: original.id, version: original.version };
    if (acknowledge) return { ...key, action: "acknowledge" };
    if (view === "edit") return { ...key, action: "update", autoMatch, trackBalance };
    return { ...key, action: view };
  }

  async function save(acknowledge = false) {
    if (saving || stale) return;
    saving = true;
    error = notice = "";
    const input = request(acknowledge);
    const { action } = input;
    try {
      const result = await saveBankConnection(input);
      if (!result.ok) {
        error =
          result.reason === "conflict" || result.reason === "not_found"
            ? "Propojení se mezitím změnilo. Obnovte stránku a zkontrolujte nastavení."
            : "Nastavení se nepodařilo uložit. Zkontrolujte účet a svá oprávnění.";
        return;
      }
      await invalidate("app:bank", true);
      await tick();
      if (action === "acknowledge") {
        open = false;
        notice = "Upozornění vyřešeno.";
      } else if (action === "disconnect" || action === "update") {
        open = false;
        notice = action === "disconnect" ? "Příjem avíz byl vypnut." : "Nastavení uloženo.";
      } else {
        if (connection?.id !== result.record.id) {
          error = "Adresu se nepodařilo načíst. Obnovte stránku.";
          return;
        }
        original = connection;
        await changeView("edit");
        notice =
          action === "rotate"
            ? "Nová adresa je připravená. Původní už nefunguje."
            : "Adresa pro avíza je připravená.";
      }
    } catch {
      error = "Změnu se nepodařilo ověřit. Obnovte stránku a zkontrolujte nastavení.";
    } finally {
      saving = false;
    }
  }
</script>

{#snippet timestamp(value: string)}
  <time class="tabular-nums" datetime={value}>{received.format(new Date(value))}</time>
{/snippet}

<div class="flex flex-wrap items-center gap-3 p-4 text-sm">
  <div
    class="bg-accent text-accent-foreground grid size-10 shrink-0 place-items-center rounded-lg @max-[24rem]/panel:hidden"
  >
    <Landmark class="size-5" />
  </div>
  <div class="grid min-w-0 flex-1 gap-1 wrap-anywhere">
    <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
      <h3 id={uid + "-account"} class="font-semibold">{bankName} · {caption}</h3>
      {#if connection}
        <Badge variant="secondary">
          {connection.autoMatch ? "Automatické párování" : "Ruční kontrola"}
        </Badge>
        {#if connection.trackBalance}<Badge variant="outline">Zůstatek na přehledu</Badge>{/if}
      {/if}
    </div>
    {#if connection}
      <div class="grid gap-0.5 text-[13px] text-muted-foreground">
        {#if connection.lastReceivedAt}
          <p>Poslední avízo · {@render timestamp(connection.lastReceivedAt)}</p>
        {:else}
          <p>Čekáme na první avízo od {@render timestamp(connection.activatedAt)}</p>
        {/if}
        {#if connection.lastMatchedAt}
          <p>Poslední automatické spárování · {@render timestamp(connection.lastMatchedAt)}</p>
        {:else if connection.autoMatch && connection.lastReceivedAt}
          <p>Zatím žádná automaticky spárovaná platba.</p>
        {/if}
      </div>
    {:else}
      <p class="text-[13px] text-muted-foreground">
        Pro příjem avíz v Kč vytvořte tomuto účtu vlastní e-mailovou adresu.
      </p>
    {/if}
    {#if connection?.problem}
      <p class="mt-1 flex gap-1.5 font-medium text-amber-800 dark:text-amber-200">
        <CircleAlert class="mt-0.5 size-4 shrink-0" />
        {issues[connection.problem]}
      </p>
    {/if}
    {#if notice && !open}<p role="status">{notice}</p>{/if}
  </div>
  <Dialog.Root bind:open={() => open, toggle}>
    <Dialog.Trigger
      {disabled}
      aria-describedby={uid + "-account"}
      class={buttonVariants({
        variant: connection ? "outline" : "default",
        class: "max-md:h-11 @max-[32rem]/panel:w-full",
      })}
    >
      {#if connection}<SlidersHorizontal />Nastavit avíza{:else}<MailPlus />Připojit {bankName}{/if}
    </Dialog.Trigger>
    <Dialog.Content
      showCloseButton={false}
      class="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-0 wrap-anywhere max-sm:h-dvh max-sm:max-h-dvh max-sm:max-w-full max-sm:rounded-none sm:max-w-lg [@media(max-height:30rem)]:block [@media(max-height:30rem)]:overflow-y-auto"
    >
      <Dialog.Header class="gap-1 border-b p-4 pr-14 text-left sm:pl-5">
        <Dialog.Title tabindex={-1} bind:ref={title}>
          {view === "rotate"
            ? "Změnit adresu pro avíza?"
            : view === "disconnect"
              ? "Odpojit účet?"
              : original
                ? "Nastavení avíz"
                : "Připojit " + bankName}
        </Dialog.Title>
        <Dialog.Description>{bankName} · {caption}</Dialog.Description>
      </Dialog.Header>
      <Dialog.Close
        disabled={saving}
        class={buttonVariants({
          variant: "ghost",
          size: "icon-sm",
          class: "absolute top-3 right-3 max-md:size-11",
        })}
      >
        <X /><span class="sr-only">Zavřít</span>
      </Dialog.Close>
      <div class="grid min-w-0 content-start gap-4 overflow-y-auto overscroll-contain p-4 sm:p-5">
        {#if stale && !saving}
          <p role="alert">Nastavení se mezitím změnilo. Zavřete dialog a znovu ho otevřete.</p>
        {:else if view === "rotate"}
          <p>
            Současná adresa okamžitě přestane přijímat zprávy. Nová avíza bude potřeba směrovat na
            novou adresu. Už přijaté platby zůstanou v přehledu.
          </p>
        {:else if view === "disconnect"}
          <p>
            Adresa pro avíza přestane fungovat a uložený zůstatek smažeme. Přijaté platby a dříve
            zapsané úhrady zůstanou beze změny.
          </p>
        {:else}
          {#if original}
            <div class="grid min-w-0 gap-2">
              {#if notice}<p role="status" class="font-medium">{notice}</p>{/if}
              {#if original.problem}
                <div class="grid gap-1 rounded-lg border p-3 text-[13px]">
                  <p>{issues[original.problem]}</p>
                  {#if original.problem !== "balance_conflict"}
                    <Button
                      variant="link"
                      size="sm"
                      disabled={saving || changed}
                      class="justify-self-start px-0 max-md:h-11"
                      onclick={() => save(true)}
                    >
                      Označit za vyřešené
                    </Button>
                  {/if}
                </div>
              {/if}
              <h3 class="font-medium">Adresa pro avíza</h3>
              {#key original.address}
                <CopyLink
                  value={original.address}
                  label="Adresa pro avíza"
                  action="Kopírovat adresu"
                  email
                />
              {/key}
            </div>
          {/if}
          <div class="grid gap-2 rounded-lg bg-muted p-3 text-[13px]">
            <p>
              <strong>Lokální režim.</strong> Příjem skutečných zpráv vyžaduje nastavit směrování pošty.
              Zatím nic neměňte v internetovém bankovnictví.
            </p>
            {#if bank?.source === "airbank"}
              <details class="group/guide">
                <summary
                  class="flex cursor-pointer items-center justify-between gap-2 font-medium hover:underline max-md:min-h-11 [&::-webkit-details-marker]:hidden"
                >
                  Jak nastavit avíza v Air Bank
                  <ChevronDown class="size-4 shrink-0 group-open/guide:rotate-180" />
                </summary>
                <p class="mt-2">Až bude příjem pošty v provozu, postupujte na počítači takto.</p>
                <ol class="my-2 grid list-decimal gap-2 pl-4 marker:font-semibold">
                  <li>
                    V internetovém bankovnictví otevřete <strong>Účty a karty</strong> a vyberte
                    účet <strong>{caption}</strong>.
                  </li>
                  <li>
                    V nabídce <strong>Možnosti</strong> otevřete
                    <strong>Info o dění na účtu</strong>. Vyberte <strong>Jiný kontakt</strong> a do
                    pole <strong>Mail</strong> vložte adresu pro avíza z Cinkbotu.
                  </li>
                  <li>
                    Pro změny zůstatku zapněte zasílání e-mailem při každém pohybu nad zvolenou
                    částku. Menší platby se do Cinkbotu nedostanou.
                  </li>
                  <li>
                    Klikněte na <strong>Pokračovat</strong> a potvrďte změnu. Po prvním pohybu tu ověřte
                    čas posledního avíza.
                  </li>
                </ol>
                <a
                  class="inline-flex items-center gap-1 font-medium underline underline-offset-4 max-md:min-h-11"
                  href="https://www.airbank.cz/co-vas-nejvic-zajima/nastaveni-upozorneni-pod-uctem/"
                  target="_blank"
                  rel="noreferrer"
                >
                  Nápověda Air Bank <ExternalLink class="size-3.5" />
                </a>
              </details>
            {/if}
          </div>
          <div class="flex items-start gap-4">
            <div class="grid flex-1 gap-1">
              <label for={uid + "-auto"} class="font-medium">Automatické párování</label>
              <p id={uid + "-auto-info"} class="text-[13px] text-muted-foreground">
                Při jednoznačné shodě účtu, variabilního symbolu a částky k úhradě zapíšeme platbu k
                faktuře. Jinak počká na vaši kontrolu.
              </p>
            </div>
            <Switch
              id={uid + "-auto"}
              class="mt-1"
              aria-describedby={uid + "-auto-info"}
              disabled={saving}
              bind:checked={autoMatch}
            />
          </div>
          <div class="flex items-start gap-4">
            <div class="grid flex-1 gap-1">
              <label for={uid + "-balance"} class="font-medium">Zůstatek na přehledu</label>
              <p id={uid + "-balance-info"} class="text-[13px] text-muted-foreground">
                Uložíme poslední známý zůstatek z avíza a čas podle banky. Údaj uvidí jen majitel
                profilu.
              </p>
              {#if original?.trackBalance && !trackBalance}
                <p role="status" class="text-[13px] font-medium">
                  Uložením smažete dosavadní zůstatek.
                </p>
              {/if}
            </div>
            <Switch
              id={uid + "-balance"}
              class="mt-1"
              aria-describedby={uid + "-balance-info"}
              disabled={saving}
              bind:checked={trackBalance}
            />
          </div>
          {#if original}
            <div class="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
              <Button
                variant="ghost"
                size="sm"
                class="max-md:h-11"
                disabled={saving || changed}
                onclick={() => changeView("rotate")}
              >
                <RefreshCw />Změnit adresu
              </Button>
              <Button
                variant="ghost"
                size="sm"
                class="text-destructive max-md:h-11"
                disabled={saving || changed}
                onclick={() => changeView("disconnect")}
              >
                <Unplug />Odpojit
              </Button>
            </div>
          {/if}
        {/if}
      </div>
      <div class="grid gap-2 border-t p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-5">
        {#if error}<p role="alert" class="text-destructive">{error}</p>{/if}
        <Dialog.Footer class="max-md:[&_button]:h-11">
          {#if view === "edit" || stale}
            <Dialog.Close disabled={saving} class={buttonVariants({ variant: "outline" })}>
              {original && !changed ? "Hotovo" : "Zrušit"}
            </Dialog.Close>
          {:else}
            <Button disabled={saving} variant="outline" onclick={() => changeView("edit")}>
              Zpět
            </Button>
          {/if}
          {#if !stale && (view !== "edit" || !original || changed)}
            <Button
              disabled={saving}
              variant={view === "disconnect" ? "destructive" : "default"}
              onclick={() => save()}
            >
              {saving
                ? "Ukládám…"
                : view === "rotate"
                  ? "Vygenerovat novou adresu"
                  : view === "disconnect"
                    ? "Odpojit účet"
                    : original
                      ? "Uložit změny"
                      : "Vytvořit adresu"}
            </Button>
          {/if}
        </Dialog.Footer>
      </div>
    </Dialog.Content>
  </Dialog.Root>
</div>
