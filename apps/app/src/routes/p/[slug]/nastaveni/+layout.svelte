<script lang="ts">
  import {
    Building2,
    SlidersHorizontal,
    Landmark,
    Palette,
    Users,
    UserRound,
    Plug,
    ChevronsUpDown,
  } from "@lucide/svelte";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import { viewHref, labels } from "#lib/navigation.ts";
  import { roles } from "#lib/roles.ts";
  import type { LayoutProps } from "./$types";
  let { data, children }: LayoutProps = $props();
  const profile = $derived(data.profile);
  const owner = $derived(profile.role === "owner");
  const links = [
    { view: "supplier", icon: Building2 },
    { view: "defaults", icon: SlidersHorizontal },
    { view: "appearance", icon: Palette },
    { view: "bank", icon: Landmark },
    { view: "team", icon: Users },
  ] as const;
</script>

{#snippet menu()}
  <div class="grid gap-0.5">
    <p class="px-3 py-1.5 text-[13px] font-medium text-muted-foreground">{profile.name}</p>
    {#each links as link}
      {#if owner || link.view === "team"}
        <Button
          class="aria-[current=page]:bg-secondary justify-start gap-2.5 text-left font-normal whitespace-normal aria-[current=page]:font-medium max-md:h-11"
          variant="ghost"
          href={viewHref(profile.slug, link.view)}
          aria-current={data.view === link.view ? "page" : undefined}
        >
          <link.icon />{labels[link.view]}
        </Button>
      {/if}
    {/each}
    <p class="mt-4 px-3 py-1.5 text-[13px] font-medium text-muted-foreground">Vy</p>
    <Button
      class="aria-[current=page]:bg-secondary justify-start gap-2.5 font-normal aria-[current=page]:font-medium max-md:h-11"
      variant="ghost"
      href={viewHref(profile.slug, "account")}
      aria-current={data.view === "account" ? "page" : undefined}
    >
      <UserRound />{labels.account}
    </Button>
    <Button
      class="aria-[current=page]:bg-secondary justify-start gap-2.5 font-normal aria-[current=page]:font-medium max-md:h-11"
      variant="ghost"
      href={viewHref(profile.slug, "integrations")}
      aria-current={data.view === "integrations" ? "page" : undefined}
    >
      <Plug />{labels.integrations}
    </Button>
  </div>
{/snippet}

<div class="mb-6 flex flex-wrap items-end justify-between gap-3 border-b pb-5">
  <div>
    <h1 class="text-2xl font-semibold tracking-tight">Nastavení</h1>
    <p class="mt-1 text-sm text-muted-foreground">
      <span class="sm:hidden">{profile.name} · {roles[profile.role]}</span>
      <span class="max-sm:hidden">
        {owner
          ? "Jako vlastník spravujete údaje profilu i přístupy ostatních."
          : "Přístup k profilu spravuje jeho vlastník."}
      </span>
    </p>
  </div>
</div>

<div class="@container/section w-full min-w-0 wrap-anywhere">
  <div
    class="flex flex-col gap-6 @min-[48rem]/section:flex-row @min-[48rem]/section:items-start @min-[48rem]/section:gap-12"
  >
    <nav
      aria-label="Nastavení"
      class="min-w-0 @min-[48rem]/section:sticky @min-[48rem]/section:top-[calc(var(--header-height,4rem)+1.5rem)] @min-[48rem]/section:max-h-[calc(100dvh-var(--header-height,4rem)-3rem)] @min-[48rem]/section:w-64 @min-[48rem]/section:shrink-0 @min-[48rem]/section:overflow-y-auto"
    >
      {#key data.view}
        <details class="@min-[48rem]/section:hidden">
          <summary
            class={buttonVariants({ variant: "outline", class: "h-11 w-full justify-between" })}
          >
            {labels[data.view]}
            <ChevronsUpDown />
          </summary>
          {@render menu()}
        </details>
      {/key}
      <div class="hidden @min-[48rem]/section:block">{@render menu()}</div>
    </nav>
    <div class="@container/panel max-w-[45rem] min-w-0 space-y-5 @min-[48rem]/section:flex-1">
      {@render children()}
    </div>
  </div>
</div>
