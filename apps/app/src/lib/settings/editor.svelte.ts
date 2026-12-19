import { invalidate } from "$app/navigation";
import type { SupplierSettings } from "@cinkbot/core/supplier";
import { validateSupplier, type saveErrors } from "../supplier-form.ts";
import { saveSupplierSettings } from "../supplier.remote.ts";

// One editor per profile and panel. Never retarget an outstanding save when a tab switches profile.
export class SupplierEditor {
  draft = $state<SupplierSettings>()!;
  private saved = $state.raw<SupplierSettings>()!;
  private pending?: Promise<boolean>;
  saving = $state(false);
  savedAt = $state("");
  problem = $state<keyof typeof saveErrors | null>(null);
  validation = $derived(validateSupplier(this.draft));
  dirty = $derived(JSON.stringify(this.draft) !== JSON.stringify(this.saved));

  constructor(initial: SupplierSettings, submitted?: SupplierSettings) {
    this.saved = initial;
    this.draft = {
      ...(submitted?.organizationId === initial.organizationId ? submitted : initial),
    };

    $effect(() => {
      // Read the parsed value here to restart the timer after each edit.
      if (!this.validation.value || !this.dirty || this.saving || this.problem) return;
      const timer = setTimeout(() => void this.flush(), 800);
      return () => clearTimeout(timer);
    });
  }

  flush() {
    if (this.pending) return this.pending;
    if (!this.dirty) return Promise.resolve(true);
    if (this.problem || !this.validation.value) return Promise.resolve(false);
    this.saving = true;
    this.pending = this.persist().finally(() => {
      this.pending = undefined;
      this.saving = false;
    });
    return this.pending;
  }

  private async persist(): Promise<boolean> {
    try {
      // Edits can arrive while a request is in flight. Submit them against the returned version.
      while (this.dirty) {
        const input = this.validation.value;
        if (!input) return false;
        const submitted = { ...this.draft };
        const result = await saveSupplierSettings(input);
        if (!result.ok) {
          this.problem = result.reason;
          return false;
        }
        const { settings } = result;
        const renamed = this.saved.name !== settings.name || this.saved.ico !== settings.ico;
        // Preserve the text and caret while typing, even when the schema trims a trailing space.
        this.saved = { ...submitted, version: settings.version };
        this.draft.version = settings.version;
        this.savedAt = new Date().toLocaleTimeString("cs-CZ", {
          hour: "2-digit",
          minute: "2-digit",
        });
        if (renamed) await invalidate("app:profiles", true);
      }
      return true;
    } catch {
      this.problem = "network";
      return false;
    }
  }

  retry() {
    this.problem = null;
    return this.flush();
  }

  discard() {
    this.draft = { ...this.saved };
    this.problem = null;
  }
}
