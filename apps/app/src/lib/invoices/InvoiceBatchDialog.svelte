<script lang="ts" module>
  export type BatchAction = "lock" | "unlock" | "delete";
</script>

<script lang="ts">
  import { untrack } from "svelte";
  import { LoaderCircle } from "@lucide/svelte";
  import type { InvoiceList } from "@cinkbot/core/invoice";
  import * as AlertDialog from "@cinkbot/ui/alert-dialog";
  import { Button } from "@cinkbot/ui/button";
  import { count, documents } from "../dashboard/format.ts";
  import { deleteDrafts, setLocks } from "../invoices.remote.ts";
  import InvoiceSelection from "./InvoiceSelection.svelte";

  let {
    organizationId,
    action,
    targets,
    onclose,
    refresh,
  }: {
    organizationId: string;
    action: BatchAction;
    targets: InvoiceList["items"];
    refresh: () => Promise<void>;
    onclose: () => void;
  } = $props();

  let pending = $state(false);
  let open = $state(true);
  let problem = $state("");
  let saved = $state(false);
  const deleting = $derived(action === "delete");
  const label = $derived(deleting ? "Smazat" : action === "lock" ? "Zamknout" : "Odemknout");
  const what = $derived(
    targets.length === 1
      ? (targets[0].number ?? "koncept")
      : deleting
        ? count(targets.length, "koncept", "koncepty", "konceptů")
        : documents(targets.length)
  );
  const locks = untrack(() =>
    targets.map(({ id, version, lockVersion }) => ({
      id,
      version,
      lockVersion,
      requestId: crypto.randomUUID(),
    }))
  );

  async function apply() {
    if (pending || saved) return;
    pending = true;
    problem = "";
    try {
      const result = deleting
        ? await deleteDrafts({
            organizationId,
            items: targets.map(({ id, version }) => ({ id, version })),
          })
        : await setLocks({ organizationId, locked: action === "lock", items: locks });
      if (!result.ok) {
        problem =
          result.reason === "access_denied"
            ? "K této akci nemáte oprávnění."
            : "Výběr se mezitím změnil. Nic se neuložilo. Obnovte seznam a vyberte doklady znovu.";
        return;
      }
      saved = true;
      await refresh();
      open = false;
    } catch {
      problem = saved
        ? "Změny jsou uložené. Pro aktuální výpis obnovte stránku."
        : "Výsledek se nepodařilo ověřit. Obnovte stránku a zkontrolujte doklady.";
    } finally {
      pending = false;
    }
  }
</script>

<AlertDialog.Root
  bind:open={
    () => open,
    (next) => {
      if (!pending) open = next;
    }
  }
  onOpenChangeComplete={(visible) => {
    if (!visible) onclose();
  }}
>
  <AlertDialog.Content
    class="max-h-[calc(100dvh-2rem)] max-w-[calc(100vw-2rem)] gap-4 overflow-auto max-sm:p-4 max-sm:data-[size=default]:max-w-[calc(100vw-2rem)]"
    onEscapeKeydown={(e) => {
      if (pending) e.preventDefault();
    }}
  >
    <AlertDialog.Header class="text-left">
      <AlertDialog.Title class="wrap-anywhere">{label} {what}?</AlertDialog.Title>
      <AlertDialog.Description>
        {#if deleting}Smazání konceptů nelze vrátit. Vystavené doklady zůstanou beze změny.
        {:else if action === "lock"}Zámek zabrání úpravám dokladů. Úhrady a poznámky zůstanou
          dostupné.
        {:else}Vlastník a fakturant budou moci doklady znovu upravovat. Omezení u dobropisů a storen
          platí dál.{/if}
      </AlertDialog.Description>
    </AlertDialog.Header>
    <InvoiceSelection {targets} />
    {#if problem}<p role="alert" class="text-destructive text-sm">{problem}</p>{/if}
    <AlertDialog.Footer>
      <AlertDialog.Cancel class="max-md:h-11" disabled={pending}>
        {problem ? "Zavřít" : "Zrušit"}
      </AlertDialog.Cancel>
      {#if !problem}
        <Button
          class="max-md:h-11"
          variant={deleting ? "destructive" : "default"}
          disabled={pending}
          onclick={apply}
        >
          {#if pending}<LoaderCircle class="animate-spin motion-reduce:animate-none" />{/if}{label}
        </Button>
      {/if}
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
