import { notifySupplierChange } from "./supplier-events.ts";
import { invalidate } from "$app/navigation";
import type { ProfileColor } from "@cinkbot/core/profile-colors";
import type { SupplierSettings } from "@cinkbot/core/supplier";
import { addressError, saveErrors, validateSupplier } from "../supplier-form.ts";
import type AvatarField from "../components/AvatarField.svelte";
import { getSupplierSettings, saveSupplierSettings } from "../supplier.remote.ts";
import { compareSupplier } from "./compare-supplier.ts";

function copyDraft(settings: SupplierSettings) {
  return {
    ...settings,
    additionalBankAccounts: [...settings.additionalBankAccounts],
    appearance: { ...settings.appearance },
  };
}

export type ImageKind = "logo" | "stamp";

function imageData(url: string | null | undefined) {
  return url ? url.slice(url.indexOf(",") + 1) : url;
}

// One editor per profile and panel. Never retarget an outstanding save when a tab switches profile.
export class SupplierEditor {
  draft = $state<SupplierSettings>()!;
  private saved = $state.raw<SupplierSettings>()!;
  pending = $state.raw<Promise<void> | null>(null);
  savedAt = $state("");
  problem = $state<keyof typeof saveErrors | null>(null);
  avatar = $state<AvatarField>();
  address = $state("");
  savedAddress = $state("");
  profileColor = $state<ProfileColor>("default");
  savedProfileColor = $state<ProfileColor>("default");
  colorChanged = $derived(this.profileColor !== this.savedProfileColor);
  private taken = $state("");
  addressChanged = $derived(this.address.trim() !== this.savedAddress);
  addressProblem = $derived(
    this.addressChanged
      ? addressError(this.address) ||
          (this.address.trim() === this.taken ? saveErrors.duplicate : "")
      : ""
  );
  // Keep the file out of supplier settings. Only an explicit save or preview sends it.
  // Undefined keeps the saved image, null removes it, a string replaces it.
  images = $state<Partial<Record<ImageKind, string | null>>>({});
  imageChanges = $derived({
    logoChange: imageData(this.images.logo),
    stampChange: imageData(this.images.stamp),
  });
  readingImage = $state<ImageKind | null>(null);
  aresPending = $state(false);
  revision = $state(0);
  minimumNumber = $derived(this.saved.nextNumber);
  savedVatStatus = $derived(this.saved.vatStatus);
  vatChanged = $state(false);
  savedAppearance = $derived(this.saved.appearance);
  validation = $derived(validateSupplier(this.draft, this.saved));
  dirty = $derived(
    this.addressChanged ||
      this.colorChanged ||
      !!this.avatar?.hasChanges() ||
      this.readingImage !== null ||
      this.images.logo !== undefined ||
      this.images.stamp !== undefined ||
      JSON.stringify(this.draft) !== JSON.stringify(this.saved)
  );
  retryable = $derived(
    this.problem === "network" ||
      this.problem === "storage" ||
      this.problem === "invalid_avatar" ||
      this.problem === "rate_limited"
  );
  canRefresh = $derived(!this.dirty && !this.pending && !this.aresPending && !this.problem);
  // The supplier record alone cannot reconcile changes to the profile or uploaded images.
  canCompare = $derived(
    this.problem === "conflict" &&
      !this.pending &&
      this.draft.version === this.saved.version &&
      !this.addressChanged &&
      !this.colorChanged &&
      !this.avatar?.hasChanges() &&
      !this.avatar?.busy() &&
      !this.readingImage &&
      this.images.logo === undefined &&
      this.images.stamp === undefined &&
      JSON.stringify(this.draft.appearance) === JSON.stringify(this.saved.appearance)
  );
  canSave = $derived(
    this.dirty &&
      !this.pending &&
      !this.aresPending &&
      !this.readingImage &&
      !this.avatar?.busy() &&
      (!this.problem || this.retryable)
  );

  constructor(
    initial: SupplierSettings,
    submitted?: SupplierSettings,
    readonly profile?: () => {
      slug: string;
      userId: string;
      avatarId: string | null;
      profileColor: ProfileColor;
      name: string;
    },
    submittedAddress?: string,
    submittedColor?: ProfileColor
  ) {
    this.saved = initial;
    this.savedAddress = profile?.().slug ?? "";
    this.address = submittedAddress ?? this.savedAddress;
    this.savedProfileColor = profile?.().profileColor ?? "default";
    this.profileColor = submittedColor ?? this.savedProfileColor;
    this.draft = copyDraft(
      submitted?.organizationId === initial.organizationId ? submitted : initial
    );
  }

  private async latestSettings() {
    const request = getSupplierSettings({ organizationId: this.saved.organizationId });
    if (request.ready || request.error) await request.refresh();
    return await request;
  }

  private restore(latest: SupplierSettings, draft: SupplierSettings) {
    this.vatChanged = false;
    this.saved = latest;
    this.draft = copyDraft(draft);
    this.savedAt = "";
    this.problem = null;
    this.revision++;
  }

  async refresh() {
    // A user can start editing or save while a tool's refresh is in flight.
    const saved = this.saved;
    const latest = await this.latestSettings();
    if (
      this.canRefresh &&
      this.saved === saved &&
      (saved.version !== latest.version ||
        saved.seriesYear !== latest.seriesYear ||
        saved.nextNumber !== latest.nextNumber)
    )
      this.restore(latest, latest);
  }

  async compare() {
    const latest = await this.latestSettings();
    return compareSupplier(this.saved, this.draft, latest, (draft) => this.restore(latest, draft));
  }

  save() {
    const input = this.validation.value;
    if (!this.canSave || !input || this.addressProblem) return;
    this.problem = null;
    this.pending = this.persist(input).finally(() => {
      this.pending = null;
    });
  }

  private async persist(input: SupplierSettings) {
    const submitted = JSON.stringify(this.draft);
    try {
      const avatar = this.avatar?.change();
      const profile = this.profile?.();
      const slug = this.address.trim();
      const profileColor = this.colorChanged
        ? { expected: this.savedProfileColor, value: this.profileColor }
        : undefined;
      const result = await saveSupplierSettings(
        profile && (this.addressChanged || profileColor || avatar !== undefined)
          ? {
              userId: profile.userId,
              settings: input,
              expectedSlug: this.savedAddress,
              slug,
              profileColor,
              originalAvatar: profile.avatarId,
              avatar: avatar ? new Uint8Array(await avatar.arrayBuffer()) : avatar,
            }
          : { ...input, ...this.imageChanges }
      );
      if (!result.ok) {
        if (result.reason === "duplicate" && profile) {
          this.taken = slug;
          return;
        }
        this.problem = result.reason;
        return;
      }
      const { settings } = result;
      this.vatChanged = this.saved.vatStatus !== settings.vatStatus;
      const renamed = this.saved.name !== settings.name || this.saved.ico !== settings.ico;
      this.saved = settings;
      const moved = this.savedAddress !== slug;
      this.address = this.savedAddress = slug;
      this.taken = "";
      this.avatar?.reset();
      this.images = {};
      // Edits made after submission belong to the next explicit save.
      if (JSON.stringify(this.draft) === submitted) this.draft = copyDraft(settings);
      else {
        this.draft.version = settings.version;
        // Saving a different series can advance the counter past imported invoices.
        if (this.draft.nextNumber === input.nextNumber) this.draft.nextNumber = settings.nextNumber;
        const { template, color, qrPayment } = this.draft.appearance;
        this.draft.appearance = { ...settings.appearance, template, color, qrPayment };
      }
      this.savedAt = new Date().toLocaleTimeString("cs-CZ", {
        hour: "2-digit",
        minute: "2-digit",
      });
      notifySupplierChange(settings.organizationId);
      // Changing the URL refreshes the shell through the subsequent navigation.
      if (!moved && (renamed || profileColor || avatar !== undefined))
        await invalidate("app:profiles", true);
      if (profileColor) this.savedProfileColor = profileColor.value;
    } catch {
      this.problem = "network";
    }
  }

  discard() {
    this.address = this.savedAddress;
    this.profileColor = this.savedProfileColor;
    this.taken = "";
    this.avatar?.reset();
    this.draft = copyDraft(this.saved);
    this.readingImage = null;
    this.images = {};
    this.problem = null;
  }
}
