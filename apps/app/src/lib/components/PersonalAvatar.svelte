<script lang="ts">
  import * as Avatar from "@cinkbot/ui/avatar";
  let {
    name,
    src,
    large = false,
  }: { name: string; src: string | null; large?: boolean } = $props();
  const initials = $derived(
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => Array.from(part)[0])
      .join("")
      .toUpperCase()
  );
</script>

{#key src}
  <Avatar.Root class={large ? "size-20" : undefined} aria-hidden="true">
    {#if src}<Avatar.Image {src} alt="" />{/if}
    <Avatar.Fallback
      class={["bg-border font-semibold text-foreground", large ? "text-2xl" : "text-xs"]}
    >
      {initials}
    </Avatar.Fallback>
  </Avatar.Root>
{/key}
