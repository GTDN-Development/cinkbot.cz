<script lang="ts">
  import { CalendarIcon } from "@lucide/svelte";
  import { CalendarDate, parseDate, type DateValue } from "@internationalized/date";
  import * as InputGroup from "@cinkbot/ui/input-group";
  import * as Popover from "@cinkbot/ui/popover";

  let {
    id,
    label,
    value = $bindable(""),
    invalid = false,
    describedBy,
    max,
    disabled = false,
  }: {
    id: string;
    label: string;
    value: string;
    invalid?: boolean;
    describedBy?: string;
    max?: string;
    disabled?: boolean;
  } = $props();

  let open = $state(false);
  let anchor = $state<HTMLDivElement | null>(null);
  let side = $state<"top" | "bottom">("bottom");
  let calendar = $state<HTMLElement | null>(null);
  let typing = $state<{ text: string; value: string }>();
  const selected = $derived.by(() => {
    if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return undefined;
    try {
      return parseDate(value);
    } catch {
      return undefined;
    }
  });
  const display = $derived(
    typing?.value === value
      ? typing.text
      : selected
        ? selected.day + ". " + selected.month + ". " + selected.year
        : value
  );

  // Keep the text under the cursor while typing. Incomplete dates stay invalid
  // in the parent form so an earlier valid date cannot accidentally be saved.
  function edit(text: string) {
    const raw = text.trim();
    const parts = /^(\d{1,2})\s*\.\s*(\d{1,2})\s*\.\s*(\d{4})$/.exec(raw);
    const next = parts
      ? [parts[3], parts[2].padStart(2, "0"), parts[1].padStart(2, "0")].join("-")
      : raw;
    typing = { text, value: next };
    value = next;
  }

  function setOpen(next: boolean) {
    // The pending text fits almost anywhere. Pick a side for the full calendar
    // before the asynchronous grid arrives and the popover locks its height.
    if (next && anchor) {
      const { top, bottom } = anchor.getBoundingClientRect();
      const viewport = window.visualViewport;
      const start = viewport?.offsetTop ?? 0;
      const end = start + (viewport?.height ?? window.innerHeight);
      side = top - start > end - bottom ? "top" : "bottom";
    }
    open = next;
  }

  function pick(day: DateValue | undefined) {
    typing = undefined;
    if (day) value = day.toString();
    open = false;
  }

  // The popover handles Escape and focus while the calendar chunk loads.
  // Focus the day only after the grid mounts, never after dismissal.
  $effect(() => {
    if (!open || !calendar) return;
    const frame = requestAnimationFrame(() => {
      const day = calendar?.querySelector<HTMLElement>('[data-bits-day][tabindex="0"]');
      if (!day) return;
      day.focus({ preventScroll: true });
      // Short windows can still clip the last week. Scroll only the popup.
      const panel = day.closest<HTMLElement>("[data-popover-content]");
      if (panel) {
        const hidden = day.getBoundingClientRect().bottom - panel.getBoundingClientRect().bottom;
        if (hidden > 0) panel.scrollTop += Math.ceil(hidden) + 4;
      }
    });
    return () => cancelAnimationFrame(frame);
  });
</script>

<InputGroup.Root bind:ref={anchor} class="max-md:h-11">
  <InputGroup.Input
    {id}
    {disabled}
    aria-label={label}
    aria-invalid={invalid}
    aria-describedby={describedBy}
    placeholder="D. M. RRRR"
    autocomplete="off"
    maxlength={16}
    bind:value={() => display, edit}
    onblur={() => {
      if (selected || !value) typing = undefined;
    }}
    onkeydown={(event) => {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setOpen(true);
      }
    }}
  />
  <InputGroup.Addon align="inline-end">
    <Popover.Root {open} onOpenChange={setOpen}>
      <Popover.Trigger {disabled}>
        {#snippet child({ props })}
          <InputGroup.Button
            {...props}
            variant="ghost"
            size="icon-xs"
            class="max-md:size-9"
            aria-label={"Vybrat " + label.toLowerCase()}
          >
            <CalendarIcon />
          </InputGroup.Button>
        {/snippet}
      </Popover.Trigger>
      <Popover.Content
        {side}
        aria-label={label}
        class="max-h-(--bits-popover-content-available-height) w-auto overflow-y-auto p-0 data-open:has-[[data-pending]]:[animation-delay:150ms] data-open:has-[[data-pending]]:[animation-fill-mode:backwards]"
        align="end"
        alignOffset={-8}
        sideOffset={10}
        collisionPadding={8}
      >
        {#await import("@cinkbot/ui/calendar")}
          <p data-pending role="status" class="p-3 text-muted-foreground">Načítám kalendář…</p>
        {:then { Calendar }}
          <Calendar
            bind:ref={calendar}
            type="single"
            preventDeselect
            locale="cs-CZ"
            weekStartsOn={1}
            calendarLabel={label}
            value={selected}
            onValueChange={pick}
            minValue={new CalendarDate(1000, 1, 1)}
            maxValue={max ? parseDate(max) : undefined}
            class="max-md:[--cell-size:min(2.5rem,calc((100vw-3rem)/7))]"
          />
        {:catch}
          <div class="grid w-60 gap-2 p-3">
            <p role="alert">Kalendář se nepodařilo načíst. Datum můžete zadat ručně.</p>
            <Popover.Close class="min-h-11 rounded-md border font-medium hover:bg-muted">
              Zavřít
            </Popover.Close>
          </div>
        {/await}
      </Popover.Content>
    </Popover.Root>
  </InputGroup.Addon>
</InputGroup.Root>
