<script lang="ts">
  import { enhance, type SubmitFunction } from "$app/forms";
  import { Check, ChevronDown, LoaderCircle, Mail, Plus } from "@lucide/svelte";
  import { tick } from "svelte";
  import * as Alert from "@cinkbot/ui/alert";
  import * as Avatar from "@cinkbot/ui/avatar";
  import { Badge } from "@cinkbot/ui/badge";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Table from "@cinkbot/ui/table";
  import { roles } from "../roles.ts";
  import * as Field from "@cinkbot/ui/field";
  import { Input } from "@cinkbot/ui/input";
  import CopyLink from "./CopyLink.svelte";
  import * as Item from "@cinkbot/ui/item";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import ConfirmAction from "./ConfirmAction.svelte";
  import type { PageProps } from "../../routes/p/[slug]/nastaveni/tym/$types";

  let {
    data,
    form,
    submit: submitProfile,
  }: Pick<PageProps, "data" | "form"> & { submit: SubmitFunction } = $props();
  let pending = $state("");
  let problem = $state("");
  const submit: SubmitFunction = async (context) => {
    const finish = await submitProfile(context);
    if (!finish) return;
    const { action, formData, formElement } = context;
    const target = formData.get("memberId") ?? formData.get("invitationId");
    pending = action.searchParams.has("/changeRole")
      ? "role-" + target
      : String(target ?? "invite");
    problem = "";
    return async (response) => {
      try {
        await finish({
          ...response,
          update: async (options) => {
            if (response.result.type === "error" && !response.result.location) {
              problem =
                "Změnu přístupu se nepodařilo ověřit. Zkontrolujte připojení a po opětovném načtení stránky zkontrolujte seznam členů.";
              return;
            }
            await response.update(options);
          },
        });
      } finally {
        pending = "";
      }
      await tick();
      formElement.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    };
  };
  const inviteError = $derived(
    form?.action === "inviteMember" && form.field === "email" ? form.error : null
  );
  const organizationId = $derived(data.profile?.id);
  const permissions = [
    { label: "Spravovat přístupy", allowed: ["owner"] },
    { label: "Upravovat profil a účet pro platby", allowed: ["owner"] },
    { label: "Prohlížet a exportovat kontakty a ceník", allowed: ["owner", "clerk", "accountant"] },
    { label: "Upravovat kontakty a ceník", allowed: ["owner", "clerk"] },
    { label: "Prohlížet a exportovat faktury", allowed: ["owner", "clerk", "accountant"] },
    { label: "Prohlížet úhrady včetně poznámek", allowed: ["owner", "clerk", "accountant"] },
    {
      label: "Číst interní poznámky a psát i upravovat vlastní",
      allowed: ["owner", "clerk", "accountant"],
    },
    { label: "Zamykat a odemykat vystavené doklady", allowed: ["owner", "accountant"] },
    { label: "Zapisovat a rušit úhrady faktur", allowed: ["owner", "clerk"] },
    { label: "Spravovat koncepty a vystavovat faktury", allowed: ["owner", "clerk"] },
  ];

  function initials(name: string) {
    return name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase();
  }
</script>

{#snippet rolePicker(label: string, role = "clerk", id?: string)}
  <NativeSelect.Root
    {id}
    name="role"
    disabled={!!pending}
    aria-label={label}
    aria-describedby={id ? "roles-hint" : undefined}
    class="w-full min-w-0 max-md:[&>select]:h-11 max-md:[&>select]:text-base"
    required
  >
    {#if id}
      <NativeSelect.Option value="" disabled selected={!role}>Vyberte roli</NativeSelect.Option>
    {/if}
    <NativeSelect.Option value="clerk" selected={role === "clerk"}>Fakturant</NativeSelect.Option>
    <NativeSelect.Option value="accountant" selected={role === "accountant"}>
      Účetní
    </NativeSelect.Option>
  </NativeSelect.Root>
{/snippet}

{#if organizationId}
  <div class="@container/team grid min-w-0 gap-6" aria-busy={!!pending}>
    {#if problem}
      <div role="alert" class="text-destructive flex flex-wrap items-center gap-2">
        {problem}
        <Button size="sm" class="max-md:h-11" variant="outline" onclick={() => location.reload()}>
          Načíst stránku znovu
        </Button>
      </div>
    {/if}
    <div class="relative">
      <h2 class="text-lg font-semibold tracking-tight @max-[48rem]/section:sr-only @xl/team:pr-44">
        Tým a přístupy
      </h2>
      <p class="text-muted-foreground @xl/team:pr-44">
        {#if data.members.length === 1 && data.invitations.length === 0}
          K tomuto profilu máte přístup jen vy.
        {:else}
          Změny přístupu platí jen pro tento profil.
        {/if}
      </p>
      {#key form?.invitationUrl}
        <!-- Leave the native disclosure alone during hydration. A user may
             already be entering an invitation before the app script loads. -->
        <details
          class="group mt-3 @xl/team:mt-0"
          {...form?.action === "inviteMember" && form.error ? { open: true } : {}}
        >
          <summary
            class={buttonVariants({
              variant: "outline",
              class:
                "group-open:hover:bg-secondary group-open:bg-muted group-open:text-foreground max-md:h-11 @max-[28rem]/team:w-full @xl/team:absolute @xl/team:top-0 @xl/team:right-0",
            })}
          >
            <Plus class="group-open:rotate-45" />
            <span class="group-open:hidden">Pozvat uživatele</span>
            <span class="hidden group-open:inline">Zavřít</span>
          </summary>
          <form
            method="POST"
            action="?/inviteMember"
            use:enhance={submit}
            class="group/invite mt-4 grid items-end gap-3 @xl/team:grid-cols-[minmax(0,1fr)_8rem_auto]"
          >
            <input type="hidden" name="organizationId" value={organizationId} />
            <Field.Field class="min-w-0 gap-1.5" data-invalid={!!inviteError}>
              <Field.Label for="invite-email">E-mail</Field.Label>
              <Input
                id="invite-email"
                name="email"
                type="email"
                readonly={!!pending}
                class="max-md:h-11"
                required
                autocomplete="off"
                maxlength={254}
                aria-invalid={!!inviteError}
                aria-describedby={inviteError ? "invite-error" : undefined}
                value={inviteError ? form?.email : undefined}
              />
            </Field.Field>
            <Field.Field class="min-w-0 gap-1.5">
              <Field.Label for="invite-role">Role</Field.Label>
              {@render rolePicker(
                "Role v profilu",
                form?.action === "inviteMember" ? (form.role ?? "") : "",
                "invite-role"
              )}
            </Field.Field>
            {#if inviteError}
              <Field.Error id="invite-error" class="col-span-full">{inviteError}</Field.Error>
            {/if}
            <Field.Description
              id="roles-hint"
              aria-live="polite"
              class="col-span-full text-[13px] wrap-anywhere"
            >
              <span
                class="mb-2 hidden font-medium text-foreground group-has-[option[value=accountant]:checked]/invite:block"
              >
                Účetní může zamykat a odemykat doklady. Nemůže měnit faktury, úhrady ani nastavení
                firmy.
              </span>
              <span
                class="mb-2 hidden font-medium text-foreground group-has-[option[value=clerk]:checked]/invite:block"
              >
                Fakturant může vystavovat a odesílat faktury, upravovat odemčené faktury, kontakty a
                ceník a zapisovat úhrady. Doklady nemůže zamykat ani odemykat.
              </span>
              Pozvaný uvidí i starší faktury, kontakty a úhrady včetně poznámek v profilu
              <strong>{data.profile?.name}</strong>. Může exportovat faktury, kontakty a ceník a
              přidávat a upravovat vlastní interní poznámky.
              <span class="mt-2 block">Odkaz v e-mailu platí 48 hodin.</span>
            </Field.Description>
            <Button
              type="submit"
              disabled={!!pending}
              class="relative max-md:h-11 @xl/team:col-start-3 @xl/team:row-start-1"
            >
              <span class:invisible={pending === "invite"}>Odeslat pozvánku</span>
              {#if pending === "invite"}<LoaderCircle
                  class="absolute animate-spin motion-reduce:animate-none"
                /><span class="sr-only">Odesílám pozvánku…</span>{/if}
            </Button>
          </form>
        </details>
      {/key}
    </div>
    <section class="grid min-w-0 gap-4">
      {#if form?.invitationUrl}
        <Alert.Root
          role="status"
          variant={form.invitationSent ? "default" : "destructive"}
          class="min-w-0"
        >
          <Mail />
          <Alert.Title>
            {form.invitationSent ? "Pozvánka odeslána" : "Odeslání pozvánky se nepodařilo potvrdit"}
          </Alert.Title>
          <Alert.Description class="min-w-0 wrap-anywhere">
            <p>
              {form.invitationSent
                ? "E-mail s pozvánkou jsme odeslali na"
                : "Pozvánka platí. Zkopírujte odkaz a pošlete ho na"} <strong>{form.email}</strong>.
            </p>
            {#key form.invitationUrl}
              <CopyLink
                value={form.invitationUrl}
                label="Odkaz na pozvánku"
                action="Kopírovat odkaz"
                focusOnMount
              />
            {/key}
          </Alert.Description>
        </Alert.Root>
      {/if}

      <h3 class="text-base font-semibold">Lidé s přístupem</h3>
      <ul class="min-w-0 divide-y rounded-xl border px-4">
        {#each data.members as member (member.id)}
          <li>
            <Item.Root class="px-0" size="sm">
              <Avatar.Root aria-hidden="true">
                <Avatar.Fallback
                  class={member.role === "owner" ? "bg-primary text-primary-foreground" : undefined}
                >
                  {initials(member.name)}
                </Avatar.Fallback>
              </Avatar.Root>
              <Item.Content class="min-w-0 wrap-anywhere">
                <Item.Title class="line-clamp-none max-w-full flex-wrap gap-x-1 gap-y-0">
                  {member.name}
                  {#if data.user?.email === member.email}
                    <span class="text-muted-foreground">(vy)</span>
                  {/if}
                  {#if member.role === "owner"}
                    <Badge class="@sm/team:hidden" variant="secondary">{roles.owner}</Badge>
                  {/if}
                </Item.Title>
                <Item.Description class="line-clamp-none">{member.email}</Item.Description>
              </Item.Content>
              {#if member.role === "owner"}
                <Badge variant="secondary" class="hidden @sm/team:inline-flex">Vlastník</Badge>
              {:else}
                <Item.Actions class="w-full flex-wrap justify-between @xl/team:w-auto">
                  {#key member.role}
                    <form
                      method="POST"
                      action="?/changeRole"
                      use:enhance={submit}
                      class="group/role flex min-w-0 items-center gap-2 @max-xl/team:flex-1"
                    >
                      <input type="hidden" name="organizationId" value={organizationId} />
                      <input type="hidden" name="memberId" value={member.id} />
                      {@render rolePicker("Role pro " + member.name, member.role)}
                      <!-- [selected] is the saved role, :checked the current choice, even without JS. -->
                      <Button
                        type="submit"
                        disabled={!!pending}
                        variant="outline"
                        class="relative group-has-[option[selected]:checked]/role:hidden max-md:h-11"
                      >
                        <span class:invisible={pending === "role-" + member.id}>
                          Uložit <span class="sr-only">roli pro {member.name}</span>
                        </span>
                        {#if pending === "role-" + member.id}<LoaderCircle
                            class="absolute animate-spin motion-reduce:animate-none"
                          /><span class="sr-only">Ukládám roli…</span>{/if}
                      </Button>
                    </form>
                  {/key}
                  <ConfirmAction
                    action="removeMember"
                    {organizationId}
                    targetId={member.id}
                    email={member.email}
                    {pending}
                    {submit}
                  />
                </Item.Actions>
              {/if}
            </Item.Root>
          </li>
        {/each}

        {#each data.invitations as invitation (invitation.id)}
          <li>
            <Item.Root class="px-0" size="sm">
              <Avatar.Root aria-hidden="true">
                <Avatar.Fallback><Mail class="size-4" /></Avatar.Fallback>
              </Avatar.Root>
              <Item.Content class="min-w-0 wrap-anywhere">
                <Item.Title class="line-clamp-none">{invitation.email}</Item.Title>
                <Item.Description>Čeká na přijetí</Item.Description>
              </Item.Content>
              <Item.Actions class="w-full flex-wrap justify-between @xl/team:w-auto">
                <Badge variant="outline">
                  {invitation.role === "accountant" ? "Účetní" : "Fakturant"}
                </Badge>
                <ConfirmAction
                  action="cancelInvitation"
                  {organizationId}
                  targetId={invitation.id}
                  email={invitation.email}
                  {pending}
                  {submit}
                />
              </Item.Actions>
            </Item.Root>
          </li>
        {/each}
      </ul>
    </section>
    <details class="group/roles min-w-0 rounded-xl border">
      <summary
        class="flex min-h-11 items-center justify-between gap-2 rounded-xl px-4 py-3 font-medium hover:bg-muted"
      >
        Porovnat oprávnění rolí
        <ChevronDown class="size-4 text-muted-foreground group-open/roles:rotate-180" />
      </summary>
      <dl class="divide-y border-t px-4 @lg/team:hidden">
        <div class="grid gap-1 py-3">
          <dt class="font-semibold">{roles.owner}</dt>
          <dd class="text-muted-foreground">
            Spravuje tým, fakturační údaje a bankovní účet. Má také všechna oprávnění fakturanta a
            účetní.
          </dd>
        </div>
        <div class="grid gap-1 py-3">
          <dt class="font-semibold">{roles.clerk}</dt>
          <dd class="text-muted-foreground">
            Spravuje faktury, úhrady, kontakty a ceník. Může psát a upravovat vlastní interní
            poznámky. Doklady nemůže zamykat ani odemykat.
          </dd>
        </div>
        <div class="grid gap-1 py-3">
          <dt class="font-semibold">{roles.accountant}</dt>
          <dd class="text-muted-foreground">
            Může prohlížet a exportovat faktury, kontakty a ceník, zamykat i odemykat doklady a psát
            a upravovat vlastní interní poznámky.
          </dd>
        </div>
      </dl>
      <div class="hidden min-w-0 overflow-hidden rounded-b-xl border-t @lg/team:block">
        <Table.Root aria-label="Oprávnění podle role">
          <Table.Header>
            <Table.Row>
              <Table.Head scope="col" class="pl-4">Oprávnění</Table.Head>
              {#each Object.values(roles) as title}
                <Table.Head scope="col" class="text-center">{title}</Table.Head>
              {/each}
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {#each permissions as row}
              <Table.Row>
                <Table.Head scope="row" class="py-3 pl-4 font-normal whitespace-normal">
                  {row.label}
                </Table.Head>
                {#each Object.keys(roles) as role}
                  <Table.Cell class="text-center">
                    {#if row.allowed.includes(role)}
                      <span class="sr-only">Ano</span><Check
                        class="mx-auto size-4"
                        aria-hidden="true"
                      />
                    {:else}
                      <span class="sr-only">Ne</span><span
                        class="text-muted-foreground"
                        aria-hidden="true"
                      >
                        –
                      </span>
                    {/if}
                  </Table.Cell>
                {/each}
              </Table.Row>
            {/each}
          </Table.Body>
        </Table.Root>
      </div>
    </details>
  </div>
{/if}
