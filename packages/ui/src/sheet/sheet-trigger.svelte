<script lang="ts">
  import { useMounted } from "../mounted.svelte.js";
  import { Dialog as SheetPrimitive } from "bits-ui";

  let { ref = $bindable(null), disabled, ...restProps }: SheetPrimitive.TriggerProps = $props();
  const mounted = useMounted();
</script>

<SheetPrimitive.Trigger
  bind:ref
  data-slot="sheet-trigger"
  disabled={!mounted() || disabled}
  {...restProps}
/>
