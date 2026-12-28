<script lang="ts">
  import { DropdownMenu as DropdownMenuPrimitive } from "bits-ui";
  import { onMount } from "svelte";

  let {
    ref = $bindable(null),
    disabled,
    ...restProps
  }: DropdownMenuPrimitive.TriggerProps = $props();
  // The server-rendered trigger has no native action before hydration.
  let mounted = $state(false);
  onMount(() => {
    mounted = true;
  });
</script>

<DropdownMenuPrimitive.Trigger
  bind:ref
  data-slot="dropdown-menu-trigger"
  disabled={!mounted || disabled}
  {...restProps}
/>
