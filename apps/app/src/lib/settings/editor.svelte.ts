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
  // Keep the file out of supplier settings. Only an explicit save or preview sends it.
  // Undefined keeps the saved logo, null removes it, a string replaces it.
  logoDataUrl = $state<string | null>();
  logoChange = $derived(
    this.logoDataUrl ? this.logoDataUrl.slice(this.logoDataUrl.indexOf(",") + 1) : this.logoDataUrl
  );
  readingLogo = $state(false);
  validation = $derived(validateSupplier(this.draft));
  dirty = $derived(
    this.readingLogo ||
      this.logoDataUrl !== undefined ||
      JSON.stringify(this.draft) !== JSON.stringify(this.saved)
  );
  retryable = $derived(this.problem === "network" || this.problem === "storage");
  canSave = $derived(
    this.dirty && !this.pending && !this.readingLogo && (!this.problem || this.retryable)
  );

  constructor(initial: SupplierSettings, submitted?: SupplierSettings) {
    this.saved = initial;
    this.draft = copyDraft(
      submitted?.organizationId === initial.organizationId ? submitted : initial
    );
  }

  save() {
    const input = this.validation.value;
    if (!this.canSave || !input) return;
    this.problem = null;
    this.pending = this.persist(input).finally(() => {
      this.pending = null;
    });
  }

  private async persist(input: SupplierSettings) {
    const submitted = JSON.stringify(this.draft);
    try {
      const result = await saveSupplierSettings({ ...input, logoChange: this.logoChange });
      if (!result.ok) {
        this.problem = result.reason;
        return;
      }
      const { settings } = result;
      const renamed = this.saved.name !== settings.name || this.saved.ico !== settings.ico;
      this.saved = settings;
      this.logoDataUrl = undefined;
      // Edits made after submission belong to the next explicit save.
      if (JSON.stringify(this.draft) === submitted) this.draft = copyDraft(settings);
      else {
        this.draft.version = settings.version;
        const { template, color, qrPayment } = this.draft.appearance;
        this.draft.appearance = { ...settings.appearance, template, color, qrPayment };
      }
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
    this.readingLogo = false;
    this.logoDataUrl = undefined;
    this.problem = null;
  }
}
