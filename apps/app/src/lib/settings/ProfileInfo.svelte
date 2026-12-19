<script lang="ts">
  import { Button } from "@cinkbot/ui/button";
  import * as Item from "@cinkbot/ui/item";
  import { Badge } from "@cinkbot/ui/badge";
  import { directoryAccess, roles } from "../roles.ts";
  import { viewHref, labels } from "../navigation.ts";
  import type { WorkspaceData } from "../workspace.ts";

  let { data }: { data: WorkspaceData } = $props();
  const profile = $derived(data.profile);
</script>

<section class="grid gap-5">
  <div>
    <h2 class="text-lg font-semibold tracking-tight">
      {data.view === "account" ? "Osobní účet" : "Váš přístup"}
    </h2>
    <p class="text-sm text-muted-foreground">
      {data.view === "account"
        ? "Jedno přihlášení pro všechny vaše fakturační profily."
        : "O změnu role požádejte vlastníka profilu " + profile.name + "."}
    </p>
  </div>
  <Item.Root variant="outline">
    <Item.Content class="min-w-0">
      <Item.Title>{data.user?.name}</Item.Title><Item.Description class="line-clamp-none">
        {data.user?.email}
      </Item.Description>
    </Item.Content>
    <Badge variant="secondary">{roles[profile.role]}</Badge>
  </Item.Root>
  {#if data.view === "team"}
    <p>{directoryAccess[profile.role]}</p>
    <div class="flex flex-wrap gap-2">
      <Button href={viewHref(profile.slug, "customers")} class="max-md:h-11">
        {labels.customers}
      </Button>
      <Button href={viewHref(profile.slug, "catalog")} variant="outline" class="max-md:h-11">
        {labels.catalog}
      </Button>
    </div>
  {/if}
</section>
