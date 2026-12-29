<script lang="ts">
  import { amount } from "./format.ts";
  import { wrapAmount } from "../invoices/format.ts";
  let { halere }: { halere: string } = $props();
  const value = $derived(wrapAmount(amount(halere)));
</script>

<span
  class={[
    "block leading-tight font-semibold tracking-tight text-balance tabular-nums",
    value.length > 15
      ? "text-[clamp(0.9375rem,10cqi,1.5rem)]"
      : "text-[clamp(1rem,12.5cqi,1.5rem)]",
  ]}
>
  {value}
</span>
