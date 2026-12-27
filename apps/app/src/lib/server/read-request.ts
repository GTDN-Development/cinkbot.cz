import { identity, services } from "./services.ts";

type Read = {
  identity?: ReturnType<typeof identity>;
  timings: string[];
};

// A page load, its layout and SSR queries share one Request. No reuse across
// requests, actions or tabs. Each operation still authorizes in its transaction.
const reads = new WeakMap<Request, Read>();

export function readIdentity(request: Request) {
  const state = reads.get(request);
  if (!state) return identity(request.headers);
  return (state.identity ??= measureRead(request, "session", () => identity(request.headers)));
}

export async function measureRead<T>(request: Request, name: string, run: () => Promise<T>) {
  const state = reads.get(request);
  if (!state) return run();
  const start = performance.now();
  try {
    return await run();
  } finally {
    state.timings.push(name + ";dur=" + Math.round(performance.now() - start));
  }
}

export async function handleRead(request: Request, resolve: () => Promise<Response>) {
  const state: Read = { timings: [] };
  reads.set(request, state);
  const start = performance.now();
  try {
    const response = await resolve();
    if (state.timings.length) {
      const ms = Math.round(performance.now() - start);
      const timing = ["app;dur=" + ms, ...state.timings].join(", ");
      response.headers.set("server-timing", timing);
      if (ms >= 500) {
        const pool = services().db.$client;
        // Never log a URL, query, credential or document identifier.
        console.warn("Slow page read", {
          timing,
          waiting: pool.waitingCount,
          idle: pool.idleCount,
          total: pool.totalCount,
        });
      }
    }
    return response;
  } finally {
    reads.delete(request);
  }
}
