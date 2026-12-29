<script lang="ts">
  import * as AlertDialog from "@cinkbot/ui/alert-dialog";
  import { Button } from "@cinkbot/ui/button";

  let {
    open = $bindable(),
    recipient,
    immediate,
    onconfirm,
  }: {
    open: boolean;
    recipient: string;
    immediate: boolean;
    onconfirm: () => void;
  } = $props();
</script>

<AlertDialog.Root bind:open>
  <AlertDialog.Content class="max-h-[calc(100dvh-2rem)] overflow-y-auto">
    <AlertDialog.Header>
      <AlertDialog.Title>
        {immediate ? "Vystavit a odeslat fakturu hned?" : "Změnit příjemce faktur?"}
      </AlertDialog.Title>
      <AlertDialog.Description class="wrap-anywhere">
        {immediate ? "PDF pošleme hned na" : "Další PDF pošleme na"}
        <strong class="text-foreground">{recipient}</strong>. Při každém dalším vystavení použijeme
        aktuální e-mail z kontaktu.
      </AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel class="max-md:h-11">Zrušit</AlertDialog.Cancel>
      <Button
        class="max-md:h-11"
        onclick={() => {
          open = false;
          onconfirm();
        }}
      >
        {immediate ? "Vystavit a odeslat" : "Uložit nového příjemce"}
      </Button>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
