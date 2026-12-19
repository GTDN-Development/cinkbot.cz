<script lang="ts">
  import { enhance, type SubmitFunction } from "$app/forms";
  import { Check, Mail, Plus } from "@lucide/svelte";
  import * as Alert from "@cinkbot/ui/alert";
  import * as Avatar from "@cinkbot/ui/avatar";
  import { Badge } from "@cinkbot/ui/badge";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import { Separator } from "@cinkbot/ui/separator";
  import * as Table from "@cinkbot/ui/table";
  import { roles } from "../roles.ts";
  import * as Field from "@cinkbot/ui/field";
  import { Input } from "@cinkbot/ui/input";
  import CopyLink from "./CopyLink.svelte";
  import * as Item from "@cinkbot/ui/item";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import ConfirmAction from "./ConfirmAction.svelte";
  import type { PageProps } from "../../routes/$types";

  let { data, form, submit }: Pick<PageProps, "data" | "form"> & { submit: SubmitFunction } =
    $props();
  const inviteError = $derived(
    form?.action === "inviteMember" && form.field === "email" ? form.error : null
  );
  const organizationId = $derived(data.profile?.id);
  const permissions = [
    { label: "Spravovat přístupy", allowed: ["owner"] },
    { label: "Upravovat profil a účet pro platby", allowed: ["owner"] },
    { label: "Prohlížet a exportovat klienty a ceník", allowed: ["owner", "clerk", "accountant"] },
    { label: "Upravovat klienty a ceník", allowed: ["owner", "clerk"] },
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
  <div class="@container/team grid min-w-0 gap-6">
    <div class="relative">
      <h2 class="text-lg font-semibold tracking-tight @xl/team:pr-44">Tým a přístupy</h2>
      <p class="text-muted-foreground @xl/team:pr-44">
        {#if data.members.length === 1 && data.invitations.length === 0}
          K tomuto profilu máte přístup jen vy. Můžete pozvat kolegu nebo účetní.
        {:else}
          Každý má vlastní přihlášení. Změny přístupu platí jen pro tento profil.
        {/if}
      </p>
      {#key form?.invitationUrl}
        <details
          class="group mt-3 @xl/team:mt-0"
          open={form?.action === "inviteMember" && !!form.error}
        >
          <summary
            class={buttonVariants({
              variant: "outline",
              class:
                "group-open:hover:bg-secondary group-open:bg-muted group-open:text-foreground max-md:h-11 @xl/team:absolute @xl/team:top-0 @xl/team:right-0",
            })}
          >
            <Plus class="group-open:rotate-45" />
            <span class="group-open:hidden">Pozvat uživatele</span>
            <span class="hidden group-open:inline">Zavřít</span>
          </summary>
          <form
            method="POST"
            action={"?/inviteMember&view=team&business=" + encodeURIComponent(organizationId)}
            use:enhance={submit}
            class="mt-4 grid items-end gap-3 @xl/team:grid-cols-[minmax(0,1fr)_8rem_auto]"
          >
            <input type="hidden" name="organizationId" value={organizationId} />
            <Field.Field class="min-w-0 gap-1.5" data-invalid={!!inviteError}>
              <Field.Label for="invite-email">E-mail</Field.Label>
              <Input
                id="invite-email"
                name="email"
                type="email"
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
            <Field.Description id="roles-hint" class="col-span-full">
              Obě role uvidí kontakty a poznámky u klientů profilu <strong>
                {data.profile?.name}
              </strong>. Mohou exportovat klienty a ceník. Fakturant je může i upravovat. Po
              spuštění fakturace obě role uvidí i starší faktury.
            </Field.Description>
            <Button type="submit" class="max-md:h-11 @xl/team:col-start-3 @xl/team:row-start-1">
              Vytvořit pozvánku
            </Button>
          </form>
        </details>
      {/key}
    </div>
    <section class="grid min-w-0 gap-4">
      {#if form?.invitationUrl}
        <Alert.Root role="status" class="min-w-0">
          <Mail />
          <Alert.Title>Pozvánka je připravená</Alert.Title>
          <Alert.Description class="min-w-0 wrap-anywhere">
            <p>Odkaz se zobrazí jen teď. Pošlete ho pouze na {form.email ?? "zadaný e-mail"}.</p>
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

      <div>
        <h3 class="text-base font-semibold">Lidé s přístupem</h3>
        <p class="text-muted-foreground">Každý používá svůj účet. Hesla nesdílejte.</p>
      </div>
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
                <Item.Title class="line-clamp-none">
                  {member.name}
                  {#if data.user?.email === member.email}
                    <span class="text-muted-foreground">(vy)</span>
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
                      action={"?/changeRole&view=team&business=" +
                        encodeURIComponent(organizationId)}
                      use:enhance={submit}
                      class="flex min-w-0 items-center gap-2 @max-xl/team:flex-1"
                    >
                      <input type="hidden" name="organizationId" value={organizationId} />
                      <input type="hidden" name="memberId" value={member.id} />
                      {@render rolePicker("Role pro " + member.name, member.role)}
                      <Button type="submit" variant="outline" class="max-md:h-11">Uložit</Button>
                    </form>
                  {/key}
                  <ConfirmAction
                    action="removeMember"
                    {organizationId}
                    targetId={member.id}
                    email={member.email}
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
                  {submit}
                />
              </Item.Actions>
            </Item.Root>
          </li>
        {/each}
      </ul>
    </section>
    <Separator />
    <section class="grid min-w-0 gap-4">
      <div>
        <h3 class="text-base font-semibold">Co která role smí</h3>
        <p class="text-muted-foreground">
          Oprávnění platí jen pro tento profil. Roli můžete kdykoli změnit.
        </p>
      </div>
      <dl class="divide-y rounded-xl border px-4 @lg/team:hidden">
        <div class="grid gap-1 py-3">
          <dt class="font-semibold">{roles.owner}</dt>
          <dd class="text-muted-foreground">
            Spravuje tým, fakturační údaje a bankovní účet. Může upravovat i exportovat klienty a
            ceník.
          </dd>
        </div>
        <div class="grid gap-1 py-3">
          <dt class="font-semibold">{roles.clerk}</dt>
          <dd class="text-muted-foreground">
            Může přidávat, upravovat a exportovat klienty a položky ceníku.
          </dd>
        </div>
        <div class="grid gap-1 py-3">
          <dt class="font-semibold">{roles.accountant}</dt>
          <dd class="text-muted-foreground">Může prohlížet a exportovat klienty a ceník.</dd>
        </div>
      </dl>
      <div class="hidden min-w-0 overflow-hidden rounded-xl border @lg/team:block">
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
      <p class="text-muted-foreground">
        <strong class="font-medium text-foreground">Fakturaci připravujeme.</strong>
        Všechny role uvidí i starší faktury. Vlastník a fakturant budou moci faktury vystavovat a odesílat,
        vlastník a účetní je budou moci exportovat pro účetnictví.
      </p>
    </section>
  </div>
{/if}
