function isNamespace(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function messageKeys(messages: Record<string, unknown>, prefix = ""): string[] {
  return Object.entries(messages).flatMap(([key, value]) => {
    const path = prefix + key;
    if (typeof value === "string") return [path];
    if (isNamespace(value)) return messageKeys(value, `${path}.`);
    throw new Error(`Expected a message or namespace at ${path}`);
  }).sort();
}
