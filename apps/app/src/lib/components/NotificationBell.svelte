<script lang="ts">
  import { afterNavigate } from "$app/navigation";
  import { onMount } from "svelte";
  import { Bell } from "@lucide/svelte";
  import { Button } from "@cinkbot/ui/button";
  import { getUnreadCount } from "../notifications.remote.ts";
  import { viewHref } from "../navigation.ts";
  import { onResume } from "../refresh.svelte.ts";
  import { getWorkspace } from "../workspace.ts";

  let { organizationId, slug, active }: { organizationId: string; slug: string; active: boolean } =
    $props();
  const workspace = getWorkspace();
  // The link is part of the server header. Only the badge needs a client request.
  let mounted = $state(false);
  const request = $derived(mounted ? getUnreadCount({ organizationId }) : undefined);
  const count = $derived(request?.error ? undefined : request?.current);
  const title = $derived(count ? "Upozornění · Nepřečteno " + count : "Upozornění");

  function sync(includeList = true) {
    if (document.hidden || !navigator.onLine) return;
    if (includeList && active && workspace.refresh) workspace.refresh();
    else if (request && !request.loading) void request.refresh().catch(() => {});
  }

  // Pagination, sorting and filters stay on the same page. Entering the
  // notification page itself already loaded the list, so only check the badge.
  afterNavigate(({ from, to }) => {
    if (from && to && from.url.pathname !== to.url.pathname) sync(false);
  });
  onResume(sync);
  onMount(() => {
    mounted = true;
    const timer = setInterval(sync, 60_000);
    return () => clearInterval(timer);
  });
</script>

<Button
  href={viewHref(slug, "notifications")}
  variant={active ? "secondary" : "ghost"}
  size="icon"
  aria-current={active ? "page" : undefined}
  aria-label={title}
  {title}
  class="aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground relative text-muted-foreground max-lg:size-11 @max-[16rem]/appbar:max-w-[46px] noscript:hidden"
>
  <Bell class="size-[18px] max-lg:size-5" />
  {#if count}
    <span
      class="bg-primary text-primary-foreground absolute top-0 -right-0.5 min-w-4 rounded-full px-1 text-[10px] leading-4 font-semibold tabular-nums ring-2 ring-background"
      aria-hidden="true"
    >
      {count > 99 ? "99+" : count}
    </span>
  {/if}
</Button>
