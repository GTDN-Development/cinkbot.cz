import { expect, it, vi } from "vitest";
import { renderSVG } from "uqr";
import { copySupplier, calculateDraftTotals } from "@cinkbot/core/invoice";
import { defaultSupplierSettings, defaultAppearance } from "@cinkbot/core/supplier";
import * as logos from "@cinkbot/core/logos";
import {
  convertInvoice,
  createInvoiceConverter,
  renderInvoiceHtml,
  type InvoiceDocument,
} from "../src/index.ts";

const current = ["classic-v3", "compact-v2", "bold-v2"] as const;
const archived = ["classic-v1", "classic-v2", "bold-v1", "compact-v1"] as const;
const templates = [...current, ...archived] as const;

const stampPng =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

function issued(): InvoiceDocument {
  const organizationId = "test";
  const supplier = copySupplier(organizationId, {
    ...defaultSupplierSettings(organizationId, "Example"),
    vatStatus: "payer",
    dic: "CZ00123456",
    bankAccount: "123457/0710",
  });
  const items = [
    {
      id: crypto.randomUUID(),
      sourceId: null,
      sourceVersion: null,
      name: "Test </td><script>alert(1)</script>",
      description: "",
      quantity: "1",
      unit: "ks",
      priceHalere: 10_000,
      vatRate: 21,
    },
  ];
  return {
    number: "2026-001",
    symbol: "2026001",
    totals: calculateDraftTotals(items),
    invoice: {
      organizationId,
      appearance: { ...defaultAppearance },
      supplier,
      customer: null,
      issueDate: "2026-01-02",
      dueDate: "2026-01-16",
      taxDate: "2026-01-02",
      paymentMethod: "bank",
      items,
      note: "",
      orderNumber: "",
    },
  };
}

it("starts both revision image reads before waiting and never renders a partial PDF", async () => {
  const doc = issued();
  doc.invoice.appearance = {
    ...defaultAppearance,
    logoId: "a".repeat(64),
    stampId: "b".repeat(64),
  };
  const read = vi
    .spyOn(logos, "loadLogo")
    .mockRejectedValueOnce(new logos.LogoError("storage"))
    .mockResolvedValueOnce(Buffer.from(stampPng, "base64"));
  const render = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected request"));
  try {
    await expect(convertInvoice(doc)).rejects.toMatchObject({ code: "storage" });
    expect(read).toHaveBeenCalledTimes(2);
    expect(render).not.toHaveBeenCalled();
  } finally {
    read.mockRestore();
    render.mockRestore();
  }
});

it("reuses images only for the same profile and digest within one export", async () => {
  const doc = issued();
  const logoId = "a".repeat(64);
  const stampId = "b".repeat(64);
  const replacement = "c".repeat(64);
  doc.invoice.appearance = { ...defaultAppearance, logoId, stampId };
  const controller = new AbortController();
  const convert = createInvoiceConverter(controller.signal);
  const read = vi.spyOn(logos, "loadLogo").mockResolvedValue(Buffer.from(stampPng, "base64"));
  const render = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(
      async () => new Response("test", { headers: { "content-type": "application/pdf" } })
    );
  try {
    await convert(doc);
    await convert(doc);
    expect(read).toHaveBeenCalledTimes(2);
    doc.invoice.appearance.logoId = replacement;
    read.mockRejectedValueOnce(new logos.LogoError("storage"));
    await expect(convert(doc)).rejects.toMatchObject({ code: "storage" });
    expect(render).toHaveBeenCalledTimes(2);
    await convert(doc);
    doc.invoice.organizationId = "other";
    await convert(doc);
    await createInvoiceConverter()(doc);
    expect(read.mock.calls.map(([org, id]) => [org, id])).toEqual([
      ["test", logoId],
      ["test", stampId],
      ["test", replacement],
      ["test", replacement],
      ["other", replacement],
      ["other", stampId],
      ["other", replacement],
      ["other", stampId],
    ]);
    controller.abort();
    await expect(convert(doc)).rejects.toBe(controller.signal.reason);
    expect(render).toHaveBeenCalledTimes(5);
  } finally {
    read.mockRestore();
    render.mockRestore();
  }
});

it("passes export cancellation to both revision images and stops before PDF conversion", async () => {
  const doc = issued();
  const logoId = "a".repeat(64);
  const stampId = "b".repeat(64);
  doc.invoice.appearance = { ...defaultAppearance, logoId, stampId };
  const controller = new AbortController();
  const reason = new DOMException("Export timed out", "TimeoutError");
  const read = vi
    .spyOn(logos, "loadLogo")
    .mockResolvedValueOnce(Buffer.from(stampPng, "base64"))
    .mockImplementationOnce(async () => {
      controller.abort(reason);
      throw reason;
    });
  const render = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected request"));
  try {
    const convert = () => convertInvoice(doc, undefined, controller.signal);
    await expect(convert()).rejects.toBe(reason);
    await expect(convert()).rejects.toBe(reason);
    expect(read.mock.calls).toEqual([
      ["test", logoId, controller.signal],
      ["test", stampId, controller.signal],
    ]);
    expect(render).not.toHaveBeenCalled();
  } finally {
    read.mockRestore();
    render.mockRestore();
  }
});

it.each(templates)(
  "limits fruit colors to the rule and amount without restyling saved %s invoices",
  async (template) => {
    const doc = issued();
    for (const [color, rule, ink] of [
      ["fruit-lime", "#578900", "#3c6300"],
      ["fruit-mono", "#000000", "#000000"],
    ] as const) {
      doc.invoice.appearance = { ...defaultAppearance, template, color };
      const html = await renderInvoiceHtml(doc);
      expect(html).toContain(`--rule:${rule};--amount:${ink}`);
      expect(html).toContain("color: var(--amount)");
      expect(html).toContain("border-bottom-color: var(--rule)");
      expect(html).not.toContain("#bcf92f");
    }
    doc.invoice.appearance = { ...defaultAppearance, template, color: "orange" };
    const old = await renderInvoiceHtml(doc);
    const accent = current.some((id) => template === id)
      ? "#ea580c"
      : "color-mix(in srgb, #ea580c 78%, black)";
    expect(old).toContain("--accent: " + accent);
    expect(old).not.toContain("--amount");
    expect(old).not.toContain("--rule");
  }
);

it("renders an escaped intro above the first line in every template", async () => {
  const doc = issued();
  doc.invoice.intro = "Školení <týmu>";
  for (const appearance of [
    undefined,
    ...templates.map((template) => ({ ...defaultAppearance, template })),
  ]) {
    const html = await renderInvoiceHtml({ ...doc, invoice: { ...doc.invoice, appearance } });
    expect(html).toContain("Školení &lt;týmu");
    expect(html.indexOf("Školení")).toBeLessThan(html.indexOf("<table"));
    expect(html).not.toContain("<týmu>");
  }
});

it("puts the transfer code next to the total in classic and at the top in bold", async () => {
  const doc = issued();
  const classic = await renderInvoiceHtml(doc);
  const payment = 'alt="QR platba"';
  expect(classic).toContain(payment);
  expect(classic.indexOf(payment)).toBeGreaterThan(classic.indexOf("</table>"));
  expect(classic).toContain("121,00\u00a0Kč");
  expect(classic).toContain("21,00\u00a0Kč");
  expect(classic).not.toContain("<script>");
  expect(classic).toContain("&lt;script");
  doc.invoice.appearance = { template: "bold-v1", color: "forest", qrPayment: true };
  doc.invoice.bankAccountOverride = "19-2000145399/0800";
  const bold = await renderInvoiceHtml(doc);
  expect(bold).toContain(payment);
  expect(bold.indexOf(payment)).toBeLessThan(bold.indexOf("</header>"));
  expect(bold).toContain("#1e4d3b");
  // Use the amount including VAT and the invoice's selected account, even if the
  // supplier snapshot has a different default account.
  const svg = renderSVG("SPD*1.0*ACC:CZ6508000000192000145399*AM:121.00*CC:CZK*X-VS:2026001", {
    ecc: "M",
    boostEcc: false,
    border: 4,
  });
  expect(bold).toContain(encodeURIComponent(svg));
});

it.each(templates)(
  "never includes a payment QR for previews, legacy invoices or ineligible transfers with %s",
  async (template) => {
    const doc = issued();
    doc.invoice.appearance = { ...defaultAppearance, template };
    const draft = { ...doc, number: null, symbol: null };
    const cashSample = await renderInvoiceHtml({
      ...draft,
      sample: true,
      invoice: { ...draft.invoice, paymentMethod: "cash" },
    });
    expect(cashSample).not.toMatch(/<figure>|QR platba|Až po vystavení/);
    for (const preview of [draft, { ...draft, sample: true }]) {
      const html = await renderInvoiceHtml(preview);
      expect(html).toContain("NÁHLED");
      expect(html).toContain("Až po vystavení");
      expect(html).not.toContain('<img src="data:image/svg+xml');
    }
    for (const change of [
      { appearance: undefined },
      { appearance: { ...defaultAppearance, template, qrPayment: false } },
      { paymentMethod: "cash" as const },
      { bankAccountOverride: "123458/0710" },
    ]) {
      const html = await renderInvoiceHtml({ ...doc, invoice: { ...doc.invoice, ...change } });
      expect(html).not.toContain("<figure>");
    }
    const legacy = await renderInvoiceHtml({
      ...doc,
      invoice: { ...doc.invoice, appearance: undefined },
    });
    expect(legacy).toContain("121\u00a0Kč");
    expect(legacy).not.toContain("121,00\u00a0Kč");
  }
);

it("keeps the logo in the header and the stamp with the final total in every template", async () => {
  const doc = issued();
  doc.logoPng =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+X2NDWQAAAABJRU5ErkJggg==";
  const logo = "data:image/png;base64," + doc.logoPng;
  const stamp = "data:image/png;base64," + stampPng;
  for (const template of templates) {
    doc.invoice.appearance = { ...defaultAppearance, template };
    expect(await renderInvoiceHtml(doc)).not.toContain('alt="Razítko a podpis"');
    const html = await renderInvoiceHtml({ ...doc, stampPng });
    expect(html.slice(html.indexOf("<header"), html.indexOf("</header>"))).toContain(logo);
    expect(html).toContain('alt="QR platba"');
    expect(html.indexOf(stamp)).toBeGreaterThan(html.lastIndexOf("Celkem k úhradě"));
    expect(html.indexOf(stamp)).toBe(html.lastIndexOf(stamp));
    const draft = await renderInvoiceHtml({ ...doc, stampPng, logoPng: undefined, number: null });
    expect(draft).toContain(stamp);
    expect(draft).not.toContain(logo);
  }
  doc.invoice.appearance = undefined;
  const legacy = await renderInvoiceHtml({ ...doc, stampPng });
  expect(legacy).not.toContain(logo);
  expect(legacy).not.toContain(stamp);
});

it("previews edits under the issued number without enabling a payment", async () => {
  const doc = issued();
  for (const appearance of [
    undefined,
    ...templates.map((template) => ({ ...defaultAppearance, template })),
  ]) {
    const html = await renderInvoiceHtml({
      ...doc,
      invoice: { ...doc.invoice, appearance },
      preview: true,
    });
    expect(html).toContain("2026-001");
    expect(html).toContain("NÁHLED");
    expect(html).toContain("Náhled změn");
    expect(html).not.toContain('alt="QR platba"');
    expect(html).not.toContain("Koncept faktury");
  }
});

it.each(templates)(
  "prints signed credit differences and no payment request with %s",
  async (template) => {
    const doc = issued();
    doc.invoice.appearance = { ...defaultAppearance, template, qrPayment: true };
    const item = doc.invoice.items[0];
    item.priceHalere = 2;
    doc.invoice.credit = {
      originalId: crypto.randomUUID(),
      originalNumber: "2025-009",
      originalVersion: 3,
      reason: "Vráceno <script> & zrušeno",
      lines: [{ id: item.id, netHalere: 2, vatHalere: 1, grossHalere: 3 }],
    };
    doc.totals = { netHalere: -2, vatHalere: -1, grossHalere: -3 };
    const html = await renderInvoiceHtml({ ...doc, stampPng });
    expect(html).toContain('alt="Razítko a podpis"');
    expect(html).toContain("Opravný daňový doklad");
    expect(html).toContain("Dobropis");
    expect(html).toContain("2026-001");
    expect(html).toContain("2025-009");
    expect(html).toContain("Datum opravy (DUZP)");
    expect(html).toContain("Důvod opravy");
    expect(html).toContain("Vráceno &lt;script");
    expect(html).not.toContain("<script>");
    expect(html).toContain("-0,02\u00a0Kč");
    expect(html).toContain("-0,01\u00a0Kč");
    expect(html).toContain("-0,03\u00a0Kč");
    expect(html).not.toMatch(/<figure>|QR platba|k úhradě|[Ss]platnost|Způsob úhrady/);
    expect(html).not.toMatch(/123457|2026001|Bankovní účet|Variabilní symbol/);

    doc.invoice.supplier.fields.vatStatus = "nonpayer";
    item.vatRate = 0;
    doc.invoice.credit.lines[0] = { id: item.id, netHalere: 2, vatHalere: 0, grossHalere: 2 };
    doc.totals = { netHalere: -2, vatHalere: 0, grossHalere: -2 };
    const cancellation = await renderInvoiceHtml(doc);
    expect(cancellation).toContain("Storno faktura");
    expect(cancellation).toContain("-0,02\u00a0Kč");
    expect(cancellation).not.toMatch(/daňový doklad|DUZP|Sazba DPH|<figure>|k úhradě/);
  }
);

it.each(templates)(
  "prints the saved transfer and full signed lines with print CSS in %s",
  async (template) => {
    const doc = issued();
    doc.invoice.appearance = { ...defaultAppearance, template };
    doc.invoice.items.push({
      ...doc.invoice.items[0],
      id: crypto.randomUUID(),
      name: "Zaokrouhlení",
      priceHalere: -44,
      vatRate: 0,
    });
    doc.totals = calculateDraftTotals(doc.invoice.items);
    const html = await renderInvoiceHtml(doc);
    expect(html).toContain("@page");
    expect(html).toContain("size: A4");
    expect(html).toContain("123457/0710");
    expect(html).toContain("2026001");
    expect(html).toContain("Zaokrouhlení");
    expect(html).toContain("-0,44\u00a0Kč");
    expect(html).toContain("120,56\u00a0Kč");
    const cash = await renderInvoiceHtml({
      ...doc,
      invoice: { ...doc.invoice, paymentMethod: "cash" },
    });
    expect(cash).toContain("Hotově");
    expect(cash).not.toMatch(/123457|2026001|Bankovní účet|Variabilní symbol|QR platba/);
  }
);

it("keeps the previous classic layout and puts the transfer strip below items only in compact", async () => {
  const doc = issued();
  const classic = await renderInvoiceHtml(doc);
  expect(classic).toContain("identifiers");
  expect(classic.indexOf("Bankovní účet")).toBeLessThan(classic.indexOf("<table"));
  const old = await renderInvoiceHtml({
    ...doc,
    invoice: { ...doc.invoice, appearance: { ...defaultAppearance, template: "classic-v1" } },
  });
  expect(old).not.toContain("identifiers");
  const compact = await renderInvoiceHtml({
    ...doc,
    invoice: { ...doc.invoice, appearance: { ...defaultAppearance, template: "compact-v1" } },
  });
  expect(compact.indexOf("Bankovní účet")).toBeGreaterThan(compact.lastIndexOf("</table>"));
  expect(compact.indexOf("Datum vystavení")).toBeLessThan(compact.indexOf("Dodavatel"));
});

it("prints optional supplier contacts once, alongside the supplier in new templates only", async () => {
  for (const template of templates) {
    const doc = issued();
    doc.invoice.appearance = { ...defaultAppearance, template };
    const contact = "studio@example.test";
    const phone = "+420 000 000 000";
    const fields = doc.invoice.supplier.fields;
    fields.email = "";
    fields.phone = "";
    fields.registry = "";
    expect(await renderInvoiceHtml(doc)).not.toMatch(/<footer|class="contact"/);
    fields.email = contact;
    fields.phone = phone;
    fields.registry = "Spisová značka";
    doc.invoice.note = "Děkuji za spolupráci.";
    const html = await renderInvoiceHtml(doc);
    expect(html.indexOf(fields.registry)).toBeGreaterThan(html.indexOf(doc.invoice.note));
    for (const value of [contact, phone]) {
      expect(html.split(value)).toHaveLength(2);
      if (current.some((id) => id === template)) {
        expect(html.indexOf(value)).toBeGreaterThan(html.indexOf("Dodavatel"));
        expect(html.indexOf(value)).toBeLessThan(html.indexOf("Odběratel"));
      } else {
        expect(html.indexOf(value)).toBeGreaterThan(html.indexOf(fields.registry));
      }
    }
  }
});

it("keeps the payment QR and prominent total in the new bold header", async () => {
  const doc = issued();
  doc.invoice.appearance = { ...defaultAppearance, template: "bold-v2", color: "blue" };
  const html = await renderInvoiceHtml(doc);
  const header = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
  expect(header).toContain('alt="QR platba"');
  expect(header).toContain("Celkem k úhradě");
  expect(header).toContain("121,00\u00a0Kč");
});
