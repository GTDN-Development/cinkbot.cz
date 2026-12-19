<script lang="ts">
  import { Questionnaire as QuestionnairePrimitive } from "@shadcn-svelte/primitives/questionnaire";
  import { cn } from "../utils.js";

  let {
    ref = $bindable(null),
    class: className,
    ...restProps
  }: QuestionnairePrimitive.InputProps = $props();
</script>

<div
  data-slot="questionnaire-input-wrapper"
  class="group/questionnaire-input relative w-full min-w-0"
>
  <QuestionnairePrimitive.Input
    bind:ref
    data-slot="questionnaire-input"
    class={cn(
      "dark:bg-input/30 border-input focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:aria-invalid:border-destructive/50 h-9 min-h-11 w-full min-w-0 rounded-md border bg-transparent px-2.5 py-1 text-base shadow-xs transition-[color,box-shadow,background-color] outline-none focus-visible:ring-3 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:ring-3 sm:min-h-0 md:text-sm",
      "selection:bg-primary selection:text-primary-foreground placeholder:text-muted-foreground",
      className
    )}
    {...restProps}
  />
</div>
