<script lang="ts">
  import { LoaderCircle } from "@lucide/svelte";
  import { Button, buttonVariants } from "@cinkbot/ui/button";
  import * as Dialog from "@cinkbot/ui/dialog";
  import * as Field from "@cinkbot/ui/field";
  import * as RadioGroup from "@cinkbot/ui/radio-group";
  import type { Choices, Review } from "./changes.ts";

  let {
    request,
    retry,
    onclose,
  }: {
    request: Promise<Review | null>;
    retry: () => void;
    onclose: (applied: boolean) => void;
  } = $props();
  const id = $props.id();
  let open = $state(true);
  let applied = false;
  const choices = $state<Choices>({});
  function accept(review: Review) {
    review.apply(choices);
    applied = true;
    open = false;
  }
</script>

<Dialog.Root
  bind:open
  onOpenChangeComplete={(visible) => {
    if (!visible) onclose(applied);
  }}
>
  <Dialog.Content
    mobileSheet
    class="max-h-[calc(100dvh-2rem)] overflow-y-auto wrap-anywhere"
    showCloseButton={false}
  >
    <Dialog.Header>
      <Dialog.Title>Porovnat změny</Dialog.Title>
      <Dialog.Description>
        Zkontrolujte novější údaje. Vaše úpravy ostatních polí zůstanou ve formuláři. Záznam uložíte
        až v dalším kroku.
      </Dialog.Description>
    </Dialog.Header>
    {#await request}
      <p role="status" class="flex items-center gap-2">
        <LoaderCircle class="size-4 animate-spin motion-reduce:animate-none" /> Načítám údaje…
      </p>
      {@render back()}
    {:then review}
      {#if review}
        <Field.Group class="min-w-0 gap-4">
          {#each review.differences as change (change.key)}
            <Field.Set class="min-w-0 gap-2">
              <Field.Legend variant="label">{change.label}</Field.Legend>
              <Field.Description class="whitespace-pre-line">
                Původně {change.original || "nevyplněno"}
              </Field.Description>
              {#if change.conflict}
                <RadioGroup.Root
                  aria-label={change.label}
                  class="min-w-0 gap-2"
                  value={choices[change.key] ?? ""}
                  onValueChange={(value) => (choices[change.key] = value)}
                >
                  {#each [{ key: "latest", title: "Aktuálně uložené", text: change.latest }, { key: "local", title: "Moje úprava", text: change.local }] as option}
                    {@const input = id + "-" + change.key + "-" + option.key}
                    <Field.Label for={input} class="min-w-0">
                      <Field.Field orientation="horizontal" class="min-w-0 gap-2">
                        <Field.Content class="min-w-0">
                          <Field.Title>{option.title}</Field.Title>
                          <Field.Description class="whitespace-pre-line">
                            {option.text || "Nevyplněno"}
                          </Field.Description>
                        </Field.Content>
                        <RadioGroup.Item id={input} value={option.key} />
                      </Field.Field>
                    </Field.Label>
                  {/each}
                </RadioGroup.Root>
              {:else}
                <p class="text-sm whitespace-pre-line">{change.latest || "Nevyplněno"}</p>
              {/if}
            </Field.Set>
          {:else}
            <p>Novější údaje se s vašimi úpravami nepřekrývají.</p>
          {/each}
        </Field.Group>
      {:else}
        <p role="alert">Stav archivace se změnil. Před další úpravou otevřete záznam znovu.</p>
      {/if}
      <Dialog.Footer>
        {@render back()}
        {#if review}
          <Button
            type="button"
            class="max-md:h-11"
            disabled={review.differences.some((change) => change.conflict && !choices[change.key])}
            onclick={() => accept(review)}
          >
            Použít ve formuláři
          </Button>
        {/if}
      </Dialog.Footer>
    {:catch}
      <p role="alert">Novější údaje se nepodařilo načíst. Vaše úpravy zůstaly ve formuláři.</p>
      <Dialog.Footer>
        {@render back()}
        <Button type="button" class="max-md:h-11" onclick={retry}>Zkusit znovu</Button>
      </Dialog.Footer>
    {/await}
  </Dialog.Content>
</Dialog.Root>
{#snippet back()}
  <Dialog.Close class={buttonVariants({ variant: "outline", class: "max-md:h-11" })}>
    Zpět
  </Dialog.Close>
{/snippet}
