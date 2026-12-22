<script lang="ts" module>
  type Turnstile = {
    render(container: HTMLElement, options: Record<string, unknown>): string;
    remove(id: string): void;
  };

  let loading: Promise<Turnstile> | undefined;
  function loadTurnstile() {
    const api = () => {
      const widget = (window as Window & { turnstile?: Turnstile }).turnstile;
      if (typeof widget?.render === "function" && typeof widget.remove === "function")
        return widget;
    };
    const ready = api();
    if (ready) return Promise.resolve(ready);
    return (loading ??= new Promise<Turnstile>((resolve, reject) => {
      const script = document.createElement("script");
      function finish() {
        clearTimeout(timer);
        script.onload = script.onerror = null;
        loading = undefined;
        const ready = api();
        if (ready) return resolve(ready);
        script.remove();
        reject(new Error("Turnstile unavailable"));
      }
      const timer = setTimeout(finish, 12000);
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.onload = script.onerror = finish;
      document.head.append(script);
    }));
  }
</script>

<script lang="ts">
  import { Button } from "@cinkbot/ui/button";

  let { siteKey, token = $bindable("") }: { siteKey: string; token: string } = $props();
  let width = $state(0);
  const size = $derived(width < 300 ? "compact" : "flexible");
  let failed = $state(false);
  let interactive = $state(false);
  let slow = $state(false);

  // The GTDN widget lifecycle is separate from SvelteKit's enhanced form submission.
  function mount(container: HTMLElement, sitekey: string, size: string) {
    let disposed = false;
    let remove: (() => void) | undefined;
    let timeout: ReturnType<typeof setTimeout>;
    let hint: ReturnType<typeof setTimeout>;

    function stopWaiting() {
      clearTimeout(timeout);
      clearTimeout(hint);
      slow = false;
    }
    function unavailable() {
      if (!disposed) {
        disposed = true;
        token = "";
        failed = true;
      }
      return true;
    }
    function waitForToken() {
      if (disposed) return;
      stopWaiting();
      token = "";
      interactive = false;
      hint = setTimeout(() => (slow = true), 1200);
      timeout = setTimeout(unavailable, 15000);
    }

    hint = setTimeout(() => (slow = true), 1200);
    loadTurnstile()
      .then((api) => {
        if (disposed) return;
        timeout = setTimeout(unavailable, 15000);
        const widget = api.render(container, {
          sitekey,
          action: "register",
          size,
          appearance: "interaction-only",
          "response-field": false,
          retry: "never",
          "refresh-expired": "auto",
          "refresh-timeout": "never",
          "before-interactive-callback"() {
            if (disposed) return;
            stopWaiting();
            token = "";
            interactive = true;
          },
          "after-interactive-callback"() {
            if (interactive) waitForToken();
          },
          callback(value: string) {
            if (disposed) return;
            if (!value) return unavailable();
            stopWaiting();
            interactive = false;
            token = value;
          },
          "expired-callback": waitForToken,
          "error-callback": unavailable,
          "timeout-callback": unavailable,
          "unsupported-callback": unavailable,
        });
        remove = () => api.remove(widget);
      })
      .catch(unavailable);

    return () => {
      disposed = true;
      stopWaiting();
      token = "";
      interactive = false;
      remove?.();
    };
  }
</script>

<input type="hidden" name="cf-turnstile-response" value={token} />
<div bind:clientWidth={width}>
  <noscript>Pro ověření při registraci zapněte JavaScript.</noscript>
  {#if failed}
    <div class="mb-3 grid gap-2 text-center">
      <p class="text-destructive text-sm" role="alert">
        Ověření se nepodařilo dokončit. Zkontrolujte připojení nebo blokování obsahu.
      </p>
      <Button type="button" variant="outline" onclick={() => (failed = false)}>Zkusit znovu</Button>
    </div>
  {:else if width}
    <div
      class={interactive ? "mb-3" : "h-0 overflow-hidden"}
      {@attach (node) => mount(node, siteKey, size)}
    ></div>
    {#if slow}
      <p role="status" class="mb-3 text-center text-sm text-muted-foreground">Probíhá ověření…</p>
    {/if}
  {/if}
</div>
