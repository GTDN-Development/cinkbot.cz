<script lang="ts">
  import { invoicePrintColors, type InvoiceAppearance } from "@cinkbot/core/supplier";
  import { QrCode } from "@lucide/svelte";
  import { currentTemplates } from "./templates.ts";

  let {
    template,
    color,
    logo,
    stamp,
    qrPayment,
  }: {
    template: InvoiceAppearance["template"];
    color: InvoiceAppearance["color"];
    logo: string | null;
    stamp: string | null;
    qrPayment: boolean;
  } = $props();

  const current = $derived(template in currentTemplates);
  const classic = $derived(template === "classic-v2" || template === "classic-v3");
  const compact = $derived(template === "compact-v1" || template === "compact-v2");
  const totalRight = $derived(compact && qrPayment ? 86 : 111);
  const bold = $derived(template === "bold-v1" || template === "bold-v2");
  const classicLayout = { parties: 32, details: 64, items: 88, qr: [9, 119] };
  const compactLayout = { parties: 42, details: 26, items: 70, qr: [89, 124] };
  const layout = $derived(
    {
      "classic-v3": classicLayout,
      "compact-v2": compactLayout,
      "bold-v2": { parties: 49, details: 79, items: 100, qr: [90, 10] },
      "classic-v2": classicLayout,
      "compact-v1": compactLayout,
      "bold-v1": { parties: 55, details: 81, items: 101, qr: [89, 12] },
      "classic-v1": { parties: 32, details: 64, items: 83, qr: [9, 114] },
    }[template]
  );
  const ink = "#202020";
  const print = $derived(invoicePrintColors(template, color));
  const reversed = $derived(!current && print.legacy);
</script>

<div
  aria-hidden="true"
  class="grid w-16 shrink-0 grid-cols-1 place-items-center rounded-md bg-muted p-1.5 @min-[29rem]/panel:w-full @min-[29rem]/panel:p-3"
>
  <svg
    viewBox="0 0 120 170"
    class="w-full max-w-28 rounded-[3px] bg-white scheme-light shadow-sm ring-1 ring-black/5"
    style:color={print.legacy ? print.ink : ink}
    fill="currentColor"
    font-family="Arial, sans-serif"
    font-weight="700"
    focusable="false"
  >
    {#if template === "bold-v2"}
      {#if logo}
        <image href={logo} x="9" y="5" width="27" height="8" preserveAspectRatio="xMinYMid meet" />
      {/if}
      <g transform={logo ? "translate(9 19)" : "translate(9 13)"}>
        <text font-size="5" fill={ink}>Faktura 2026-001</text>
        <rect y="3" width="20" height="1.5" fill={ink} opacity=".6" />
        <text y="13" font-size="9" fill={print.ink}>12 500 Kč</text>
        <rect y="16" width="26" height="1.5" fill={ink} opacity=".45" />
      </g>
      <rect x="9" y="40" width="102" height="1.5" fill={print.rule} />
    {:else if bold}
      {#if reversed}
        <rect width="120" height="45" />
      {:else}
        <rect x="9" y="44" width="102" height="1.5" fill={print.rule} />
      {/if}
      {#if logo}
        <rect x="7" y="15" width="25" height="15" fill="white" rx="1" />
        <image href={logo} x="8" y="16" width="23" height="13" />
      {/if}
      <g transform={logo ? "translate(37 0)" : "translate(9 0)"} fill={reversed ? "white" : ink}>
        <text y="13" font-size="5">Faktura 2026-001</text>
        <rect y="20" width="20" height="1.5" opacity=".8" />
        <text y="30" font-size="7.5" fill={reversed ? "white" : print.ink}>12 500 Kč</text>
        <rect y="35" width="28" height="1.5" opacity=".8" />
      </g>
    {:else}
      {#if logo}
        <image
          href={logo}
          x={compact ? 82 : 9}
          y="8"
          width="29"
          height="12"
          preserveAspectRatio={compact ? "xMaxYMid meet" : "xMinYMid meet"}
        />
      {/if}
      {#if compact}
        <text x="9" y="16" font-size="6">Faktura <tspan fill={ink}>2026-001</tspan></text>
      {:else}
        <text x="111" text-anchor="end" y="17" font-size="7">Faktura 2026-001</text>
        {#if classic}
          <rect x="9" y="25" width="102" height="1.5" fill={print.rule} />
        {:else}
          <rect x="55" y="6" width="56" height="1.5" fill={print.rule} />
        {/if}
      {/if}
    {/if}

    <g transform={"translate(9 " + layout.parties + ")"}>
      {#each [0, 55] as x}
        <g transform={"translate(" + x + " 0)"}>
          {#if classic}<rect
              y="-1"
              width="1"
              height="4.5"
              fill={print.legacy ? print.rule : "#d7d7d7"}
            />{/if}
          <rect x={classic ? 3 : 0} width="17" height="2.5" />
          {#if compact}<rect y="4" width="47" height=".6" opacity=".3" />{/if}
          <path fill={ink} opacity=".7" d="M0 6h32v2H0z" />
          <path fill={ink} opacity=".34" d="M0 10h26v1.5H0zm0 4h31v1.5H0zm0 4h37v1.5H0z" />
          {#if current && x === 0}
            <path fill={ink} opacity=".55" d="M0 22h23v1.5H0zm26 0h14v1.5H26z" />
          {/if}
        </g>
      {/each}
    </g>

    {#if current && !compact}
      <path
        transform={"translate(9 " + (layout.details - 5) + ")"}
        d="M0 0h102m-102 21h102"
        stroke={ink}
        stroke-opacity=".22"
        stroke-width=".6"
      />
    {:else if classic && print.legacy}
      <rect x="9" y="59" width="102" height="22" opacity=".09" rx="1.5" />
    {/if}
    <g transform={"translate(9 " + layout.details + ")"} fill={ink}>
      {#each [0, 55] as x}
        <g transform={"translate(" + (x + (template === "classic-v2" ? 3 : 0)) + " 0)"}>
          <path opacity=".36" d="M0 0h14v1.5H0zm0 5h17v1.5H0z" />
          <path opacity=".8" d="M24 0h17v1.5H24zm3 5h14v1.5H27z" />
          {#if !compact}<path opacity=".4" d="M0 10h15v1.5H0zm26 0h15v1.5H26z" />{/if}
        </g>
      {/each}
    </g>

    <g transform={"translate(9 " + layout.items + ")"}>
      {#if template === "classic-v2" && print.legacy}<rect
          width="102"
          height="8"
          opacity=".065"
        />{/if}
      <path d="M2 3h16v1.8H2zm50 0h8v1.8H52zm15 0h10v1.8H67zm19 0h14v1.8H86z" />
      <rect
        y="7"
        width="102"
        height=".8"
        fill={compact || (current && print.legacy) ? print.rule : "#d7d7d7"}
      />
      {#each compact ? [32, 24, 39, 20, 33] : [32, 24] as width, index}
        <g
          transform={"translate(0 " + (index * (compact ? 5 : 8) + (compact ? 10 : 11)) + ")"}
          fill={ink}
        >
          <rect x="2" {width} height="1.5" opacity=".45" />
          <path d="M53 0h7v1.5h-7zm15 0h9v1.5h-9zm19 0h13v1.5H87z" opacity=".55" />
          <rect y={compact ? 3 : 4.5} width="102" height=".6" opacity=".18" />
        </g>
      {/each}
    </g>

    {#if compact}
      {#if current}
        <path d="M9 120h102" stroke={ink} opacity=".35" stroke-width=".6" />
      {:else}
        <rect x="9" y="107" width="102" height="13" fill="none" stroke={ink} stroke-opacity=".55" />
        <path d="M47 107v13m33 -13v13" stroke={ink} opacity=".45" stroke-width=".5" />
      {/if}
      {#each [13, 51, 84] as x}
        <g transform={"translate(" + x + " 110)"} fill={ink}>
          <rect width="13" height="1.4" opacity=".45" />
          <rect y="4" width="21" height="2" />
        </g>
      {/each}
      {#if reversed}
        <rect x={qrPayment ? 9 : 54} y="125" width={qrPayment ? 77 : 57} height="13" />
      {/if}
      <rect x={qrPayment ? 13 : 58} y="131" width="18" height="2" fill={reversed ? "white" : ink} />
      <text
        x={totalRight - 4}
        y="134"
        text-anchor="end"
        fill={reversed ? "white" : print.ink}
        font-size="6"
      >
        12 500 Kč
      </text>
    {:else if template === "bold-v2"}
      <rect x="60" y="128" width="51" height="1" fill={print.legacy ? print.rule : "#d7d7d7"} />
      <rect x="60" y="133" width="15" height="1.5" opacity=".8" />
      <text x="111" y="135" text-anchor="end" font-size="6">12 500 Kč</text>
    {:else if !bold}
      <rect x="89" y={classic ? 120 : 115} width="22" height="2" opacity=".65" />
      <text x="111" y={classic ? 132 : 127} text-anchor="end" font-size="9" fill={print.ink}>
        12 500 Kč
      </text>
    {/if}

    {#if qrPayment}
      {#if template === "bold-v1"}<rect x="87" y="10" width="25" height="25" fill="white" />{/if}
      <QrCode x={layout.qr[0]} y={layout.qr[1]} size={21} color={ink} />
    {/if}
    {#if stamp}
      <image
        href={stamp}
        x={totalRight - 27}
        y={compact ? 141 : 137}
        width="27"
        height="12"
        preserveAspectRatio="xMaxYMid meet"
      />
    {/if}
    {#if current}
      <path fill={ink} opacity=".4" d="M9 150h23v1.5H9zm0 10h39v1.5H9z" />
    {:else}
      <path fill={ink} opacity=".28" d="M9 160h39v1.5H9zm77 0h25v1.5H86z" />
    {/if}
  </svg>
</div>
