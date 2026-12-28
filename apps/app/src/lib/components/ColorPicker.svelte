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
      "-mx-1.5 grid",
      compact
        ? "grid-cols-7"
        : "max-w-[34rem] grid-cols-4 gap-y-2 @min-[21rem]/swatches:grid-cols-5 @min-[29rem]/swatches:grid-cols-7",
    ]}
  >
    {#each options as option (option.value)}
      {@const text = "key" in option ? fruitPalette[option.key].name : option.label}
      <label
        class={[
          "relative flex min-w-0 cursor-pointer flex-col items-center",
          compact ? "h-10 justify-center max-md:h-11" : "gap-1.5 pt-1.5 pb-0.5",
        ]}
        title={compact ? text : undefined}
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
            compact ? "size-7" : "size-8 max-[23rem]:size-7",
          ]}
          style={"key" in option ? undefined : fixedPalette(option.hex, option.nightHex)}
        >
          <Check aria-hidden="true" class="size-4" strokeWidth={3} />
        </span>
        <span
          class={compact
            ? "sr-only"
            : "pointer-events-none text-center text-xs leading-tight text-muted-foreground peer-checked:font-semibold peer-checked:text-foreground peer-hover:underline @max-[29rem]/swatches:text-[11px]"}
        >
          {text}
        </span>
      </label>
    {/each}
    {@render extra?.()}
  </div>
</div>
