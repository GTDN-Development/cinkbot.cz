<script lang="ts">
  import { tick, untrack } from "svelte";
  import { ChevronDown } from "@lucide/svelte";
  import * as DropdownMenu from "@cinkbot/ui/dropdown-menu";
  import * as Field from "@cinkbot/ui/field";
  import * as InputGroup from "@cinkbot/ui/input-group";
  import * as NativeSelect from "@cinkbot/ui/native-select";
  import { date } from "./format.ts";

  let {
    days,
    dueDate,
    error,
    onchange,
  }: {
    days: number | undefined;
    dueDate: string;
    error: string;
    onchange: (days: number | undefined) => void;
  } = $props();

  const terms = [
    { days: 0, label: "Dnes" },
    { days: 7, label: "Týden" },
    { days: 10, label: "10 dní" },
    { days: 14, label: "14 dní" },
    { days: 30, label: "Měsíc" },
  ];
  let custom = $state(untrack(() => !terms.some((term) => term.days === days)));
  let input = $state<HTMLInputElement | null>(null);
  let select = $state<HTMLSelectElement | null>(null);
  const description = $derived(
    error ? "invoice-due-error" : dueDate ? "invoice-due-date" : undefined
  );

  async function choose(value: string) {
    if (value === "custom") {
      custom = true;
      await tick();
      input?.focus();
      input?.select();
    } else {
      const wasCustom = custom;
      custom = false;
      onchange(Number(value));
      if (wasCustom) {
        await tick();
        select?.focus();
      }
    }
  }
</script>

<Field.Field class="min-w-0 gap-2" data-invalid={!!error}>
  <Field.Label for="invoice-term">Splatnost</Field.Label>
  {#if custom}
    <InputGroup.Root class="max-md:h-11">
      <InputGroup.Input
        id="invoice-term"
        bind:ref={input}
        type="number"
        inputmode="numeric"
        min={0}
        step={1}
        aria-label="Splatnost ve dnech"
        aria-invalid={!!error}
        aria-describedby={description}
        value={days ?? ""}
        oninput={(event) =>
          onchange(
            event.currentTarget.value === "" ? undefined : event.currentTarget.valueAsNumber
          )}
      />
      <InputGroup.Addon align="inline-end">
        <InputGroup.Text>
          {days === 1 ? "den" : days && days >= 2 && days <= 4 ? "dny" : "dní"}
        </InputGroup.Text>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger>
            {#snippet child({ props })}
              <InputGroup.Button
                {...props}
                variant="ghost"
                size="icon-xs"
                class="max-md:size-9"
                aria-label="Vybrat splatnost z nabídky"
              >
                <ChevronDown />
              </InputGroup.Button>
            {/snippet}
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="end" sideOffset={8} alignOffset={-4}>
            {#each terms as term (term.days)}
              <DropdownMenu.Item
                class="max-md:min-h-11"
                onSelect={() => void choose(String(term.days))}
              >
                {term.label}
              </DropdownMenu.Item>
            {/each}
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      </InputGroup.Addon>
    </InputGroup.Root>
  {:else}
    <NativeSelect.Root
      id="invoice-term"
      bind:ref={select}
      class="w-full max-md:[&_select]:h-11"
      bind:value={() => String(days), choose}
      aria-invalid={!!error}
      aria-describedby={description}
    >
      {#each terms as term (term.days)}
        <NativeSelect.Option value={String(term.days)}>{term.label}</NativeSelect.Option>
      {/each}
      <NativeSelect.Option value="custom">Jiná…</NativeSelect.Option>
    </NativeSelect.Root>
  {/if}
  {#if error}
    <Field.Error id="invoice-due-error">{error}</Field.Error>
  {:else if dueDate}
    <Field.Description id="invoice-due-date" aria-live="polite" class="text-[13px] tabular-nums">
      Vychází na <time datetime={dueDate} class="whitespace-nowrap">{date(dueDate)}</time>
    </Field.Description>
  {/if}
</Field.Field>
