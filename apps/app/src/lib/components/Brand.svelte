<script lang="ts">
  import logo from "@cinkbot/ui/brand/logo.svg";
  import inverse from "@cinkbot/ui/brand/logo-inverse.svg";
  import symbol from "@cinkbot/ui/brand/symbol.svg";
  import lime from "@cinkbot/ui/brand/symbol-lime.svg";
  let {
    width = 112,
    compact = false,
    alt = "Cinkbot",
  }: { width?: number; compact?: boolean; alt?: string } = $props();
  const height = $derived(Math.round(width * (compact ? 118 / 128 : 103.25 / 495)));
</script>

<img src={compact ? symbol : logo} {alt} {width} {height} class="dark:hidden" />
<img src={compact ? lime : inverse} {alt} {width} {height} class="hidden dark:block" />
