<script lang="ts">
  import { ArrowLeft, CalendarClock } from "@lucide/svelte";
  import { Button } from "@cinkbot/ui/button";
  import * as Empty from "@cinkbot/ui/empty";
  import { labels, viewHref } from "#lib/navigation.ts";
  import type { PageProps } from "./$types";
  let { data }: PageProps = $props();
  const profile = $derived(data.profile);
</script>

<header class="mb-6">
  <h1 class="text-2xl font-semibold tracking-tight">{labels.recurring}</h1>
  <p class="mt-1 text-muted-foreground">{profile.name}</p>
</header>

<Empty.Root class="min-h-72 border px-5 py-12 sm:min-h-80">
  <Empty.Header>
    <Empty.Media variant="icon"><CalendarClock /></Empty.Media>
    <Empty.Title>Pravidelnou fakturaci připravujeme</Empty.Title>
    <Empty.Description>
      Pro opakované zakázky si tu nastavíte, komu a jak často vystavit fakturu.
    </Empty.Description>
  </Empty.Header>
  <Empty.Content>
    {#if profile.role === "owner"}
      <Button
        variant="outline"
        class="max-md:h-11"
        href={viewHref(profile.slug, "supplier") + "#numbering"}
      >
        Nastavit číslování
      </Button>
    {:else}
      <Button variant="outline" class="max-md:h-11" href={viewHref(profile.slug, "overview")}>
        <ArrowLeft />Na přehled
      </Button>
    {/if}
  </Empty.Content>
</Empty.Root>
