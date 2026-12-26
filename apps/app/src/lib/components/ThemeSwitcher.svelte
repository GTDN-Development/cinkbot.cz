<script module lang="ts">
  import { Monitor, Moon, Sun } from "@lucide/svelte";

  export const themeChoices = [
    { value: "system", label: "Podle systému", icon: Monitor },
    { value: "light", label: "Světlý režim", icon: Sun },
    { value: "dark", label: "Tmavý režim", icon: Moon },
  ] as const;
</script>

<script lang="ts">
  import { getTheme } from "../theme.svelte.ts";

  const name = $props.id();
  const theme = getTheme();
</script>

<fieldset class="shrink-0 noscript:hidden">
  <legend class="sr-only">Barevný režim</legend>
  <div class="flex w-fit gap-0.5 rounded-full border bg-background p-1">
    {#each themeChoices as choice (choice.value)}
      <label class="relative" title={choice.label}>
        <input
          type="radio"
          {name}
          value={choice.value}
          aria-label={choice.label}
          checked={theme.value === choice.value}
          onchange={() => theme.select(choice.value)}
          class="peer absolute inset-0 size-full cursor-pointer opacity-0"
        />
        <span
          class="peer-checked:bg-secondary peer-focus-visible:outline-ring grid size-8 place-items-center rounded-full text-muted-foreground peer-checked:text-foreground peer-checked:ring-1 peer-checked:ring-foreground/30 peer-hover:text-foreground peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 max-lg:size-10"
        >
          <choice.icon aria-hidden="true" class="size-4" />
        </span>
      </label>
    {/each}
  </div>
</fieldset>
