import { expect, test } from "vitest";
import { messageKeys } from "../../scripts/message-keys";

test("the key check detects a missing translation inside a namespace", () => {
  expect(messageKeys({ Theme: { light: "Deschisă", dark: "Închisă" } })).toEqual([
    "Theme.dark",
    "Theme.light",
  ]);
  expect(messageKeys({ Theme: { light: "Light" } })).toEqual(["Theme.light"]);
});

test("different ordering and translated values do not cause a mismatch", () => {
  expect(messageKeys({ Home: { title: "Scenă" }, Theme: { system: "Sistem" } })).toEqual(
    messageKeys({ Theme: { system: "System" }, Home: { title: "Stage" } }),
  );
});

test("a non-message leaf cannot silently pass as a translation", () => {
  expect(() => messageKeys({ Theme: { dark: null } })).toThrow("Theme.dark");
});
