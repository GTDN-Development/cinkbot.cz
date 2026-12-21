<script lang="ts">
  import * as Avatar from "@cinkbot/ui/avatar";
  let {
    name,
    src,
    large = false,
    business = false,
  }: { name: string; src: string | null; large?: boolean; business?: boolean } = $props();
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
  <Avatar.Root
    class={[
      large ? "size-16 sm:size-20" : business && "size-6",
      business && "rounded-md after:rounded-md",
    ]}
    aria-hidden="true"
  >
    {#if src}<Avatar.Image {src} alt="" class={business ? "rounded-md" : undefined} />{/if}
    <Avatar.Fallback
      class={[
        "font-semibold",
        business ? "bg-primary text-primary-foreground rounded-md" : "bg-border text-foreground",
        large ? "text-2xl" : "text-xs",
      ]}
    >
      {initials}
    </Avatar.Fallback>
  </Avatar.Root>
{/key}
