<script lang="ts">
  import { useMounted } from "../mounted.svelte.js";
  import { AlertDialog as AlertDialogPrimitive } from "bits-ui";

  let {
    ref = $bindable(null),
    disabled,
    ...restProps
  }: AlertDialogPrimitive.TriggerProps = $props();
  const mounted = useMounted();
</script>

<AlertDialogPrimitive.Trigger
  bind:ref
  data-slot="alert-dialog-trigger"
  disabled={!mounted() || disabled}
  {...restProps}
/>
