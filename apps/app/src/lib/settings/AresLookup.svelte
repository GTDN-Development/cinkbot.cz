<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { Check, LoaderCircle, Search } from "@lucide/svelte";
  import { Button } from "@cinkbot/ui/button";
  import type { SupplierSettings } from "@cinkbot/core/supplier";
  import { lookupSupplier } from "../ares.remote.ts";

  type Result = Awaited<ReturnType<typeof lookupSupplier>>;
  const fields = ["name", "street", "postalCode", "city", "dic"] as const;
  type BillingDetails = Pick<SupplierSettings, (typeof fields)[number]>;
  let {
    draft,
    organizationId,
    lookup = lookupSupplier,
    onapply,
    onloadingchange,
  }: {
    draft: BillingDetails & { ico: string };
    organizationId: string;
    lookup?: typeof lookupSupplier;
    onapply: (details: Partial<BillingDetails>) => void;
    onloadingchange?: (pending: boolean) => void;
  } = $props();

  const ico = $derived(draft.ico.trim());
  // Changing the IČO, switching profiles or discarding the form invalidates a late response.
  const target = $derived({ organizationId, ico, draft });
  let attempt = $state.raw<{ target: typeof target; status: Result["status"] | "pending" }>();
  const status = $derived(attempt?.target === target ? attempt.status : undefined);
  const pending = $derived(status === "pending");
  let ready = $state(false);
  onMount(() => {
    ready = true;
  });
  const enabled = $derived(ready && /^\d{8}$/.test(ico) && !pending);
  let destroyed = false;
  onDestroy(() => {
    destroyed = true;
  });
  $effect(() => {
    if (!pending || !onloadingchange) return;
    const notify = onloadingchange;
    notify(true);
    return () => notify(false);
  });
  const message = $derived(
    status === "not_found"
      ? "V ARESu jsme toto IČO nenašli. Zkontrolujte ho nebo vyplňte údaje ručně."
      : status === "unavailable"
        ? "Údaje z ARESu se nepodařilo načíst. Zkuste to znovu nebo je vyplňte ručně."
        : ""
  );

  async function search() {
    if (!enabled) return;
    const requested = target;
    const before = { ...draft };
    attempt = { target: requested, status: "pending" };
    let result: Result;
    try {
      const query = lookup({ organizationId, ico });
      await query.refresh();
      result = await query;
    } catch {
      result = { status: "unavailable" };
    }
    if (destroyed || requested !== target) return;
    if (result.status === "found" && result.ico !== ico) result = { status: "unavailable" };
    attempt = { target: requested, status: result.status };
    if (result.status !== "found") return;

    // Keep values absent from ARES and anything typed while the lookup was running.
    const details: Partial<BillingDetails> = {};
    for (const key of fields) {
      if (result[key] && draft[key] === before[key]) details[key] = result[key];
    }
    onapply(details);
  }
</script>

<Button
  type="button"
  variant="outline"
  class="max-md:h-11 noscript:hidden"
  aria-busy={pending}
  disabled={!enabled}
  onclick={search}
>
  {#if pending}
    <LoaderCircle aria-hidden="true" class="animate-spin motion-reduce:animate-none" />
  {:else if status === "found"}
    <Check aria-hidden="true" />
  {:else}
    <Search aria-hidden="true" />
  {/if}
  Načíst z ARESu
</Button>
<p aria-live="polite" class={message ? "text-destructive basis-full text-sm" : "sr-only"}>
  {pending
    ? "Vyhledávám údaje v ARESu…"
    : status === "found"
      ? "Údaje z ARESu jsou načtené."
      : message}
</p>
