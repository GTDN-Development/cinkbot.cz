<script lang="ts">
  import { useMounted } from "../mounted.svelte.js";
  import { Popover as PopoverPrimitive } from "bits-ui";
  import { cn } from "../utils.js";

  let {
    ref = $bindable(null),
    class: className,
    disabled,
    ...restProps
  }: PopoverPrimitive.TriggerProps = $props();
  const mounted = useMounted();
</script>

<PopoverPrimitive.Trigger
  bind:ref
  data-slot="popover-trigger"
  class={cn(className)}
  disabled={!mounted() || disabled}
  {...restProps}
/>
