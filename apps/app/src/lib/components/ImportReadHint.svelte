<script lang="ts">
  import { importReads, type ImportRead } from "../import-access.ts";

  let {
    missing,
    mcp,
    profileRead,
  }: {
    missing: ImportRead[];
    mcp: boolean;
    profileRead: boolean;
  } = $props();
</script>

<p class="font-medium">
  {#if missing.length === 1 && missing[0] === "dashboard:read"}
    Chybí jen souhrnný přehled. Faktury i jednotlivé úhrady lze zkontrolovat.
  {:else}
    Pro kontrolu importu chybí čtení {missing.map((scope) => importReads[scope].name).join(", ")}.
  {/if}
</p>
<details class="mt-1 min-w-0 wrap-anywhere">
  <summary class="cursor-pointer rounded-sm underline-offset-4 hover:underline">
    Co umožní doplněná oprávnění?
  </summary>
  <ul class="mt-2 grid gap-2">
    {#each missing as scope (scope)}
      <li>
        {importReads[scope].check}
        {#if mcp}
          <code class="block text-xs text-muted-foreground">{importReads[scope].tools}</code>
        {/if}
      </li>
    {/each}
  </ul>
  {#if mcp && !profileRead}
    <p class="mt-2 text-muted-foreground">
      Čtení fakturačního profilu (<code class="text-xs">read_billing_profile</code>) může vlastník
      povolit zvlášť. K importu ho nepotřebujete.
    </p>
  {/if}
</details>
