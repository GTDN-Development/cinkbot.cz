<script lang="ts">
  import { enhance, type SubmitFunction } from "$app/forms";
  import { LoaderCircle, MailX, UserMinus } from "@lucide/svelte";
  import { onMount } from "svelte";
  import * as AlertDialog from "@cinkbot/ui/alert-dialog";
  import { Button, buttonVariants } from "@cinkbot/ui/button";

  let {
    action,
    organizationId,
    targetId,
    email,
    submit,
    pending,
  }: {
    action: "removeMember" | "cancelInvitation";
    organizationId: string;
    targetId: string;
    email: string;
    submit: SubmitFunction;
    pending: string;
  } = $props();

  const formId = $props.id();
  const removing = $derived(action === "removeMember");
  const label = $derived(removing ? "Odebrat přístup" : "Zrušit pozvánku");
  const description = $derived(
    removing
      ? `Uživatel s e-mailem ${email} ztratí přístup k tomuto profilu. Později ho můžete pozvat znovu.`
      : `Odkaz na pozvánku pro ${email} přestane fungovat.`
  );
  let mounted = $state(false);
  let open = $state(false);
  onMount(() => {
    mounted = true;
  });
</script>

<form
  id={formId}
  method="POST"
  action={"?/" + action}
  use:enhance={submit}
  onsubmit={() => (open = false)}
>
  <input type="hidden" name="organizationId" value={organizationId} />
  <input type="hidden" name={removing ? "memberId" : "invitationId"} value={targetId} />
  {#if mounted}
    <AlertDialog.Root bind:open>
      <AlertDialog.Trigger
        type="button"
        disabled={!!pending}
        aria-busy={pending === targetId}
        aria-label={label}
        title={label}
        class={buttonVariants({
          variant: "ghost",
          size: removing ? "icon" : "sm",
          class: removing ? "text-destructive max-md:size-11" : "text-destructive max-md:h-11",
        })}
      >
        {#if pending === targetId}
          <LoaderCircle class="absolute animate-spin motion-reduce:animate-none" />
          {#if !removing}<span class="invisible">{label}</span>{/if}
        {:else if removing}<UserMinus />{:else}{label}{/if}
      </AlertDialog.Trigger>
      <AlertDialog.Content class="max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto">
        <AlertDialog.Header>
          <AlertDialog.Media class="bg-destructive/10 text-destructive">
            {#if removing}<UserMinus />{:else}<MailX />{/if}
          </AlertDialog.Media>
          <AlertDialog.Title>{label}?</AlertDialog.Title>
          <AlertDialog.Description class="wrap-anywhere">{description}</AlertDialog.Description>
        </AlertDialog.Header>
        <AlertDialog.Footer>
          <AlertDialog.Cancel type="button" class="max-md:h-11">Zpět</AlertDialog.Cancel>
          <AlertDialog.Action type="submit" form={formId} variant="destructive" class="max-md:h-11">
            {label}
          </AlertDialog.Action>
        </AlertDialog.Footer>
      </AlertDialog.Content>
    </AlertDialog.Root>
  {:else}
    <details>
      <summary
        class={buttonVariants({
          variant: "ghost",
          size: "sm",
          class: "text-destructive max-md:h-11",
        })}
      >
        {label}
      </summary>
      <p class="my-2 max-w-xs wrap-anywhere">{description}</p>
      <Button type="submit" variant="destructive" class="max-md:h-11">{label}</Button>
    </details>
  {/if}
</form>
