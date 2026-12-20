import { expect, type Page } from "@playwright/test";
import { currentProfile } from "./profile.ts";

type Tool = {
  name: string;
  naturalLanguageProperties: {
    inputSchema: { properties: { organizationId: { const: string } } };
    annotations: { readOnlyHint: boolean };
  };
  execute(input: object): Promise<unknown>;
};

declare global {
  interface Window {
    testTools: Map<string, Tool>;
  }
}

// Stand in for a browser agent. Only the browser registration API is simulated.
export async function installToolManager(page: Page) {
  await page.addInitScript(() => {
    window.testTools = new Map();
    Object.defineProperty(window, "toolManager", {
      value: {
        registerTool(tool: Tool, { signal }: { signal: AbortSignal }) {
          signal.throwIfAborted();
          if (window.testTools.has(tool.name)) throw new Error("Duplicate registration");
          window.testTools.set(tool.name, tool);
          signal.addEventListener("abort", () => window.testTools.delete(tool.name), {
            once: true,
          });
        },
      },
    });
  });
}

export async function expectTools(page: Page, writer: boolean) {
  const { id: organizationId } = await currentProfile(page);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const list = window.testTools.get("list_customers");
        return [
          list?.naturalLanguageProperties.inputSchema.properties.organizationId.const,
          list?.naturalLanguageProperties.annotations.readOnlyHint,
          window.testTools.has("create_customer"),
          window.testTools.has("correct_invoice"),
          window.testTools.has("preview_invoice_correction"),
        ];
      })
    )
    .toEqual([organizationId, true, writer, writer, writer]);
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
