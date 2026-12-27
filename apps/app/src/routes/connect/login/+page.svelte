<script lang="ts">
  import * as Card from "@cinkbot/ui/card";
  import * as Field from "@cinkbot/ui/field";
  import { Input } from "@cinkbot/ui/input";
  import { Button } from "@cinkbot/ui/button";
  import PasswordField from "#lib/components/PasswordField.svelte";
  import type { PageProps } from "./$types";
  let { form }: PageProps = $props();
</script>

<Card.Header>
  <Card.Title><h1 class="text-xl">Přihlaste se do Cinkbotu</h1></Card.Title>
  <Card.Description>
    V dalším kroku vyberete profil a oprávnění pro připojovanou aplikaci.
  </Card.Description>
</Card.Header>
<Card.Content>
  <form method="POST">
    <Field.Group class="max-md:gap-5">
      <Field.Field>
        <Field.Label for="email">E-mail</Field.Label>
        <Input
          type="email"
          name="email"
          id="email"
          autocomplete="username"
          class="max-md:h-11"
          required
          maxlength={254}
          value={form?.email ?? ""}
        />
      </Field.Field>
      <PasswordField pending={false} forgot="/zapomenute-heslo" newTab />
      {#if form?.message}<Field.Error role="alert">{form.message}</Field.Error>{/if}
      <Button type="submit" class="max-md:h-11">Přihlásit se</Button>
    </Field.Group>
  </form>
</Card.Content>
