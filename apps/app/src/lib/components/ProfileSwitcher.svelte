<script lang="ts">
  import { enhance, type SubmitFunction } from "$app/forms";
  import { onMount } from "svelte";
  import { Check, ChevronsUpDown, Plus } from "@lucide/svelte";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Popover from "@cinkbot/ui/popover";
  import { Separator } from "@cinkbot/ui/separator";
  import { roles } from "../roles.ts";
  import type { PageProps } from "../../routes/$types";

  let { data, submit }: Pick<PageProps, "data"> & { submit: SubmitFunction } = $props();
  let ready = $state(false);
  onMount(() => {
    ready = true;
  });
  const trigger = buttonVariants({
    variant: "ghost",
    class:
      "-ml-2.5 h-auto max-w-full gap-2 py-1 text-left text-2xl font-semibold tracking-tight whitespace-normal",
  });
</script>

{#snippet title()}
  <span class="min-w-0">{data.profile?.name}</span>
  <ChevronsUpDown class="size-5 text-muted-foreground" />
{/snippet}

{#snippet profiles()}
  <form method="POST" action="?/switchBusiness" use:enhance={submit} class="grid min-w-0 gap-1">
    <p class="px-2.5 py-1.5 text-xs font-medium text-muted-foreground">Fakturační profily</p>
    <div class="grid max-h-[50dvh] gap-1 overflow-y-auto p-1">
      {#each data.businesses as profile (profile.id)}
        {@const current = profile.id === data.profile?.id}
        <Button
          variant="ghost"
          type="submit"
          name="organizationId"
          value={profile.id}
          aria-current={current ? "true" : undefined}
          disabled={current}
          class="h-auto min-w-0 justify-start gap-2 px-2 py-1.5 text-left whitespace-normal disabled:opacity-100 aria-current:bg-muted"
        >
          <span class="grid min-w-0">
            {profile.name}
            <span class="text-xs font-normal text-muted-foreground">{roles[profile.role]}</span>
          </span>
          {#if current}<Check class="ml-auto" />{/if}
        </Button>
      {/each}
    </div>
    <Separator />
    <Button
      variant="ghost"
      href={"?new=1&business=" + encodeURIComponent(data.profile?.id ?? "")}
      class="justify-start"
    >
      <Plus /> Přidat profil
    </Button>
  </form>
{/snippet}

<div class="min-w-0 flex-1">
  <p class="text-sm text-muted-foreground">Fakturační profil</p>
  {#if ready}
    <Popover.Root>
      <h1>
        <Popover.Trigger class={trigger} title="Přepnout fakturační profil">
          {@render title()}
        </Popover.Trigger>
      </h1>
      <Popover.Content
        align="start"
        class="w-80 max-w-[calc(100vw-2rem)] p-1"
        aria-label="Fakturační profily"
      >
        {@render profiles()}
      </Popover.Content>
    </Popover.Root>
  {:else}
    <details class="relative">
      <summary class={trigger}>{@render title()}</summary>
      <div
        class="bg-popover absolute z-10 mt-1 w-80 max-w-[calc(100vw-2rem)] rounded-md border p-1 shadow-md"
      >
        {@render profiles()}
      </div>
    </details>
  {/if}
</div>
