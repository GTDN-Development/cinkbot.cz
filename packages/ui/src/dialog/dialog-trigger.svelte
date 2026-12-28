<script lang="ts">
  import { useMounted } from "../mounted.svelte.js";
  import { Dialog as DialogPrimitive } from "bits-ui";

  let {
    ref = $bindable(null),
    type = "button",
    disabled,
    ...restProps
  }: DialogPrimitive.TriggerProps = $props();
  const mounted = useMounted();
</script>

<DialogPrimitive.Trigger
  bind:ref
  data-slot="dialog-trigger"
  {type}
  disabled={!mounted() || disabled}
  {...restProps}
/>
