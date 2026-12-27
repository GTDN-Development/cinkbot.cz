<script lang="ts">
  import { KeyRound, LogOut, Plug, UserRound } from "@lucide/svelte";
  import { Button } from "@cinkbot/ui/button";
  import { labels, viewHref } from "../navigation.ts";
  import type { WorkspaceData } from "../workspace.ts";
  import MobileSubmenu from "./MobileSubmenu.svelte";
  import ProfileAvatar from "./ProfileAvatar.svelte";

  let {
    user,
    profile,
    signingOut,
    closeMenu,
    signOut,
  }: {
    user: WorkspaceData["user"];
    profile: WorkspaceData["profile"];
    signingOut: boolean;
    closeMenu: () => void;
    signOut: () => void;
  } = $props();

  const account = $derived(viewHref(profile.slug, "account"));
  const row =
    "h-auto min-h-12 w-full min-w-0 justify-start gap-3 px-3 py-2 text-left [@media(max-height:26rem)]:min-h-11 [@media(max-height:26rem)]:py-1 [&>svg]:size-[18px] [&>svg]:text-muted-foreground";
</script>

<MobileSubmenu
  title={labels.account}
  description="Správa osobního účtu a přístupu k aplikacím."
  triggerClass="h-auto min-h-14 gap-1.5 py-2 pl-1"
>
  {#snippet trigger()}
    <ProfileAvatar name={user.name} src={user.avatar} />
    <span class="grid min-w-0 flex-1">
      <span>{labels.account}</span>
      <span class="truncate text-[13px] font-normal text-muted-foreground">{user.email}</span>
    </span>
  {/snippet}
  <div
    class="mb-2 flex items-center gap-3 border-b px-3 pt-3 pb-4 [@media(max-height:26rem)]:mb-1 [@media(max-height:26rem)]:py-1"
  >
    <ProfileAvatar name={user.name} src={user.avatar} />
    <div class="min-w-0 wrap-anywhere">
      <p class="font-semibold">{user.name}</p>
      <p class="text-[13px] text-muted-foreground">{user.email}</p>
    </div>
  </div>
  <Button variant="ghost" class={row} href={account} onclick={closeMenu}>
    <UserRound aria-hidden="true" />Upravit profil
  </Button>
  <Button variant="ghost" class={row} href={account + "#heslo"} onclick={closeMenu}>
    <KeyRound aria-hidden="true" />Změnit heslo
  </Button>
  <Button
    variant="ghost"
    class={row}
    href={viewHref(profile.slug, "integrations")}
    onclick={closeMenu}
  >
    <Plug aria-hidden="true" />
    <span class="grid min-w-0">
      <span>{labels.integrations}</span>
      <span class="truncate text-[13px] font-normal text-muted-foreground">{profile.name}</span>
    </span>
  </Button>
  <div class="mt-2 border-t pt-2 [@media(max-height:26rem)]:mt-1 [@media(max-height:26rem)]:pt-1">
    <Button
      variant="ghost"
      class={row}
      disabled={signingOut}
      onclick={() => {
        closeMenu();
        signOut();
      }}
    >
      <LogOut aria-hidden="true" />{signingOut ? "Odhlašuji…" : "Odhlásit se"}
    </Button>
  </div>
</MobileSubmenu>
