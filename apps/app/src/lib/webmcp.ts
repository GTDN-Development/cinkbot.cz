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

type Registration = {
  controller: AbortController;
  tools: Definition[];
  registered: Set<string>;
  etag: string | null;
};

// Newer WebMCP implementations separate registration from tool discovery.
function manager() {
  const current = (window as Window & { toolManager?: ToolManager }).toolManager;
  if (typeof current?.registerTool === "function") return { current: true, api: current };
  const legacy = [
    (document as Document & LegacyContext).modelContext,
    (navigator as Navigator & LegacyContext).modelContext,
  ];
  return {
    current: false,
    api: legacy.find((context) => typeof context?.registerTool === "function"),
  };
}

export function connectWebMcp(
  userId: string,
  organizationId: string,
  changed: (name: string) => void
) {
  const { current, api } = manager();
  if (!api) return;
  const lifetime = new AbortController();
  const endpoint = "/api/webmcp";
  const profile = "?business=" + encodeURIComponent(organizationId);
  const headers = { "x-cinkbot-user": userId };
  let registration: Registration | undefined;
  let syncing = false;
  let resync = false;
  const delays = [1000, 3000, 10000];
  let retries = 0;
  let timer: number | undefined;

  function disconnect() {
    window.clearTimeout(timer);
    resync = false;
    registration?.controller.abort();
    registration = undefined;
  }

  // Retry discovery only. A failed POST may already have applied a change.
  function retryDiscovery(response?: Response) {
    if (lifetime.signal.aborted || resync || retries >= delays.length) return;
    const seconds = Number(response?.headers.get("retry-after"));
    const wait = seconds > 0 ? seconds * 1000 : 0;
    timer = window.setTimeout(sync, Math.max(delays[retries++], wait));
  }

  function refresh() {
    retries = 0;
    void sync();
  }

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
      body = await response.json().catch((cause) => {
        if (response.status !== 401 && response.status !== 403) throw cause;
        return null;
      });
      signal.throwIfAborted();
    } catch {
      throw new Error(
        tool.readOnly
          ? "Could not load data."
          : "Check the current state before retrying this change."
      );
    }
    if (!response.ok) {
      if (response.status === 401) disconnect();
      // A 403 may apply only to this tool or an invalid profile argument.
      if (response.status === 403) refresh();
      throw Object.assign(new Error(body?.error?.message ?? "Operation failed."), {
        code: body?.error?.code,
        issues: body?.error?.issues,
      });
    }
    if (!tool.readOnly && !lifetime.signal.aborted) changed(tool.name);
    return body.result;
  }

  async function sync() {
    if (lifetime.signal.aborted) return;
    window.clearTimeout(timer);
    if (syncing) {
      resync = true;
      return;
    }
    syncing = true;
    const initial = registration;
    try {
      // Only this connection keeps the manifest. Never reuse a browser cache
      // entry across sign-in, permission or profile changes.
      const response = await fetch(endpoint + profile, {
        headers: initial?.etag ? { ...headers, "if-none-match": initial.etag } : headers,
        signal: lifetime.signal,
        redirect: "error",
        cache: "no-store",
      });
      // A tool call may have reported an expired session during discovery.
      if (lifetime.signal.aborted || initial !== registration) return;
      const etag = response.headers.get("etag");
      if (response.status === 304) {
        if (!registration?.etag || registration.etag !== etag) {
          if (registration) registration.etag = null;
          return retryDiscovery();
        }
      } else {
        if (!response.ok) {
          if (response.status === 408 || response.status === 429 || response.status >= 500)
            retryDiscovery(response);
          else disconnect();
          return;
        }
        const { tools }: { tools: Definition[] } = await response.json();
        if (lifetime.signal.aborted || initial !== registration) return;
        if (!Array.isArray(tools)) return retryDiscovery();
        // A proxy can strip validators. An unchanged 200 must not abort a write.
        if (!registration || JSON.stringify(registration.tools) !== JSON.stringify(tools)) {
          registration?.controller.abort();
          registration = { controller: new AbortController(), registered: new Set(), tools, etag };
        } else registration.etag = etag;
      }
      // A 304 confirms the catalog, not that every browser registration succeeded.
      const { tools, registered, controller } = registration;
      const { signal } = controller;
      for (const tool of tools) {
        signal.throwIfAborted();
        const { name, description, inputSchema, outputSchema, readOnly } = tool;
        if (registered.has(name)) continue;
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
        try {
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
        } catch {
          // A name collision or unsupported schema affects only this tool.
          signal.throwIfAborted();
          continue;
        }
        registered.add(name);
        if (!current && api?.unregisterTool) {
          const remove = () => api.unregisterTool?.(name);
          if (signal.aborted) remove();
          else signal.addEventListener("abort", remove, { once: true });
        }
      }
      if (registered.size < tools.length) retryDiscovery();
      else retries = 0;
    } catch {
      if (initial === registration) retryDiscovery();
    } finally {
      syncing = false;
      if (resync) {
        resync = false;
        void sync();
      }
    }
  }

  refresh();
  window.addEventListener("focus", refresh, { signal: lifetime.signal });
  window.addEventListener("pageshow", refresh, { signal: lifetime.signal });
  window.addEventListener("online", refresh, { signal: lifetime.signal });
  return () => {
    lifetime.abort();
    disconnect();
  };
}
