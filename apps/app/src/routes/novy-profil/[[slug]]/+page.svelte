<script lang="ts">
  import { enhance } from "$app/forms";
  import { ArrowRight, LoaderCircle } from "@lucide/svelte";
  import { Button } from "@cinkbot/ui/button";
  import * as Field from "@cinkbot/ui/field";
  import { Input } from "@cinkbot/ui/input";
  import AccountPage from "#lib/components/AccountPage.svelte";
  import { viewHref } from "#lib/navigation.ts";
  import type { PageProps } from "./$types";

  let { data, form }: PageProps = $props();
</script>

<AccountPage {data} {form}>
  {#snippet children(submit, pending, feedback)}
    {@const back = data.profile && viewHref(data.profile.slug, "supplier")}
    {@const nameError = form?.field === "name" ? form.error : null}
    <main class="mx-auto my-auto w-full max-w-sm px-4 py-6 sm:px-6 sm:py-12">
      <form method="POST" action="?/createBusiness" use:enhance={submit}>
        <Field.Group class="max-md:gap-5">
          <div class="flex flex-col gap-1 text-center">
            <h1 class="text-2xl font-bold tracking-tight">
              {back ? "Přidat fakturační profil" : "Za koho budete fakturovat?"}
            </h1>
            <p class="text-sm text-balance text-muted-foreground">
              {back
                ? "Nový profil bude mít vlastní doklady i přístupy."
                : "Jako OSVČ stačí vaše jméno. Pokud fakturujete za firmu, zadejte její název."}
            </p>
          </div>
          {@render feedback()}
          <Field.Field data-invalid={!!nameError}>
            <Field.Label for="profile-name">Jméno nebo název firmy</Field.Label>
            <Input
              id="profile-name"
              name="name"
              class="max-md:h-11"
              required
              readonly={!!pending}
              maxlength={100}
              autocomplete="organization"
              value={form?.action === "createBusiness"
                ? form.name
                : back
                  ? undefined
                  : data.user?.name}
              aria-invalid={!!nameError}
              aria-describedby={nameError ? "profile-error" : "profile-hint"}
            />
            {#if nameError}
              <Field.Error id="profile-error">{nameError}</Field.Error>
            {/if}
            <Field.Description id="profile-hint">
              Přístup budete mít jen vy. Další lidi můžete pozvat později.
            </Field.Description>
          </Field.Field>
          <Field.Field>
            <Button type="submit" disabled={!!pending} class="max-md:h-11">
              {#if pending === "submit"}
                <LoaderCircle class="animate-spin motion-reduce:animate-none" /> Vytvářím profil…
              {:else}
                {back ? "Vytvořit profil" : "Pokračovat"}<ArrowRight />
              {/if}
            </Button>
            {#if back}
              <Button href={back} variant="ghost" class="max-md:h-11">Zpět</Button>
            {:else}
              <Field.Description class="text-center">
                Máte pozvánku? Otevřete odkaz, který vám přišel.
              </Field.Description>
            {/if}
          </Field.Field>
        </Field.Group>
      </form>
    </main>
  {/snippet}
</AccountPage>
