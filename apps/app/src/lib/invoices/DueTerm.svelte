<script lang="ts">
  import { ChevronDown } from "@lucide/svelte";
  import * as DropdownMenu from "@cinkbot/ui/dropdown-menu";
  import * as Field from "@cinkbot/ui/field";
  import * as InputGroup from "@cinkbot/ui/input-group";
  import { date } from "./format.ts";

  let {
    days,
    dueDate,
    error,
    max,
    onchange,
  }: {
    days: number | undefined;
    dueDate: string;
    error: string;
    max?: number;
    onchange: (days: number | undefined) => void;
  } = $props();

  const description = $derived(
    error ? "invoice-due-error" : dueDate ? "invoice-due-date" : undefined
  );
</script>

<Field.Field class="min-w-0 gap-2" data-invalid={!!error}>
  <Field.Label for="invoice-term">Splatnost</Field.Label>
  <InputGroup.Root class="max-md:h-11">
    <InputGroup.Input
      id="invoice-term"
      type="number"
      inputmode="numeric"
      class="[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
      min={0}
      {max}
      step={1}
      aria-label="Splatnost ve dnech"
      aria-invalid={!!error}
      aria-describedby={description}
      value={days ?? ""}
      onfocus={(event) => event.currentTarget.select()}
      oninput={(event) =>
        onchange(event.currentTarget.value === "" ? undefined : event.currentTarget.valueAsNumber)}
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
              size="icon-xs"
              class="max-md:size-9"
              aria-label="Vybrat splatnost z nabídky"
              title="Vybrat splatnost z nabídky"
            >
              <ChevronDown />
            </InputGroup.Button>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content
          align="end"
          sideOffset={8}
          alignOffset={-4}
          class="min-w-44 outline-none"
        >
          <DropdownMenu.RadioGroup
            value={String(days)}
            onValueChange={(value) => onchange(Number(value))}
          >
            {#each [0, 7, 10, 14, 30] as term}
              <DropdownMenu.RadioItem
                value={String(term)}
                closeOnSelect
                class="min-h-9 max-md:min-h-11"
              >
                {term === 0 ? "V den vystavení" : term + " dní"}
              </DropdownMenu.RadioItem>
            {/each}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </InputGroup.Addon>
  </InputGroup.Root>
  {#if error}
    <Field.Error id="invoice-due-error">{error}</Field.Error>
  {:else if dueDate}
    <Field.Description id="invoice-due-date" aria-live="polite" class="text-[13px] tabular-nums">
      Vychází na <time datetime={dueDate} class="whitespace-nowrap">{date(dueDate)}</time>
    </Field.Description>
  {/if}
</Field.Field>
