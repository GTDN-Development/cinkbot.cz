<script lang="ts">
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
</script>

{#snippet menu()}
  <div class="grid gap-0.5">
    <div class="flex items-center gap-2.5 px-2.5 pt-1 pb-2 text-sm font-semibold">
      <ProfileAvatar business name={profile.name} src={businessAvatarUrl(profile.avatarId)} />
      <span>{profile.name}</span>
    </div>
    {#each visibleLinks as link (link.view)}
      {#if link.view === "account"}
        <div class="mt-4 flex items-center gap-2.5 border-t px-2.5 pt-4 pb-2 text-sm font-semibold">
          <ProfileAvatar name={data.user.name} src={data.user.avatar} />
          <span>{data.user.name}</span>
        </div>
      {/if}
      <Button
        class="aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground h-auto min-h-11 justify-start gap-2.5 py-1.5 text-left font-normal whitespace-normal aria-[current=page]:font-medium @min-[48rem]/section:min-h-9"
        variant="ghost"
        href={viewHref(profile.slug, link.view)}
        aria-current={data.view === link.view ? "page" : undefined}
      >
        <link.icon />{viewLabel(link.view, owner)}
      </Button>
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
          class="scroll-mt-[calc(var(--header-height)+.5rem)] @min-[48rem]/section:hidden"
          ontoggle={({ currentTarget }) => {
            if (currentTarget.open) currentTarget.scrollIntoView({ block: "nearest" });
          }}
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
            class="mt-4 max-h-[calc(100dvh-var(--header-height)-7rem)] overflow-y-auto overscroll-contain border-b pb-3"
          >
            {@render menu()}
          </div>
        </details>
      {/key}
      <div class="hidden @min-[48rem]/section:block">{@render menu()}</div>
    </nav>
    <div
      class="@container/panel max-w-[45rem] min-w-0 space-y-5 @max-[48rem]/section:[--settings-offset:9rem] @min-[48rem]/section:flex-1"
    >
      {@render children()}
    </div>
  </div>
</div>
