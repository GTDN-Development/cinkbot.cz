<script lang="ts">
  import { enhance, type SubmitFunction } from "$app/forms";
  import { Check, Copy, Mail, Plus } from "@lucide/svelte";
  import * as Alert from "@cinkbot/ui/alert";
  import * as Avatar from "@cinkbot/ui/avatar";
  import { Badge } from "@cinkbot/ui/badge";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import { Separator } from "@cinkbot/ui/separator";
  import * as Table from "@cinkbot/ui/table";
  import { roles } from "../roles.ts";
  import * as Field from "@cinkbot/ui/field";
  import { Input } from "@cinkbot/ui/input";
  import * as InputGroup from "@cinkbot/ui/input-group";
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
    { label: "Číst vystavené faktury", allowed: ["owner", "clerk", "accountant"] },
    { label: "Vystavovat a odesílat faktury", allowed: ["owner", "clerk"] },
    { label: "Exportovat pro účetnictví", allowed: ["owner", "accountant"] },
  ];

  let copyState = $state<"idle" | "copied" | "manual">("idle");
  let link = $state<HTMLElement | null>(null);

  async function copyInvitation() {
    const input = link;
    if (!(input instanceof HTMLInputElement)) return;
    try {
      await navigator.clipboard.writeText(input.value);
      copyState = "copied";
    } catch {
      input.select();
      copyState = "manual";
    }
  }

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
    class="w-full"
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
                "group-open:hover:bg-secondary group-open:bg-muted group-open:text-foreground @xl/team:absolute @xl/team:top-0 @xl/team:right-0",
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
            <Field.Field data-invalid={!!inviteError}>
              <Field.Label for="invite-email">E-mail</Field.Label>
              <Input
                id="invite-email"
                name="email"
                type="email"
                required
                autocomplete="off"
                maxlength={254}
                aria-invalid={!!inviteError}
                aria-describedby={inviteError ? "invite-error" : undefined}
                value={inviteError ? form?.email : undefined}
              />
            </Field.Field>
            <Field.Field>
              <Field.Label for="invite-role">Role</Field.Label>
              {@render rolePicker(
                "Role v profilu",
                form?.action === "inviteMember" ? (form.role ?? "") : "",
                "invite-role"
              )}
            </Field.Field>
            <Button type="submit" onclick={() => (copyState = "idle")}>Vytvořit pozvánku</Button>
            {#if inviteError}
              <Field.Error id="invite-error" class="col-span-full">{inviteError}</Field.Error>
            {/if}
            <Field.Description id="roles-hint" class="col-span-full">
              Fakturant může vystavovat faktury. Účetní je může číst a exportovat. Obě role uvidí i
              starší faktury profilu <strong>{data.profile?.name}</strong>.
            </Field.Description>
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
            <InputGroup.Root>
              <InputGroup.Input
                aria-label="Odkaz na pozvánku"
                readonly
                bind:ref={link}
                value={form.invitationUrl}
                onfocus={(event) => event.currentTarget.select()}
              />
              <InputGroup.Addon align="inline-end">
                <InputGroup.Button
                  onclick={copyInvitation}
                  aria-label={copyState === "copied" ? "Zkopírováno" : "Kopírovat odkaz"}
                  class="[@media(scripting:none)]:hidden"
                >
                  {#if copyState === "copied"}<Check /><span class="hidden sm:inline">
                      Zkopírováno
                    </span>{:else}<Copy /><span class="hidden sm:inline">Kopírovat odkaz</span>{/if}
                </InputGroup.Button>
              </InputGroup.Addon>
            </InputGroup.Root>
            {#if copyState === "manual"}
              <p>Zkopírujte označený odkaz ručně.</p>
            {/if}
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
                      class="flex items-center gap-2"
                    >
                      <input type="hidden" name="organizationId" value={organizationId} />
                      <input type="hidden" name="memberId" value={member.id} />
                      {@render rolePicker("Role pro " + member.name, member.role)}
                      <Button type="submit" variant="outline">Uložit</Button>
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
          Oprávnění platí jen pro tento profil. Faktury a exporty připravujeme.
        </p>
      </div>
      <div class="min-w-0 overflow-hidden rounded-xl border">
        <Table.Root aria-label="Oprávnění podle role" class="max-sm:text-xs">
          <Table.Header>
            <Table.Row>
              <Table.Head class="pl-4 max-sm:pl-2">
                <span class="sr-only">Oprávnění</span>
              </Table.Head>
              {#each Object.values(roles) as title}
                <Table.Head scope="col" class="text-center max-sm:px-1">{title}</Table.Head>
              {/each}
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {#each permissions as row}
              <Table.Row>
                <Table.Cell class="py-3 pl-4 whitespace-normal max-sm:pl-2">{row.label}</Table.Cell>
                {#each Object.keys(roles) as role}
                  <Table.Cell class="text-center max-sm:px-1">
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
    </section>
  </div>
{/if}
