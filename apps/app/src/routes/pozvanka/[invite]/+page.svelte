<script lang="ts">
  import { enhance } from "$app/forms";
  import { LoaderCircle, MailOpen } from "@lucide/svelte";
  import { Badge } from "@cinkbot/ui/badge";
  import { Button } from "@cinkbot/ui/button";
  import * as Card from "@cinkbot/ui/card";
  import AccountPage from "#lib/components/AccountPage.svelte";
  import { directoryAccess, roles } from "#lib/roles.ts";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
</script>

<AccountPage {data} {form}>
  {#snippet children(submit, pending, feedback)}
    <main class="mx-auto my-auto w-full max-w-md px-4 py-6 sm:px-5 sm:py-12">
      <Card.Root class="max-sm:[--card-spacing:1rem]">
        <Card.Header>
          <MailOpen class="mb-2 size-6" />
          <Card.Title><h1 class="text-xl font-semibold">Pozvánka k fakturaci</h1></Card.Title>
          <Card.Description>Váš účet · {data.user?.email}</Card.Description>
        </Card.Header>
        <Card.Content class="grid gap-5">
          {@render feedback()}
          {#if data.requiresVerification}
            <p class="text-sm text-muted-foreground">
              Než pozvánku otevřete, ověřte svůj e-mail. Po zadání kódu se sem vrátíte.
            </p>
            <form method="POST" action="?/verifyInvitationEmail" use:enhance={submit}>
              <Button type="submit" class="w-full max-md:h-11" disabled={!!pending}>
                {#if pending === "submit"}
                  <LoaderCircle class="animate-spin motion-reduce:animate-none" /> Odesílám kód…
                {:else}
                  Poslat ověřovací kód
                {/if}
              </Button>
            </form>
          {:else if data.preview}
            <div class="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted p-4">
              <strong class="font-medium">{data.preview.name}</strong>
              <Badge variant="outline">{roles[data.preview.role]}</Badge>
            </div>
            <p class="text-sm text-muted-foreground">
              {directoryAccess[data.preview.role]} Pozvánka platí jen pro tento profil.
            </p>
            <form method="POST" action="?/acceptInvitation" use:enhance={submit}>
              <input type="hidden" name="invite" value={data.invite} />
              <Button type="submit" class="w-full max-md:h-11" disabled={!!pending}>
                {#if pending === "submit"}
                  <LoaderCircle class="animate-spin motion-reduce:animate-none" /> Přijímám pozvánku…
                {:else}
                  Přijmout pozvánku
                {/if}
              </Button>
            </form>
          {:else if !form?.error}
            <p>Pozvánka už neplatí nebo je určená pro jiný e-mail.</p>
          {/if}
          <form method="POST" action="?/signOut" use:enhance={submit} class="grid gap-1">
            <input type="hidden" name="invite" value={data.invite} />
            <Button type="submit" variant="outline" class="max-md:h-11" disabled={!!pending}>
              {#if pending === "signOut"}
                <LoaderCircle class="animate-spin motion-reduce:animate-none" /> Odhlašuji…
              {:else}
                Použít jiný účet
              {/if}
            </Button>
            <Button href="/" variant="link" class="max-md:h-11">Pokračovat bez pozvánky</Button>
          </form>
        </Card.Content>
      </Card.Root>
    </main>
  {/snippet}
</AccountPage>
