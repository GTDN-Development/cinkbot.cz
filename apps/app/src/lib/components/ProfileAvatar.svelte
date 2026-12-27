<script lang="ts">
  import * as Avatar from "@cinkbot/ui/avatar";
  import type { ProfileColor } from "@cinkbot/core/profile-colors";
  let {
    name,
    src,
    large = false,
    business = false,
    color,
  }: {
    name: string;
    src: string | null;
    large?: boolean;
    business?: boolean;
    color?: ProfileColor;
  } = $props();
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
    data-profile-swatch={color}
    class={[
      large ? "size-16 sm:size-20" : business && "size-6",
      business && "rounded-md after:rounded-md",
      business &&
        src &&
        "outline-2 outline-offset-1 outline-[color:var(--profile-outline,transparent)]",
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
