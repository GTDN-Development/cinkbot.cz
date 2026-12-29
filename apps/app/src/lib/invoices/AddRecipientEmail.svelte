<script lang="ts">
  import type { Customer } from "@cinkbot/core/directory";
  import { Button } from "@cinkbot/ui/button";
  import { openCustomer } from "../directory.remote.ts";
  import CustomerEditor from "../directory/CustomerEditor.svelte";

  let {
    organizationId,
    customerId,
    onsaved,
  }: { organizationId: string; customerId: string; onsaved: (record: Customer) => void } = $props();
  let record = $state.raw<Customer>();
  let loading = $state(false);
  let problem = $state("");

  async function edit() {
    const id = customerId;
    loading = true;
    problem = "";
    try {
      // The invoice snapshot omits the private note. Edit a complete, current
      // contact so that adding the recipient cannot erase other fields.
      const request = openCustomer({ organizationId, id });
      if (request.ready || request.error) await request.refresh();
      const latest = await request;
      if (id !== customerId) return;
      if (latest.archived) problem = "Kontakt je v archivu. Vyberte jiného odběratele.";
      else if (latest.email) onsaved(latest);
      else record = latest;
    } catch {
      problem = "Kontakt se nepodařilo načíst. Zkuste to znovu.";
    } finally {
      loading = false;
    }
  }
</script>

<Button
  variant="link"
  class="h-auto p-0 text-[13px] underline underline-offset-2 max-md:min-h-11"
  disabled={loading}
  onclick={edit}
>
  {loading ? "Načítám kontakt…" : "Doplnit e-mail"}
</Button>
{#if problem}<span role="alert" class="text-destructive">{problem}</span>{/if}
{#if record}
  <CustomerEditor
    {organizationId}
    {record}
    onsaved={(saved) => {
      record = undefined;
      onsaved(saved);
    }}
    onclose={() => (record = undefined)}
  />
{/if}
