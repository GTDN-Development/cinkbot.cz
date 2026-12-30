<script lang="ts">
  import { enhance, type SubmitFunction } from "$app/forms";
  import { onMount, type Snippet } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import {
    BookOpen,
    CircleHelp,
    ContactRound,
    ExternalLink,
    FileText,
    LayoutDashboard,
    Settings,
    Tags,
    LoaderCircle,
    LogOut,
    Menu,
    UserRound,
    X,
  } from "@lucide/svelte";
  import MobileAccount from "./MobileAccount.svelte";
  import ProfileAvatar from "./ProfileAvatar.svelte";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Dialog from "@cinkbot/ui/dialog";
  import * as DropdownMenu from "@cinkbot/ui/dropdown-menu";
  import { Kbd } from "@cinkbot/ui/kbd";
  import { Separator } from "@cinkbot/ui/separator";
  import * as Sheet from "@cinkbot/ui/sheet";
  import Brand from "./Brand.svelte";
  import ThemeSwitcher, { themeChoices } from "./ThemeSwitcher.svelte";
  import { getTheme } from "../theme.svelte.ts";
  import { isSettingsView, labels, viewHref, viewLabel, type View } from "../navigation.ts";
  import { preferredViewHref } from "../page-size.ts";
  import type { WorkspaceData } from "../workspace.ts";
  import ProfileSwitcher from "./ProfileSwitcher.svelte";
  import QuickSearch from "./QuickSearch.svelte";
  import NotificationBell from "./NotificationBell.svelte";

  let {
    data,
    submit,
    view,
    signingOut,
    switchingTo,
    children,
  }: {
    data: WorkspaceData;
    submit: SubmitFunction;
    view: View;
    signingOut: boolean;
    switchingTo: string;
    children: Snippet;
  } = $props();

  const width = "mx-auto w-full max-w-7xl min-w-0 px-4 sm:px-6 lg:px-8";
  const guides = {
    href: "https://cinkbot.cz/docs",
    target: "_blank",
    rel: "noopener noreferrer",
    "aria-description": "Otevře se v nové kartě",
  } as const;
  const theme = getTheme();
  const currentTheme = $derived(themeChoices.find((choice) => choice.value === theme.value)!);
  const profileId = $derived(data.profile.id);
  const slug = $derived(data.profile.slug);
  const owner = $derived(data.profile.role === "owner");
  const invoices = $derived(view === "invoices" || view === "recurring");
  const invoicePages = ["invoices", "recurring"] as const;
  const navigation = $derived([
    {
      target: "overview",
      icon: LayoutDashboard,
      label: labels.overview,
      current: view === "overview",
    },
    { target: "invoices", icon: FileText, label: "Faktury", current: invoices },
    {
      target: "customers",
      icon: ContactRound,
      label: labels.customers,
      current: view === "customers",
    },
    { target: "catalog", icon: Tags, label: labels.catalog, current: view === "catalog" },
    {
      target: owner ? "supplier" : "team",
      icon: Settings,
      label: "Nastavení",
      current: isSettingsView(view),
    },
  ] satisfies { target: View; icon: typeof FileText; label: string; current: boolean }[]);

  const mobileTrigger = buttonVariants({
    variant: "ghost",
    size: "icon",
    class: "size-11 @max-[16rem]/appbar:max-w-[46px]",
  });
  const closeButton = buttonVariants({
    variant: "ghost",
    size: "icon-sm",
    class: "absolute top-3 right-3 max-md:size-10",
  });

  let mounted = $state(false);
  let menu = $state(false);
  let help = $state(false);
  let shortcuts = $state(false);
  const desktop = new MediaQuery("(width >= 64rem)");
  let accountTrigger: HTMLButtonElement | null = $state(null);
  let logoutForm: HTMLFormElement;
  let previousFocus: HTMLElement | null;

  onMount(() => {
    mounted = true;
  });

  $effect(() => {
    if (desktop.current) menu = false;
  });

  function navHref(target: View) {
    return mounted ? preferredViewHref(data, target) : viewHref(slug, target);
  }

  function showHelp(onlyShortcuts: boolean) {
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    shortcuts = onlyShortcuts;
    help = true;
  }

  function handleKey(event: KeyboardEvent) {
    if (
      event.key !== "?" ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.defaultPrevented ||
      event.isComposing
    )
      return;
    if (
      event.target instanceof HTMLElement &&
      (event.target.isContentEditable || event.target.closest("input,textarea,select"))
    )
      return;
    if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
    event.preventDefault();
    showHelp(true);
  }
</script>

<svelte:document onkeydown={handleKey} />

{#snippet links(mobile: boolean)}
  <nav aria-label="Hlavní navigace" class={mobile ? "grid gap-1" : "hidden gap-1 lg:flex"}>
    {#each navigation as item (item.target)}
      <a
        href={navHref(item.target)}
        data-sveltekit-preload-code="hover"
        data-sveltekit-preload-data={item.target === "customers" || item.target === "invoices"
          ? "hover"
          : "tap"}
        aria-current={item.current ? "page" : undefined}
        onclick={() => (menu = false)}
        class={[
          "focus-visible:outline-ring aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground flex items-center rounded-md px-3 text-sm font-medium whitespace-nowrap text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2",
          mobile ? "min-h-11 gap-3" : "h-9 @max-[58rem]/appbar:px-1.5",
        ]}
      >
        {#if mobile}<item.icon aria-hidden="true" class="size-[18px]" />{/if}
        {item.label}
      </a>
    {/each}
    {#if mobile}
      <a
        {...guides}
        class="focus-visible:outline-ring flex min-h-11 items-center gap-3 rounded-md px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2"
        onclick={() => (menu = false)}
      >
        <CircleHelp class="size-[18px]" aria-hidden="true" />
        Nápověda
        <ExternalLink class="ml-auto size-4" aria-hidden="true" />
      </a>
    {/if}
  </nav>
{/snippet}

<div
  data-app-shell
  class={[
    "flex min-h-dvh min-w-0 flex-col max-lg:has-[[data-invoice-editor]]:pb-[var(--invoice-footer-height,calc(9rem+env(safe-area-inset-bottom)))]",
    invoices ? "[--header-height:7rem]" : "[--header-height:4rem]",
    "[@media(max-height:30rem)]:[--header-height:0rem]",
  ]}
>
  <a
    href="#main"
    class="fixed top-2 left-2 z-50 -translate-y-[150%] rounded-lg bg-background p-3 focus:translate-y-0"
  >
    Přejít na obsah
  </a>
  <header
    class="sticky top-0 z-10 shrink-0 bg-background shadow-[inset_0_-1px_0_0_var(--border)] [@media(max-height:30rem)]:relative"
  >
    <div class={[width, "@container/appbar relative flex h-16 items-center gap-1 lg:gap-3"]}>
      <a
        href={viewHref(slug, "overview")}
        class="shrink-0 rounded-sm py-1 max-md:relative max-md:after:absolute max-md:after:-inset-2.5 @min-[58rem]/appbar:mr-5"
        aria-label="Cinkbot, na přehled"
      >
        <span class="lg:@max-[51rem]/appbar:hidden @max-[21rem]/appbar:hidden">
          <Brand profile />
        </span>
        <span class="hidden lg:@max-[51rem]/appbar:inline @max-[21rem]/appbar:inline">
          <Brand profile compact width={26} />
        </span>
      </a>
      {@render links(false)}

      <div class="ml-auto flex items-center gap-1">
        <QuickSearch {data} />
        <NotificationBell organizationId={profileId} {slug} active={view === "notifications"} />
        <Separator
          orientation="vertical"
          class="mx-3 hidden data-vertical:h-5 data-vertical:self-center sm:block lg:@max-[51rem]/appbar:hidden noscript:hidden"
        />

        {#key profileId}
          <ProfileSwitcher {data} {submit} {switchingTo} />
        {/key}
        <Button
          variant="ghost"
          size="icon"
          class="hidden text-muted-foreground md:inline-flex noscript:hidden"
          aria-label="Nápověda"
          title="Nápověda"
          onclick={() => showHelp(false)}
        >
          <CircleHelp />
        </Button>
        <form
          method="POST"
          action="?/signOut"
          use:enhance={submit}
          bind:this={logoutForm}
          class="hidden lg:block noscript:block"
        >
          {#if mounted && desktop.current && data.user}
            <DropdownMenu.Root>
              <DropdownMenu.Trigger
                bind:ref={accountTrigger}
                aria-label={signingOut ? "Odhlašuji…" : "Účet a odhlášení"}
                title={data.user.name}
                disabled={signingOut}
              >
                {#snippet child({ props })}
                  <Button {...props} variant="ghost" size="icon" class="rounded-full">
                    {#if signingOut}
                      <LoaderCircle class="size-5 animate-spin motion-reduce:animate-none" />
                    {:else}
                      <ProfileAvatar name={data.user.name} src={data.user.avatar} />
                    {/if}
                  </Button>
                {/snippet}
              </DropdownMenu.Trigger>
              <DropdownMenu.Content align="end" class="w-60">
                <DropdownMenu.Group>
                  <DropdownMenu.Label class="grid gap-0.5">
                    <span class="truncate text-sm font-semibold">{data.user.name}</span>
                    <span class="truncate text-xs font-normal text-muted-foreground">
                      {data.user.email}
                    </span>
                  </DropdownMenu.Label>
                  <DropdownMenu.Separator />
                  <DropdownMenu.Item>
                    {#snippet child({ props })}
                      <a {...props} href={viewHref(slug, "account")}>
                        <UserRound />{labels.account}
                      </a>
                    {/snippet}
                  </DropdownMenu.Item>
                </DropdownMenu.Group>
                <DropdownMenu.Sub>
                  <DropdownMenu.SubTrigger>
                    <currentTheme.icon aria-hidden="true" />Vzhled
                    <span class="sr-only">{currentTheme.label}</span>
                  </DropdownMenu.SubTrigger>
                  <DropdownMenu.SubContent class="w-48" collisionPadding={8}>
                    <DropdownMenu.RadioGroup value={theme.value} aria-label="Vzhled">
                      {#each themeChoices as choice (choice.value)}
                        <DropdownMenu.RadioItem
                          value={choice.value}
                          closeOnSelect
                          onSelect={() => {
                            theme.select(choice.value);
                            accountTrigger?.focus({ preventScroll: true });
                          }}
                        >
                          <choice.icon aria-hidden="true" />{choice.label}
                        </DropdownMenu.RadioItem>
                      {/each}
                    </DropdownMenu.RadioGroup>
                  </DropdownMenu.SubContent>
                </DropdownMenu.Sub>
                <DropdownMenu.Separator />
                <DropdownMenu.Item onSelect={() => logoutForm.requestSubmit()}>
                  <LogOut />Odhlásit se
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          {:else if !mounted}
            <Button
              href={viewHref(slug, "account")}
              aria-label={labels.account}
              variant="ghost"
              size="icon"
              class="rounded-full noscript:hidden"
            >
              <ProfileAvatar name={data.user.name} src={data.user.avatar} />
            </Button>
            <Button
              type="submit"
              variant="ghost"
              aria-label="Odhlásit se"
              title="Odhlásit se"
              class="hidden size-11 p-0 lg:size-9 noscript:inline-flex sm:noscript:w-auto"
            >
              <LogOut /><span class="hidden sm:noscript:inline">Odhlásit se</span>
            </Button>
          {/if}
        </form>
      </div>

      <div class="lg:hidden">
        {#if mounted && !desktop.current}
          <Sheet.Root bind:open={menu}>
            <Sheet.Trigger class={mobileTrigger} aria-label="Otevřít nabídku">
              <Menu class="size-5" />
            </Sheet.Trigger>
            <Sheet.Content
              side="bottom"
              showCloseButton={false}
              class="mx-auto max-h-[90dvh] max-w-lg gap-0 rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))]"
            >
              <Sheet.Header class="border-b text-left">
                <Sheet.Title class="text-base font-semibold">Nabídka</Sheet.Title>
                <Sheet.Description class="truncate pr-12">{data.profile.name}</Sheet.Description>
              </Sheet.Header>
              <div class="overflow-y-auto overscroll-contain px-3 pt-2">
                {@render links(true)}
                <div class="mt-2 grid gap-1 border-t pt-2">
                  {#if data.user}
                    <MobileAccount
                      user={data.user}
                      profile={data.profile}
                      {signingOut}
                      closeMenu={() => (menu = false)}
                      signOut={() => logoutForm.requestSubmit()}
                    />
                  {/if}
                  <div class="flex flex-wrap items-center justify-between gap-2 px-3 py-1">
                    <div class="grid">
                      <span class="font-medium">Vzhled</span>
                      <span class="text-[13px] text-muted-foreground">{currentTheme.label}</span>
                    </div>
                    <ThemeSwitcher />
                  </div>
                </div>
              </div>
              <Sheet.Close class={closeButton} aria-label="Zavřít nabídku"><X /></Sheet.Close>
            </Sheet.Content>
          </Sheet.Root>
        {:else if !mounted}
          <details>
            <summary class={mobileTrigger} aria-label="Otevřít nabídku">
              <Menu class="size-5" />
            </summary>
            <div
              class="bg-popover absolute inset-x-4 top-14 z-10 max-h-[75dvh] overflow-y-auto rounded-lg border p-2 shadow-md"
            >
              {@render links(true)}
            </div>
          </details>
        {/if}
      </div>
    </div>

    {#if invoices}
      <nav
        class={[width, "flex h-12 items-stretch gap-4 overflow-x-auto max-[22rem]:gap-2 sm:gap-6"]}
        aria-label="Faktury"
      >
        {#each invoicePages as link}
          <a
            href={navHref(link)}
            aria-current={link === view ? "page" : undefined}
            class="focus-visible:outline-ring aria-[current=page]:text-primary flex items-center border-b-2 border-transparent text-sm font-medium whitespace-nowrap text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 aria-[current=page]:border-current"
          >
            {labels[link]}
          </a>
        {/each}
      </nav>
    {/if}
  </header>

  <main
    id="main"
    data-profile-id={profileId}
    tabindex="-1"
    class={[width, "flex-1 scroll-mt-(--header-height) pt-5 pb-8 sm:pt-8 sm:pb-12"]}
  >
    {#if data.businesses.length > 1 && !isSettingsView(view)}
      <!-- Keep the active company visible when the switcher only shows initials. -->
      <div class="@container/appbar">
        <p
          class="mb-1 hidden text-[13px] font-medium wrap-anywhere text-muted-foreground lg:@max-[58rem]/appbar:block @max-[37rem]/appbar:block"
        >
          {data.profile.name}
        </p>
      </div>
    {/if}
    {@render children()}
  </main>

  <footer class={width}>
    <div
      class="flex min-h-16 flex-wrap items-center justify-between gap-x-6 gap-y-1 border-t py-3 text-[13px] text-muted-foreground max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))]"
    >
      <span class="inline-flex items-center gap-2">
        <Brand profile compact width={15} alt="" /><span>
          Cinkbot.cz<span class="max-[23rem]:hidden"> · Fakturace pro OSVČ a malé firmy</span>
        </span>
      </span>
      {#if mounted}
        <div class="flex flex-wrap items-center gap-x-5 gap-y-2">
          <button
            type="button"
            class="min-h-9 hover:text-foreground hover:underline max-md:min-h-11"
            onclick={() => showHelp(false)}
          >
            Nápověda
          </button>
          <button
            type="button"
            class="flex min-h-9 items-center gap-1.5 hover:text-foreground hover:underline max-md:min-h-11"
            aria-label="Klávesové zkratky"
            aria-keyshortcuts="?"
            onclick={() => showHelp(true)}
          >
            Klávesové zkratky <Kbd class="border">?</Kbd>
          </button>
          <div class="hidden lg:block">
            <ThemeSwitcher />
          </div>
        </div>
      {/if}
    </div>
  </footer>
</div>

<Dialog.Root bind:open={help}>
  <Dialog.Content
    mobileSheet
    class="max-h-[85dvh] overflow-y-auto"
    onCloseAutoFocus={(event) => {
      if (previousFocus?.isConnected) {
        event.preventDefault();
        previousFocus.focus({ preventScroll: true });
      }
    }}
  >
    <Dialog.Header>
      <Dialog.Title>{shortcuts ? "Klávesové zkratky" : "Nápověda"}</Dialog.Title>
      <Dialog.Description class="sr-only">Orientace v aplikaci Cinkbot</Dialog.Description>
    </Dialog.Header>
    {#if !shortcuts}
      <div class="grid gap-3">
        <Button {...guides} variant="outline" class="justify-start max-md:h-11">
          <BookOpen aria-hidden="true" />
          Návody Cinkbotu
          <ExternalLink class="ml-auto size-4 text-muted-foreground" aria-hidden="true" />
        </Button>
        <p>Další profil vyberete nebo přidáte v horní liště pod ikonou profilu.</p>
        <div class="grid grid-cols-2 gap-2">
          {#each ["account", "team"] as const as target}
            <Button
              href={viewHref(slug, target)}
              variant="outline"
              class="h-auto min-h-9 px-2 text-center whitespace-normal max-md:min-h-11"
              onclick={() => (help = false)}
            >
              {viewLabel(target, owner)}
            </Button>
          {/each}
        </div>
      </div>
    {/if}
    <dl class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 [&>dd]:text-right">
      <dt>Hledat nebo spustit akci</dt>
      <dd><Kbd>Ctrl K</Kbd> / <Kbd>⌘ K</Kbd></dd>
      {#if data.profile.role !== "accountant"}
        <dt>Uložit koncept faktury</dt>
        <dd><Kbd>Ctrl S</Kbd> / <Kbd>⌘ S</Kbd></dd>
      {/if}
      <dt>Klávesové zkratky</dt>
      <dd><Kbd>?</Kbd></dd>
      <dt>Zavřít okno</dt>
      <dd><Kbd>Esc</Kbd></dd>
    </dl>
  </Dialog.Content>
</Dialog.Root>
