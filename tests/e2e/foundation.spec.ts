import { expect, test } from "@playwright/test";

test("Romanian is the default even for an English browser; locale links work both ways", async ({ page }) => {
  await page.goto("/");
  const root = page.locator("html");
  await expect(root).toHaveAttribute("lang", "ro");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Pregătim\s*scena/);
  await page.getByRole("link", { name: "English" }).click();
  await expect(page).toHaveURL(/\/en$/);
  await expect(root).toHaveAttribute("lang", "en");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Setting\s*the stage/);
  expect(await root.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.getByRole("link", { name: "Română" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(root).toHaveAttribute("lang", "ro");
});

test("system tracks OS changes and manual themes survive reload and language changes", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/en");
  const root = page.locator("html");
  const choice = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(choice("System")).toHaveAttribute("aria-pressed", "true");
  await expect(root).toHaveClass(/dark/);
  const dark = await page.locator("body").evaluate((body) => getComputedStyle(body).backgroundColor);
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveClass(/light/);
  await expect(page.locator("body")).not.toHaveCSS("background-color", dark);
  await choice("Dark").click();
  await page.reload();
  await expect(choice("Dark")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("body")).toHaveCSS("background-color", dark);
  await choice("Light").click();
  await page.emulateMedia({ colorScheme: "dark" });
  await page.getByRole("link", { name: "Română" }).click();
  await expect(root).toHaveAttribute("lang", "ro");
  await expect(root).toHaveClass(/light/);
  await page.getByRole("button", { name: "Sistem" }).click();
  await expect(root).toHaveClass(/dark/);
});

for (const preference of ["system", "light", "dark", "storage denied"] as const) {
  test(`${preference}: correct first content frame without hydration`, async ({ page }) => {
    const expected = preference === "light" ? "light" : "dark";
    await page.emulateMedia({ colorScheme: expected });
    await page.goto("/");
    await expect(page.locator("html")).toHaveClass(expected);
    const background = await page.locator("body").evaluate((body) => getComputedStyle(body).backgroundColor);

    await page.emulateMedia({ colorScheme: preference === "dark" ? "light" : "dark" });
    await page.route("**/_next/static/**/*.js*", (route) => route.abort());
    await page.addInitScript((theme) => {
      if (theme === "storage denied") {
        Object.defineProperty(window, "localStorage", {
          get() { throw new DOMException("Storage unavailable", "SecurityError"); },
        });
      } else if (theme !== "system") {
        localStorage.setItem("theme", theme);
      }
      function sample() {
        if (!document.querySelector("h1")?.getBoundingClientRect().height) {
          requestAnimationFrame(sample);
          return;
        }
        const { documentElement, body } = document;
        documentElement.dataset.firstTheme = getComputedStyle(documentElement).colorScheme;
        documentElement.dataset.firstBackground = getComputedStyle(body).backgroundColor;
      }
      requestAnimationFrame(sample);
    }, preference);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-first-background", background);
    await expect(page.locator("html")).toHaveAttribute("data-first-theme", expected);
  });
}
