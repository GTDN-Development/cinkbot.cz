<script lang="ts">
  import logo from "@cinkbot/ui/brand/logo.svg";
  import inverse from "@cinkbot/ui/brand/logo-inverse.svg";
  import symbol from "@cinkbot/ui/brand/symbol.svg";
  import lime from "@cinkbot/ui/brand/symbol-lime.svg";
  let {
    width = 112,
    compact = false,
    profile = false,
    alt = "Cinkbot",
  }: { width?: number; compact?: boolean; profile?: boolean; alt?: string } = $props();
  const height = $derived(Math.round(width * (compact ? 118 / 128 : 103.25 / 495)));
</script>

{#if profile}
  <span
    role={alt ? "img" : "presentation"}
    aria-label={alt || undefined}
    class="block"
    class:wordmark={!compact}
    style:width={width + "px"}
    style:height={height + "px"}
    style:mask-image={'url("' + (compact ? symbol : logo) + '")'}
  ></span>
{:else}
  <img src={compact ? symbol : logo} {alt} {width} {height} class="dark:hidden" />
  <img src={compact ? lime : inverse} {alt} {width} {height} class="hidden dark:block" />
{/if}

<style>
  span {
    background-color: var(--brand-symbol, var(--primary));
    mask-size: contain;
    mask-position: center;
    mask-repeat: no-repeat;
  }

  /* The gap between the bell and the lettering spans 22.6–26.3% of logo.svg. */
  .wordmark {
    background-image: linear-gradient(
      to right,
      var(--brand-symbol, var(--primary)) 24%,
      var(--brand-wordmark, var(--foreground)) 24%
    );
  }

  @media (forced-colors: active) {
    span,
    .wordmark {
      forced-color-adjust: none;
      background: CanvasText;
    }
  }
</style>
