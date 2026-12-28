import { expect, type Page } from "@playwright/test";
import { currentProfile } from "./profile.ts";

type Tool = {
  name: string;
  naturalLanguageProperties: {
    inputSchema: { required: string[]; properties: { organizationId: { const: string } } };
    outputSchema: object;
    annotations: { readOnlyHint: boolean; consequentialHint: boolean };
  };
  execute(input: object): Promise<unknown>;
};

declare global {
  interface Window {
    testTools: Map<string, Tool>;
  }
}

// Stand in for a browser agent. Only the browser registration API is simulated.
export async function installToolManager(page: Page, unsupported?: string) {
  await page.addInitScript((unsupported) => {
    window.testTools = new Map();
    Object.defineProperty(window, "toolManager", {
      value: {
        registerTool(tool: Tool, { signal }: { signal: AbortSignal }) {
          signal.throwIfAborted();
          if (tool.name === unsupported) throw new Error("Unsupported tool schema");
          if (window.testTools.has(tool.name)) throw new Error("Duplicate registration");
          window.testTools.set(tool.name, tool);
          signal.addEventListener("abort", () => window.testTools.delete(tool.name), {
            once: true,
          });
        },
      },
    });
  }, unsupported);
}

export async function expectTools(page: Page, writer: boolean) {
  const { id: organizationId } = await currentProfile(page);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const list = window.testTools.get("list_customers");
        const annotations = (name: string) =>
          window.testTools.get(name)?.naturalLanguageProperties.annotations ?? null;
        return {
          organizationId:
            list?.naturalLanguageProperties.inputSchema.properties.organizationId.const,
          readOnly: list?.naturalLanguageProperties.annotations.readOnlyHint,
          dashboard: annotations("read_dashboard"),
          create: window.testTools.has("create_customer"),
          recurring: annotations("save_recurring_invoice"),
          schedules: annotations("list_recurring_invoices"),
          tags: annotations("list_invoice_tags"),
          saveTag: annotations("save_invoice_tag"),
          deleteTag: annotations("delete_invoice_tag"),
          credit: annotations("issue_credit_note"),
          correct: window.testTools.has("correct_invoice"),
          previewCorrection: window.testTools.has("preview_invoice_correction"),
          history: window.testTools.has("list_invoice_emails"),
          prepare: window.testTools.has("prepare_invoice_email"),
          send: annotations("send_invoice_email"),
          retry: annotations("retry_invoice_email"),
          prepareReminder: annotations("prepare_invoice_reminder"),
          sendReminder: annotations("send_invoice_reminder"),
          payments: annotations("list_invoice_payments"),
          record: annotations("record_invoice_payment"),
          reverse: annotations("reverse_invoice_payment"),
          notes: annotations("list_invoice_notes"),
          annotate: annotations("save_invoice_note"),
        };
      })
    )
    .toMatchObject({
      organizationId,
      readOnly: true,
      dashboard: { readOnlyHint: true, consequentialHint: false },
      create: writer,
      schedules: { readOnlyHint: true, consequentialHint: false },
      tags: { readOnlyHint: true, consequentialHint: false },
      saveTag: writer ? { readOnlyHint: false, consequentialHint: true } : null,
      deleteTag: writer ? { readOnlyHint: false, consequentialHint: true } : null,
      recurring: writer ? { readOnlyHint: false, consequentialHint: true } : null,
      credit: writer ? { readOnlyHint: false, consequentialHint: true } : null,
      correct: writer,
      previewCorrection: writer,
      history: true,
      prepare: writer,
      send: writer ? { readOnlyHint: false, consequentialHint: true } : null,
      retry: writer ? { readOnlyHint: false, consequentialHint: true } : null,
      prepareReminder: writer ? { readOnlyHint: true, consequentialHint: false } : null,
      sendReminder: writer ? { readOnlyHint: false, consequentialHint: true } : null,
      payments: { readOnlyHint: true, consequentialHint: false },
      record: writer ? { readOnlyHint: false, consequentialHint: true } : null,
      reverse: writer ? { readOnlyHint: false, consequentialHint: true } : null,
      notes: { readOnlyHint: true, consequentialHint: false },
      annotate: { readOnlyHint: false, consequentialHint: true },
    });
}

export function invoke(page: Page, name: string, fields: object = {}) {
  return page.evaluate(
    async ({ name, fields }) => {
      const tool = window.testTools.get(name);
      if (!tool) throw new Error("Missing tool " + name);
      const organizationId =
        tool.naturalLanguageProperties.inputSchema.properties.organizationId.const;
      try {
        return await tool.execute({ organizationId, ...fields });
      } catch (cause) {
        return { code: (cause as { code: string }).code };
      }
    },
    { name, fields }
  );
}
