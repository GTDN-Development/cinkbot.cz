<script lang="ts">
  import { useMounted } from "../mounted.svelte.js";
  import { DropdownMenu as DropdownMenuPrimitive } from "bits-ui";

  let {
    ref = $bindable(null),
    disabled,
    ...restProps
  }: DropdownMenuPrimitive.TriggerProps = $props();
  const mounted = useMounted();
</script>

<DropdownMenuPrimitive.Trigger
  bind:ref
  data-slot="dropdown-menu-trigger"
  disabled={!mounted() || disabled}
  {...restProps}
/>
