<script module lang="ts">
  import { Check, Monitor, Moon, Sun } from "@lucide/svelte";

  export const themeChoices = [
    { value: "system", label: "Podle systému", icon: Monitor },
    { value: "light", label: "Světlý režim", icon: Sun },
    { value: "dark", label: "Tmavý režim", icon: Moon },
  ] as const;
</script>

<script lang="ts">
  import { getTheme } from "../theme.svelte.ts";

  let { list = false }: { list?: boolean } = $props();
  const name = $props.id();
  const theme = getTheme();
</script>

<fieldset class="shrink-0 noscript:hidden">
  <legend class="sr-only">Barevný režim</legend>
  <div class={list ? "grid gap-1" : "flex w-fit gap-0.5 rounded-full border bg-background p-1"}>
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
        {#if list}
          <span
            class="peer-checked:bg-accent peer-checked:text-accent-foreground peer-focus-visible:outline-ring flex min-h-12 items-center gap-3 rounded-lg px-3 font-medium peer-hover:bg-muted peer-focus-visible:outline-2"
          >
            <choice.icon aria-hidden="true" class="size-[18px]" />
            {choice.label}
            {#if theme.value === choice.value}
              <Check aria-hidden="true" class="ml-auto size-4" />
            {/if}
          </span>
        {:else}
          <span
            class="peer-checked:bg-accent peer-checked:text-accent-foreground peer-focus-visible:outline-ring peer-checked:ring-primary/40 grid size-8 place-items-center rounded-full text-muted-foreground peer-checked:ring-1 peer-hover:text-foreground peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 max-lg:size-10"
          >
            <choice.icon aria-hidden="true" class="size-4" />
          </span>
        {/if}
      </label>
    {/each}
  </div>
</fieldset>
