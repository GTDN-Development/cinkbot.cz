<script lang="ts">
  import type { Snippet } from "svelte";
  import { Check } from "@lucide/svelte";
  import { fruitPalette } from "@cinkbot/core/profile-colors";
  import { fixedPalette, type ColorOption } from "../colors.ts";

  let {
    name,
    label,
    value,
    options,
    onchange,
    disabled = false,
    compact = false,
    extra,
  }: {
    name: string;
    label: string;
    value: string | undefined;
    options: ColorOption[];
    onchange: (value: string) => void;
    disabled?: boolean;
    compact?: boolean;
    extra?: Snippet;
  } = $props();

  // A native radio can be selected before hydration. Group binding adopts
  // that selection and forwards it to the same editor as later changes.
  const selection = {
    get current() {
      return value;
    },
    set current(next: string | undefined) {
      if (next !== undefined && next !== value) onchange(next);
    },
  };
</script>

<div class="@container/swatches min-w-0">
  <div
    role="radiogroup"
    aria-label={label}
    class={[
      "-mx-1.5 grid grid-cols-7",
      !compact &&
        "max-w-80 @min-[37rem]/swatches:max-w-[39rem] @min-[37rem]/swatches:auto-cols-fr @min-[37rem]/swatches:grid-flow-col @min-[37rem]/swatches:grid-cols-none noscript:max-w-full noscript:grid-flow-row noscript:grid-cols-[repeat(auto-fit,minmax(5rem,1fr))] noscript:gap-y-2",
    ]}
  >
    {#each options as option (option.value)}
      {@const text = "key" in option ? fruitPalette[option.key].name : option.label}
      <label
        class={[
          "relative flex min-w-0 cursor-pointer flex-col items-center justify-center",
          compact ? "h-10 max-md:h-11" : "h-11 noscript:h-auto noscript:gap-1.5 noscript:pt-1.5",
        ]}
        title={text}
      >
        <input
          class="peer absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-wait"
          type="radio"
          {name}
          aria-label={option.label ?? text}
          value={option.value}
          bind:group={selection.current}
          {disabled}
        />
        <span
          data-color-sample
          data-palette={"key" in option ? option.key : "custom"}
          class={[
            "border-border bg-primary text-primary-foreground pointer-events-none grid place-items-center rounded-full border peer-checked:outline-2 peer-checked:outline-offset-2 peer-checked:outline-foreground peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-foreground peer-focus-visible:outline-dashed peer-not-checked:[&>svg]:hidden",
            compact
              ? "size-7"
              : "size-7 peer-hover:ring-2 peer-hover:ring-foreground/15 @min-[37rem]/swatches:size-8",
          ]}
          style={"key" in option ? undefined : fixedPalette(option.hex, option.nightHex)}
        >
          <Check aria-hidden="true" class="size-4" strokeWidth={3} />
        </span>
        <span class="sr-only text-center text-xs text-muted-foreground noscript:not-sr-only">
          {text}
        </span>
      </label>
    {/each}
    {@render extra?.()}
  </div>
</div>
