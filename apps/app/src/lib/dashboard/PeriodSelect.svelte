<script lang="ts">
  import { onMount } from "svelte";
  import { CalendarDays, LoaderCircle } from "@lucide/svelte";
  import { reportPeriod, type ReportPeriod } from "@cinkbot/core/report-period";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import { rangeLabel, reportLabels } from "./report.ts";
  let {
    period,
    today,
    onchange,
    overview = false,
    busy = false,
    label = "Období fakturace a úhrad",
  }: {
    period: ReportPeriod;
    today: string;
    onchange: (next: ReportPeriod) => void;
    overview?: boolean;
    busy?: boolean;
    label?: string;
  } = $props();
  let ready = $state(false);
  onMount(() => {
    ready = true;
  });
</script>

<div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
  <div class="relative min-w-0 noscript:hidden">
    <NativeSelect.Root
      aria-label={label}
      size="sm"
      disabled={!ready}
      aria-busy={busy}
      class="max-w-full [&_select]:[field-sizing:content] [&_select]:pl-8 [&_select]:font-medium max-md:[&_select]:h-11!"
      bind:value={() => period, (next) => onchange(reportPeriod.parse(next))}
    >
      {#each reportPeriod.options as value}
        {#if overview || value !== "fiveYears"}
          <NativeSelect.Option {value}>{reportLabels[value]}</NativeSelect.Option>
        {/if}
      {/each}
    </NativeSelect.Root>
    <span
      class="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
    >
      {#if busy}<LoaderCircle
          class="size-4 animate-spin motion-reduce:animate-none"
        />{:else}<CalendarDays class="size-4" />{/if}
    </span>
  </div>
  <span class="text-xs text-muted-foreground tabular-nums sm:text-[13px]" aria-live="polite">
    {rangeLabel(period, today)}
  </span>
</div>
