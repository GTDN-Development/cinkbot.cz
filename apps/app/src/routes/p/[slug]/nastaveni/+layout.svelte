<script lang="ts">
  import { page } from "$app/state";
  import {
    Building2,
    SlidersHorizontal,
    Landmark,
    Calculator,
    Palette,
    Users,
    UserRound,
    Plug,
    ChevronsUpDown,
  } from "@lucide/svelte";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import ProfileAvatar from "#lib/components/ProfileAvatar.svelte";
  import { businessAvatarUrl, viewLabel, resolveView, viewHref } from "#lib/navigation.ts";
  import { settingsSections } from "#lib/settings/sections.ts";
  import type { LayoutProps } from "./$types";
  let { data, children }: LayoutProps = $props();
  const profile = $derived(data.profile);
  const owner = $derived(profile.role === "owner");
  const links = [
    { view: "supplier", icon: Building2 },
    { view: "defaults", icon: SlidersHorizontal },
    { view: "appearance", icon: Palette },
    { view: "bank", icon: Landmark },
    { view: "accounting", icon: Calculator },
    { view: "team", icon: Users },
    { view: "integrations", icon: Plug },
    { view: "account", icon: UserRound },
  ] as const;
  const visibleLinks = $derived(links.filter(({ view }) => resolveView(view, owner) === view));
  const sections = $derived(settingsSections(data.view).filter((section) => !section.searchOnly));
  const fragment = $derived(page.url.hash === "#upominky" ? "#sablony" : page.url.hash);
  let mobile = $state<HTMLDetailsElement>();

  function closeOutside(event: Event) {
    if (mobile?.open && !event.composedPath().includes(mobile)) mobile.open = false;
  }

  function closeMenu() {
    if (mobile?.open) {
      mobile.open = false;
      mobile.querySelector("summary")?.focus({ preventScroll: true });
    }
  }
</script>

<svelte:document
  onpointerdown={closeOutside}
  onfocusin={(event) => {
    // WebKit can focus <main tabindex="-1"> on pointerdown inside a link.
    // Closing then would remove the link before the click reaches it.
    if (event.target instanceof HTMLElement && event.target.tabIndex >= 0) closeOutside(event);
  }}
  onkeydown={(event) => {
    if (event.key === "Escape" && !event.defaultPrevented) closeMenu();
  }}
/>

{#snippet menu()}
  <div class="grid gap-0.5">
    <div
      class="hidden items-center gap-2.5 px-2.5 pt-1 pb-2 text-sm font-semibold @min-[48rem]/section:flex"
    >
      <ProfileAvatar business name={profile.name} src={businessAvatarUrl(profile.avatarId)} />
      <span>{profile.name}</span>
    </div>
    {#each visibleLinks as link (link.view)}
      {#if link.view === "account"}
        <div class="my-1 border-t @min-[48rem]/section:mt-4">
          <div
            class="hidden items-center gap-2.5 px-2.5 pt-4 pb-1 text-sm font-semibold @min-[48rem]/section:flex"
          >
            <ProfileAvatar name={data.user.name} src={data.user.avatar} />
            <span>{data.user.name}</span>
          </div>
        </div>
      {/if}
      <Button
        class="aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground h-auto min-h-11 justify-start gap-2.5 py-1.5 text-left font-normal whitespace-normal aria-[current=page]:font-medium @min-[48rem]/section:min-h-9"
        variant="ghost"
        href={viewHref(profile.slug, link.view)}
        onclick={closeMenu}
        aria-current={data.view === link.view ? "page" : undefined}
      >
        <link.icon />{viewLabel(link.view, owner)}
      </Button>
      {#if data.view === link.view && sections.length}
        <div
          class="ml-[1.1rem] grid gap-0.5 border-l pl-2 @min-[48rem]/section:my-1 noscript:hidden"
        >
          {#each sections as section (section.id)}
            <a
              class="focus-visible:ring-ring aria-[current=location]:text-primary relative flex min-h-11 items-center rounded-md px-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:outline-none aria-[current=location]:font-medium @min-[48rem]/section:min-h-8"
              href={"#" + section.id}
              aria-current={fragment === "#" + section.id ? "location" : undefined}
              onclick={closeMenu}
            >
              {section.label}
            </a>
          {/each}
        </div>
      {/if}
    {/each}
  </div>
{/snippet}

<div class="@container/section w-full min-w-0 wrap-anywhere">
  <h1
    class="mb-4 text-2xl font-semibold tracking-tight @min-[48rem]/section:mb-6 @min-[48rem]/section:border-b @min-[48rem]/section:pb-5"
  >
    Nastavení
  </h1>
  <div
    class="flex flex-col gap-4 @min-[48rem]/section:flex-row @min-[48rem]/section:items-start @min-[48rem]/section:gap-12"
  >
    <nav
      aria-label="Nastavení"
      class="sticky top-(--header-height) z-8 min-w-0 bg-background @max-[48rem]/section:-mx-4 @max-[48rem]/section:-my-2 @max-[48rem]/section:px-4 @max-[48rem]/section:py-2 @min-[48rem]/section:top-[calc(var(--header-height,4rem)+1.5rem)] @min-[48rem]/section:max-h-[calc(100dvh-var(--header-height,4rem)-3rem)] @min-[48rem]/section:w-64 @min-[48rem]/section:shrink-0 @min-[48rem]/section:overflow-y-auto"
    >
      {#key data.view}
        <details
          bind:this={mobile}
          class="scroll-mt-[calc(var(--header-height)+.5rem)] @min-[48rem]/section:hidden"
        >
          <summary
            class={buttonVariants({
              variant: "outline",
              class: "h-auto min-h-11 w-full gap-2.5 py-2 text-left whitespace-normal",
            })}
          >
            {#if data.view === "account"}
              <ProfileAvatar name={data.user.name} src={data.user.avatar} />
            {:else}
              <ProfileAvatar
                business
                name={profile.name}
                src={businessAvatarUrl(profile.avatarId)}
              />
            {/if}
            <span class="grid min-w-0 flex-1">
              <span>{viewLabel(data.view, owner)}</span>
              <span class="truncate text-xs font-normal text-muted-foreground">
                {data.view === "account" ? data.user.name : profile.name}
              </span>
            </span>
            <ChevronsUpDown />
          </summary>
          <div
            class="bg-popover text-popover-foreground absolute inset-x-4 top-full max-h-[calc(100dvh-var(--header-height)-9rem)] overflow-y-auto overscroll-contain rounded-xl border p-2 shadow-md noscript:static noscript:mt-2"
          >
            {@render menu()}
          </div>
        </details>
      {/key}
      <div class="hidden @min-[48rem]/section:block">{@render menu()}</div>
    </nav>
    <div
      data-settings-panel
      class="@container/panel max-w-[45rem] min-w-0 space-y-7 @max-[48rem]/section:[--settings-offset:9rem] @min-[48rem]/section:flex-1"
    >
      {@render children()}
    </div>
  </div>
</div>

<style>
  a[aria-current="location"]::before {
    content: "";
    position: absolute;
    inset-block: 0.25rem;
    inset-inline-start: calc(-0.5rem - 1px);
    border-inline-start: 2px solid currentColor;
  }

  /* Fragment navigation should move keyboard focus to the section, without
     drawing a browser outline around an entire form or fieldset. */
  [data-settings-panel] :global([data-settings-section]:focus) {
    outline: none;
  }

  [data-settings-panel] :global([data-settings-section]:focus-visible > :is(h2, h3, legend, label)),
  [data-settings-panel] :global([data-settings-section]:focus-visible > div > h2) {
    margin-inline-start: -0.625rem;
    padding-inline-start: calc(0.625rem - 2px);
    border-inline-start: 2px solid currentColor;
  }
</style>
