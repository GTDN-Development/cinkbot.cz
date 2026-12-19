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
export function compareFields<T extends Record<string, string>>(
  original: T,
  local: T,
  latest: T,
  label: (key: keyof T & string) => string,
  accept: (draft: T) => void
): Review {
  const differences: Difference[] = [];
  const merged = { ...latest };
  const conflicts: (keyof T & string)[] = [];
  for (const key in original) {
    if (local[key] === latest[key]) continue;
    if (latest[key] === original[key]) {
      merged[key] = local[key];
      continue;
    }
    const conflict = local[key] !== original[key];
    if (conflict) conflicts.push(key);
    differences.push({
      key,
      label: label(key),
      original: original[key],
      local: local[key],
      latest: latest[key],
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
