import { customerCorrectionField } from "@cinkbot/core/customer-corrections";
import type { Customer } from "@cinkbot/core/directory";

export function billingChanged(before: Customer, after: Customer) {
  return (
    !after.archived &&
    before.id === after.id &&
    customerCorrectionField.options.some((key) => before[key] !== after[key])
  );
}

type Difference = {
  key: string;
  label: string;
  original: string;
  local: string;
  latest: string;
  conflict: boolean;
};

export type Choices = Record<string, string>;
export type Review = {
  differences: Difference[];
  apply: (choices: Choices) => void;
};

// Start with the latest saved fields. Keep independent edits and require a decision
// only where both writers changed the same value in different ways.
export function compareFields<T extends Record<string, unknown>>(
  original: T,
  local: T,
  latest: T,
  label: (key: keyof T & string) => string,
  accept: (draft: T) => void,
  display: (key: keyof T & string, values: T) => string = (key, values) => String(values[key])
): Review {
  const differences: Difference[] = [];
  const merged = { ...latest };
  const conflicts: (keyof T & string)[] = [];
  for (const key in original) {
    // A field may be a group of dependent settings, e.g. a VAT mode and its VAT ID.
    const savedValue = JSON.stringify(original[key]);
    const localValue = JSON.stringify(local[key]);
    const latestValue = JSON.stringify(latest[key]);
    if (localValue === latestValue) continue;
    if (latestValue === savedValue) {
      merged[key] = local[key];
      continue;
    }
    const conflict = localValue !== savedValue;
    if (conflict) conflicts.push(key);
    differences.push({
      key,
      label: label(key),
      original: display(key, original),
      local: display(key, local),
      latest: display(key, latest),
      conflict,
    });
  }
  return {
    differences,
    apply(choices) {
      for (const key of conflicts) {
        if (choices[key] !== "local" && choices[key] !== "latest") {
          throw new Error("Choose a value for each conflict.");
        }
        merged[key] = choices[key] === "local" ? local[key] : latest[key];
      }
      accept(merged);
    },
  };
}
