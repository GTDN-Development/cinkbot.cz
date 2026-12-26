<script lang="ts">
  import { CircleCheck } from "@lucide/svelte";
  import * as Card from "@cinkbot/ui/card";
  import type { CustomerRankings } from "@cinkbot/core/dashboard";
  import CustomerBars from "../dashboard/CustomerBars.svelte";

  let { data, slug }: { data: CustomerRankings; slug: string } = $props();
</script>

{#if data.invoiced.length || data.outstanding.length}
  <div class="mt-6 grid min-w-0 gap-4 md:grid-cols-2">
    {#each ["invoiced", "outstanding"] as kind}
      {@const outstanding = kind === "outstanding"}
      {@const rows = outstanding ? data.outstanding : data.invoiced}
      <Card.Root
        size="sm"
        role="region"
        aria-labelledby={"customers-" + kind}
        class="min-w-0 gap-4 sm:[--card-spacing:--spacing(5)]!"
      >
        <Card.Header>
          <Card.Title>
            <h2 id={"customers-" + kind} class="text-base font-semibold">
              {outstanding ? "Nejvyšší pohledávky" : "Nejvyšší obrat"}
            </h2>
          </Card.Title>
          <Card.Description class="text-[13px]">
            {outstanding ? "Včetně faktur po splatnosti" : "Po odečtení dobropisů"} · za celou dobu
          </Card.Description>
        </Card.Header>
        <Card.Content>
          {#if rows.length}
            <CustomerBars {rows} {slug} {outstanding} />
          {:else if outstanding}
            <p class="flex items-center gap-2 text-muted-foreground">
              <CircleCheck class="size-4 shrink-0" />
              U těchto kontaktů je vše uhrazeno.
            </p>
          {:else}
            <p class="text-muted-foreground">Žádný kontakt nemá kladný obrat.</p>
          {/if}
        </Card.Content>
      </Card.Root>
    {/each}
  </div>
{/if}
