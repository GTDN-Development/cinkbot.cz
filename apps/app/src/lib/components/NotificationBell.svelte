<script lang="ts">
  import { afterNavigate } from "$app/navigation";
  import { onMount } from "svelte";
  import { Bell } from "@lucide/svelte";
  import { Button } from "@cinkbot/ui/button";
  import { getUnreadCount } from "../notifications.remote.ts";
  import { viewHref } from "../navigation.ts";
  import { getWorkspace } from "../workspace.ts";

  let { organizationId, slug, active }: { organizationId: string; slug: string; active: boolean } =
    $props();
  const workspace = getWorkspace();
  const request = $derived(getUnreadCount({ organizationId }));
  const count = $derived(request.error ? undefined : request.current);
  const title = $derived(count ? "Upozornění · Nepřečteno " + count : "Upozornění");

  function refresh() {
    if (!document.hidden && !request.loading) void request.refresh().catch(() => {});
  }

  afterNavigate(({ from }) => {
    if (from) refresh();
  });
  onMount(() => {
    function sync() {
      if (document.hidden || !navigator.onLine) return;
      if (active && workspace.refresh) workspace.refresh();
      else refresh();
    }
    const timer = setInterval(sync, 60_000);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("online", sync);
    window.addEventListener("focus", sync);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("online", sync);
      window.removeEventListener("focus", sync);
    };
  });
</script>

<Button
  href={viewHref(slug, "notifications")}
  variant={active ? "secondary" : "ghost"}
  size="icon"
  aria-current={active ? "page" : undefined}
  aria-label={title}
  {title}
  class="relative text-muted-foreground max-lg:size-11"
>
  <Bell class="max-lg:size-5" />
  {#if count}
    <span
      class="bg-primary text-primary-foreground absolute top-0 right-0 min-w-4 rounded-full px-1 text-[10px] leading-4 font-semibold tabular-nums"
      aria-hidden="true"
    >
      {count > 99 ? "99+" : count}
    </span>
  {/if}
</Button>
