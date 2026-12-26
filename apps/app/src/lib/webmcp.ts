type Definition = {
  name: string;
  description: string;
  inputSchema: object;
  outputSchema: object;
  readOnly: boolean;
  destructive: boolean;
  openWorld: boolean;
};

type ToolManager = {
  registerTool(
    tool: {
      name: string;
      execute(input: unknown, options?: { signal?: AbortSignal }): Promise<unknown>;
      naturalLanguageProperties?: object;
    },
    options: { signal: AbortSignal }
  ): Promise<void> | void;
  unregisterTool?(name: string): void;
};

type LegacyContext = { modelContext?: ToolManager };

// Newer WebMCP implementations separate registration from tool discovery.
function manager() {
  const current = (window as Window & { toolManager?: ToolManager }).toolManager;
  const legacy = [
    (document as Document & LegacyContext).modelContext,
    (navigator as Navigator & LegacyContext).modelContext,
  ];
  return { current, api: current ?? legacy.find((context) => context?.registerTool) };
}

export function connectWebMcp(userId: string, organizationId: string, changed: () => void) {
  const { current, api } = manager();
  if (!api?.registerTool) return;
  const lifetime = new AbortController();
  const endpoint = "/api/webmcp";
  const profile = "?business=" + encodeURIComponent(organizationId);
  const headers = { "x-cinkbot-user": userId };
  let registration: AbortController | undefined;
  let previous = "";
  let syncing = false;

  async function invoke(tool: Definition, input: unknown, signal: AbortSignal) {
    signal.throwIfAborted();
    let response: Response, body;
    try {
      response = await fetch(endpoint + "/" + encodeURIComponent(tool.name) + profile, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify(input),
        redirect: "error",
        signal,
      });
      body = await response.json();
    } catch {
      throw new Error(
        tool.readOnly
          ? "Could not load data."
          : "Check the current state before retrying this change."
      );
    }
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) void sync();
      throw Object.assign(new Error(body.error?.message ?? "Operation failed."), {
        code: body.error?.code,
      });
    }
    if (!tool.readOnly && !lifetime.signal.aborted) changed();
    return body.result;
  }

  async function sync() {
    if (syncing || lifetime.signal.aborted) return;
    syncing = true;
    try {
      const response = await fetch(endpoint + profile, {
        headers,
        signal: lifetime.signal,
        redirect: "error",
        cache: "no-store",
      });
      if (!response.ok) throw new Error();
      const { tools }: { tools: Definition[] } = await response.json();
      lifetime.signal.throwIfAborted();
      const fingerprint = JSON.stringify(tools);
      if (previous === fingerprint) return;
      registration?.abort();
      registration = new AbortController();
      const signal = registration.signal;
      for (const tool of tools) {
        signal.throwIfAborted();
        const { name, description, inputSchema, outputSchema, readOnly } = tool;
        const properties = {
          description,
          inputSchema,
          outputSchema,
          annotations: {
            readOnlyHint: readOnly,
            destructiveHint: tool.destructive,
            openWorldHint: tool.openWorld,
            untrustedContentHint: true,
            consequentialHint: !readOnly,
            idempotentHint: readOnly,
          },
        };
        await api!.registerTool(
          {
            name,
            ...(current ? { naturalLanguageProperties: properties } : properties),
            execute(input, options) {
              return invoke(
                tool,
                input,
                options?.signal ? AbortSignal.any([signal, options.signal]) : signal
              );
            },
          },
          { signal }
        );
        if (!current && api?.unregisterTool) {
          const remove = () => api.unregisterTool?.(name);
          if (signal.aborted) remove();
          else signal.addEventListener("abort", remove, { once: true });
        }
      }
      previous = fingerprint;
    } catch {
      previous = "";
      registration?.abort();
    } finally {
      syncing = false;
    }
  }

  void sync();
  window.addEventListener("focus", sync, { signal: lifetime.signal });
  window.addEventListener("pageshow", sync, { signal: lifetime.signal });
  return () => {
    lifetime.abort();
    registration?.abort();
  };
}
