<script lang="ts">
  import { Toolbar } from "bits-ui";
  import { buttonVariants, type ButtonSize, type ButtonVariant } from "../button/variants.js";
  import { cn } from "../utils.js";

  let {
    ref = $bindable(null),
    class: className,
    variant = "default",
    size = "sm",
    ...restProps
  }: Toolbar.ButtonProps & { variant?: ButtonVariant; size?: ButtonSize } = $props();
</script>

<Toolbar.Button
  bind:ref
  data-slot="action-bar-button"
  class={cn(buttonVariants({ variant, size }), className)}
  {...restProps}
/>
