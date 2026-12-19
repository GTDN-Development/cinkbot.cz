<script lang="ts">
  import { untrack } from "svelte";
  import { beforeNavigate, goto } from "$app/navigation";
  import type { SubmitFunction } from "$app/forms";
  import {
    Building2,
    Landmark,
    Users,
    UserRound,
    Plug,
    ChevronsUpDown,
    CloudCheck,
    CloudUpload,
    CircleAlert,
  } from "@lucide/svelte";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Alert from "@cinkbot/ui/alert";
  import * as AlertDialog from "@cinkbot/ui/alert-dialog";
  import * as Item from "@cinkbot/ui/item";
  import { Badge } from "@cinkbot/ui/badge";
  import type { PageProps } from "../../routes/$types";
  import { viewHref, labels } from "../navigation.ts";
  import { directoryAccess, roles } from "../roles.ts";
  import { saveErrors } from "../supplier-form.ts";
  import { SupplierEditor } from "./editor.svelte.ts";
  import SupplierForm from "./SupplierForm.svelte";
  import Connections from "./Connections.svelte";
  import Team from "../components/Team.svelte";

  let { data, form, submit }: Pick<PageProps, "data" | "form"> & { submit: SubmitFunction } =
    $props();
  const profile = $derived(data.profile!);
  const owner = $derived(profile.role === "owner");
  const links = [
    { view: "supplier", icon: Building2 },
    { view: "bank", icon: Landmark },
    { view: "team", icon: Users },
  ] as const;
  const editor = untrack(() =>
    data.settings ? new SupplierEditor(data.settings, form?.draft) : null
  );
  let confirmLeave = $state<((discard: boolean) => void) | null>(null);

  // The same guard protects link navigation and form-based profile switches or sign-out.
  export async function flush() {
    if (!editor || (await editor.flush())) return true;
    if (confirmLeave) return false;
    return new Promise<boolean>((resolve) => {
      confirmLeave = (discard) => {
        confirmLeave = null;
        if (discard) editor.discard();
        resolve(discard);
      };
    });
  }

  beforeNavigate((navigation) => {
    if (!editor || (!editor.dirty && !editor.saving)) return;
    navigation.cancel();
    const url = navigation.to?.url;
    if (navigation.willUnload || !url) return;
    void flush().then((proceed) => {
      if (proceed) void goto(url);
    });
  });
</script>

{#snippet menu()}
  <div class="grid gap-0.5">
    <p class="px-3 py-1.5 text-[13px] font-medium text-muted-foreground">{profile.name}</p>
    {#each links as link}
      {#if owner || link.view === "team"}
        <Button
          class="aria-[current=page]:bg-secondary justify-start gap-2.5 text-left font-normal whitespace-normal aria-[current=page]:font-medium max-md:h-11"
          variant="ghost"
          href={viewHref(profile.id, link.view)}
          aria-current={data.view === link.view ? "page" : undefined}
        >
          <link.icon />{labels[link.view]}
        </Button>
      {/if}
    {/each}
    <p class="mt-4 px-3 py-1.5 text-[13px] font-medium text-muted-foreground">Vy</p>
    <Button
      class="aria-[current=page]:bg-secondary justify-start gap-2.5 font-normal aria-[current=page]:font-medium max-md:h-11"
      variant="ghost"
      href={viewHref(profile.id, "account")}
      aria-current={data.view === "account" ? "page" : undefined}
    >
      <UserRound />{labels.account}
    </Button>
    <Button
      class="aria-[current=page]:bg-secondary justify-start gap-2.5 font-normal aria-[current=page]:font-medium max-md:h-11"
      variant="ghost"
      href={viewHref(profile.id, "integrations")}
      aria-current={data.view === "integrations" ? "page" : undefined}
    >
      <Plug />{labels.integrations}
    </Button>
  </div>
{/snippet}

<div class="mb-6 flex flex-wrap items-end justify-between gap-3 border-b pb-5">
  <div>
    <h1 class="text-2xl font-semibold tracking-tight">Nastavení</h1>
    <p class="mt-1 text-sm text-muted-foreground">
      <span class="sm:hidden">{profile.name} · {roles[profile.role]}</span>
      <span class="max-sm:hidden">
        {owner
          ? "Jako vlastník spravujete údaje profilu i přístupy ostatních."
          : "Přístup k profilu spravuje jeho vlastník."}
      </span>
    </p>
  </div>
  {#if editor}
    <span
      role="status"
      class="flex items-center gap-1.5 text-[13px] text-muted-foreground [@media(scripting:none)]:hidden"
    >
      {#if editor.problem || !editor.validation.value}
        <CircleAlert class="text-destructive size-4" /> Změny nejsou uložené
      {:else if editor.saving || editor.dirty}
        <CloudUpload class="size-4" /> Ukládám změny…
      {:else}
        <CloudCheck class="size-4" />
        {editor.savedAt ? "Uloženo v " + editor.savedAt : "Změny ukládáme automaticky"}
      {/if}
    </span>
  {/if}
</div>

<div class="@container/section w-full min-w-0 wrap-anywhere">
  <div
    class="flex flex-col gap-6 @min-[48rem]/section:flex-row @min-[48rem]/section:items-start @min-[48rem]/section:gap-12"
  >
    <nav
      aria-label="Nastavení"
      class="min-w-0 @min-[48rem]/section:sticky @min-[48rem]/section:top-[calc(var(--header-height,4rem)+1.5rem)] @min-[48rem]/section:max-h-[calc(100dvh-var(--header-height,4rem)-3rem)] @min-[48rem]/section:w-64 @min-[48rem]/section:shrink-0 @min-[48rem]/section:overflow-y-auto"
    >
      <details class="@min-[48rem]/section:hidden">
        <summary
          class={buttonVariants({ variant: "outline", class: "h-11 w-full justify-between" })}
        >
          {labels[data.view]}
          <ChevronsUpDown />
        </summary>
        {@render menu()}
      </details>
      <div class="hidden @min-[48rem]/section:block">{@render menu()}</div>
    </nav>
    <div class="@container/panel max-w-[45rem] min-w-0 space-y-5 @min-[48rem]/section:flex-1">
      {#if form?.error && !form.field}
        <Alert.Root variant="destructive">
          <CircleAlert /><Alert.Description>{form.error}</Alert.Description>
        </Alert.Root>
      {:else if form?.success}
        <Alert.Root role="status">
          <CloudCheck /><Alert.Description>{form.success}</Alert.Description>
        </Alert.Root>
      {/if}
      {#if editor && (data.view === "supplier" || data.view === "bank")}
        {#if editor.problem}
          <Alert.Root
            variant="destructive"
            tabindex={-1}
            data-save-error
            class="sticky top-[calc(var(--header-height,4rem)+.5rem)] z-10 shadow-sm"
          >
            <CircleAlert /><Alert.Title>Neuložené změny</Alert.Title>
            <Alert.Description>
              {saveErrors[editor.problem]}
              <div class="mt-2 flex gap-2">
                {#if editor.problem === "network"}
                  <Button size="sm" onclick={() => editor.retry()}>Zkusit znovu</Button>
                {/if}
                <Button
                  size="sm"
                  variant="outline"
                  onclick={() => {
                    editor.discard();
                    location.reload();
                  }}
                >
                  Načíst znovu
                </Button>
              </div>
            </Alert.Description>
          </Alert.Root>
        {/if}
        {#if data.saved}<p role="status" class="hidden [@media(scripting:none)]:block">
            Změny byly uloženy.
          </p>{/if}
        <SupplierForm {editor} view={data.view} year={data.year} />
      {:else if data.view === "team" && owner}
        <Team {data} {form} {submit} />
      {:else if data.view === "integrations"}
        <Connections {profile} />
      {:else}
        <section class="grid gap-5">
          <div>
            <h2 class="text-lg font-semibold tracking-tight">
              {data.view === "account" ? "Osobní účet" : "Váš přístup"}
            </h2>
            <p class="text-sm text-muted-foreground">
              {data.view === "account"
                ? "Jedno přihlášení pro všechny vaše fakturační profily."
                : "O změnu role požádejte vlastníka profilu " + profile.name + "."}
            </p>
          </div>
          <Item.Root variant="outline">
            <Item.Content class="min-w-0">
              <Item.Title>{data.user?.name}</Item.Title><Item.Description class="line-clamp-none">
                {data.user?.email}
              </Item.Description>
            </Item.Content>
            <Badge variant="secondary">{roles[profile.role]}</Badge>
          </Item.Root>
          {#if data.view === "team"}
            <p>{directoryAccess[profile.role]}</p>
            <div class="flex flex-wrap gap-2">
              <Button href={viewHref(profile.id, "customers")} class="max-md:h-11">
                {labels.customers}
              </Button>
              <Button href={viewHref(profile.id, "catalog")} variant="outline" class="max-md:h-11">
                {labels.catalog}
              </Button>
            </div>
          {/if}
        </section>
      {/if}
    </div>
  </div>
</div>

<AlertDialog.Root
  open={!!confirmLeave}
  onOpenChange={(open) => {
    if (!open) confirmLeave?.(false);
  }}
>
  <AlertDialog.Content class="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto">
    <AlertDialog.Header>
      <AlertDialog.Title>Odejít bez uložení?</AlertDialog.Title>
      <AlertDialog.Description>
        Některé změny se nepodařilo uložit. Při odchodu o ně přijdete.
      </AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel class="max-md:h-11">Zůstat</AlertDialog.Cancel>
      <Button variant="destructive" class="max-md:h-11" onclick={() => confirmLeave?.(true)}>
        Zahodit změny
      </Button>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
