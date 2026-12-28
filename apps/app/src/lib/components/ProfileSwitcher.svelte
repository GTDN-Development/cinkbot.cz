<script lang="ts">
  import { enhance, type SubmitFunction } from "$app/forms";
  import { page } from "$app/state";
  import { onMount } from "svelte";
  import { Check, ChevronsUpDown, LoaderCircle, Plus, Settings2 } from "@lucide/svelte";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Popover from "@cinkbot/ui/popover";
  import { Separator } from "@cinkbot/ui/separator";
  import ProfileAvatar from "./ProfileAvatar.svelte";
  import { businessAvatarUrl, viewHref } from "../navigation.ts";
  import { roles } from "../roles.ts";
  import type { WorkspaceData } from "../workspace.ts";

  let {
    data,
    submit,
    switchingTo,
  }: {
    data: WorkspaceData;
    submit: SubmitFunction;
    switchingTo: string;
  } = $props();
  const formId = $props.id();
  let ready = $state(false);
  let open = $state(false);
  const switchProfile: SubmitFunction = (input) => {
    // Close before the unsaved-changes dialog opens. Cancelling must return
    // to the editor without leaving the profile picker over the form.
    open = false;
    return submit(input);
  };
  onMount(() => {
    ready = true;
  });
  const active = $derived(data.businesses.find((profile) => profile.id === data.profile.id));
  const title = $derived(
    `${data.profile.name}${active?.ico ? ", IČO " + active.ico : ""} · Přepnout fakturační profil`
  );
  // The native summary and hydrated button must have the same size even
  // during the first style calculation. Never animate padding or font metrics.
  const trigger = buttonVariants({
    variant: "ghost",
    class:
      "max-w-52 gap-1 px-1.5 transition-colors sm:gap-2 max-lg:h-11 lg:@max-[76rem]/appbar:max-w-40",
  });
</script>

{#snippet currentProfile()}
  <ProfileAvatar business name={data.profile.name} src={businessAvatarUrl(data.profile.avatarId)} />
  <span
    class="max-w-36 truncate font-semibold lg:@max-[58rem]/appbar:sr-only @max-[37rem]/appbar:sr-only"
  >
    {data.profile.name}
  </span>
  {#if switchingTo}
    <LoaderCircle class="size-3.5 animate-spin motion-reduce:animate-none" />
  {:else}
    <ChevronsUpDown class="size-3.5 text-muted-foreground" />
  {/if}
{/snippet}

{#snippet profiles()}
  <div class="grid min-w-0 gap-1">
    <p class="px-2.5 py-1.5 text-xs font-medium text-muted-foreground">Fakturační profily</p>
    <div class="grid max-h-[50dvh] min-w-0 gap-1 overflow-y-auto overscroll-contain p-1">
      {#each data.businesses as profile (profile.id)}
        {@const current = profile.id === data.profile.id}
        <Button
          variant="ghost"
          type="submit"
          form={formId}
          name="organizationId"
          value={profile.id}
          aria-current={current ? "true" : undefined}
          disabled={current || !!switchingTo}
          aria-busy={switchingTo === profile.id}
          class="aria-current:bg-accent aria-current:text-accent-foreground h-auto min-w-0 justify-start gap-2 px-2 py-1.5 text-left whitespace-normal aria-busy:opacity-100 aria-current:opacity-100"
        >
          <ProfileAvatar
            business
            color={current ? undefined : profile.profileColor}
            name={profile.name}
            src={businessAvatarUrl(profile.avatarId)}
          />
          <span class="grid min-w-0 wrap-anywhere">
            {profile.name}
            <span class="text-xs font-normal text-muted-foreground">
              {roles[profile.role]}{profile.ico ? " · IČO " + profile.ico : ""}
            </span>
          </span>
          {#if current}
            <Check class="ml-auto" />
          {:else if switchingTo === profile.id}
            <LoaderCircle class="ml-auto animate-spin motion-reduce:animate-none" />
          {/if}
        </Button>
      {/each}
    </div>
    <Separator />
    {#if data.profile.role === "owner"}
      <Button
        variant="ghost"
        href={viewHref(data.profile.slug, "supplier")}
        class="justify-start max-lg:h-11"
        onclick={() => (open = false)}
      >
        <Settings2 /> Upravit fakturační profil
      </Button>
    {/if}
    <Button
      variant="ghost"
      href={"/novy-profil/" + encodeURIComponent(data.profile.slug)}
      class="justify-start max-lg:h-11"
    >
      <Plus /> Přidat profil
    </Button>
  </div>
{/snippet}

<!-- Keep a queued switch alive when saving a new slug for this same profile.
     The shell itself is keyed by user and profile ID. -->
{#key data.view === "supplier" ? data.view : page.url.href}
  <form
    hidden
    id={formId}
    method="POST"
    action="?/switchBusiness"
    use:enhance={switchProfile}
  ></form>
{/key}

{#if ready}
  <Popover.Root bind:open>
    <Popover.Trigger
      class={trigger}
      {title}
      aria-label={switchingTo ? "Přepínám profil…" : title}
      aria-busy={!!switchingTo}
      disabled={!!switchingTo}
    >
      {@render currentProfile()}
    </Popover.Trigger>
    <Popover.Content
      align="end"
      class="w-80 max-w-[calc(100vw-2rem)] p-1"
      aria-label="Fakturační profily"
    >
      {@render profiles()}
    </Popover.Content>
  </Popover.Root>
{:else}
  <details>
    <summary class={trigger} {title} aria-label={title}>{@render currentProfile()}</summary>
    <div
      class="bg-popover absolute top-14 right-4 z-10 w-80 max-w-[calc(100vw-2rem)] rounded-md border p-1 shadow-md sm:right-6 lg:right-8"
    >
      {@render profiles()}
    </div>
  </details>
{/if}
