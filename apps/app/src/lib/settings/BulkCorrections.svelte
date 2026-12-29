<script lang="ts">
  import type { SupplierSettings } from "@cinkbot/core/supplier";
  import CorrectionDialog from "../invoices/CorrectionDialog.svelte";
  let {
    settings,
    slug,
    disabled,
  }: { settings: SupplierSettings; slug: string; disabled: boolean } = $props();
</script>

<section
  id="opravy"
  tabindex="-1"
  data-settings-section
  class="flex flex-wrap items-center justify-between gap-4 border-t pt-7 noscript:hidden"
>
  <div class="min-w-52 flex-1">
    <h2 class="text-base font-semibold">Opravy vystavených faktur</h2>
    <p class="mt-1 text-[13px] text-muted-foreground">
      {disabled
        ? "Nejdřív uložte nebo zrušte změny profilu."
        : "Údaje dodavatele na starších fakturách se nezmění automaticky."}
    </p>
  </div>
  <CorrectionDialog party={settings} {slug} {disabled} />
</section>
