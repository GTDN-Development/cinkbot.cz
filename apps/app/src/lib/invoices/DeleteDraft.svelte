<script lang="ts">
  import * as AlertDialog from "@cinkbot/ui/alert-dialog";
  import { Button } from "@cinkbot/ui/button";
  import { deleteDraft } from "../invoices.remote.ts";

  let {
    open = $bindable(),
    organizationId,
    id,
    version,
    description,
    onremoved,
  }: {
    open: boolean;
    organizationId: string;
    id: string;
    version: number;
    description?: string;
    onremoved: () => void;
  } = $props();

  let problem = $state("");
  let pending = $state(false);
  async function remove() {
    if (pending) return;
    problem = "";
    pending = true;
    try {
      const result = await deleteDraft({ organizationId, id, version });
      if (result.ok) {
        open = false;
        onremoved();
      } else {
        problem = "Koncept už není dostupný nebo se mezitím změnil. Obnovte stránku.";
      }
    } catch {
      problem = "Smazání se nepodařilo ověřit. Zkontrolujte připojení a seznam faktur.";
    } finally {
      pending = false;
    }
  }
</script>

<AlertDialog.Root
  {open}
  onOpenChange={(value) => {
    if (!pending) {
      open = value;
      problem = "";
    }
  }}
>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>Smazat koncept?</AlertDialog.Title>
      <AlertDialog.Description class="wrap-anywhere">
        {#if description}<span class="mb-2 block">{description}</span>{/if}
        Smažete celý koncept včetně neuložených změn. Tuto akci nelze vrátit zpět.
      </AlertDialog.Description>
    </AlertDialog.Header>
    {#if problem}<p role="alert" class="text-destructive text-sm">{problem}</p>{/if}
    <AlertDialog.Footer>
      <AlertDialog.Cancel disabled={pending} class="max-md:h-11">Zrušit</AlertDialog.Cancel>
      <Button variant="destructive" class="max-md:h-11" disabled={pending} onclick={remove}>
        {pending ? "Mažu…" : "Smazat koncept"}
      </Button>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
