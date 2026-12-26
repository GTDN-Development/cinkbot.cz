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
</script>

<img src={compact ? symbol : logo} {alt} {width} class="dark:hidden" />
<img src={compact ? lime : inverse} {alt} {width} class="hidden dark:block" />
