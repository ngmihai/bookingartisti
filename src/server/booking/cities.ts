export function normalizeCity(value: string) {
  const key = value.trim().normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[\s-]+/g, "-");
  return key === "cluj" ? "cluj-napoca" : key === "bucharest" ? "bucuresti" : key;
}
