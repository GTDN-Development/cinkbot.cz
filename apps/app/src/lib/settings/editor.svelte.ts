import { notifySupplierChange } from "./supplier-events.ts";
import { invalidate } from "$app/navigation";
import type { SupplierSettings } from "@cinkbot/core/supplier";
import { validateSupplier, type saveErrors } from "../supplier-form.ts";
import { saveSupplierSettings } from "../supplier.remote.ts";

function copyDraft(settings: SupplierSettings) {
  return {
    ...settings,
    additionalBankAccounts: [...settings.additionalBankAccounts],
    appearance: { ...settings.appearance },
  };
}

// One editor per profile and panel. Never retarget an outstanding save when a tab switches profile.
export class SupplierEditor {
  draft = $state<SupplierSettings>()!;
  private saved = $state.raw<SupplierSettings>()!;
  pending = $state.raw<Promise<void> | null>(null);
  savedAt = $state("");
  problem = $state<keyof typeof saveErrors | null>(null);
  validation = $derived(validateSupplier(this.draft));
  dirty = $derived(JSON.stringify(this.draft) !== JSON.stringify(this.saved));

  constructor(initial: SupplierSettings, submitted?: SupplierSettings) {
    this.saved = initial;
    this.draft = copyDraft(
      submitted?.organizationId === initial.organizationId ? submitted : initial
    );
  }

  save() {
    const input = this.validation.value;
    if (this.pending || !this.dirty || !input) return;
    if (this.problem && this.problem !== "network") return;
    this.problem = null;
    this.pending = this.persist(input).finally(() => {
      this.pending = null;
    });
  }

  private async persist(input: SupplierSettings) {
    const submitted = JSON.stringify(this.draft);
    try {
      const result = await saveSupplierSettings(input);
      if (!result.ok) {
        this.problem = result.reason;
        return;
      }
      const { settings } = result;
      const renamed = this.saved.name !== settings.name || this.saved.ico !== settings.ico;
      this.saved = settings;
      // Edits made after submission belong to the next explicit save.
      if (JSON.stringify(this.draft) === submitted) this.draft = copyDraft(settings);
      else this.draft.version = settings.version;
      this.savedAt = new Date().toLocaleTimeString("cs-CZ", {
        hour: "2-digit",
        minute: "2-digit",
      });
      notifySupplierChange(settings.organizationId);
      if (renamed) await invalidate("app:profiles", true);
    } catch {
      this.problem = "network";
    }
  }

  discard() {
    this.draft = copyDraft(this.saved);
    this.problem = null;
  }
}
