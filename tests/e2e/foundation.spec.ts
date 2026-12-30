import { expect, test } from "@playwright/test";

test("Romanian is the default even for an English browser; locale links work both ways", async ({ page }) => {
  await page.goto("/");
  const root = page.locator("html");
  await expect(root).toHaveAttribute("lang", "ro");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Găsește artistul\s*potrivit/);
  await expect(page.getByText("România", { exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: "English" }).click();
  await expect(page).toHaveURL(/\/en$/);
  await expect(root).toHaveAttribute("lang", "en");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Find your\s*artist/);
  await expect(page.getByText("Romania", { exact: true })).toHaveCount(0);
  expect(await root.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.getByRole("link", { name: "Română" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(root).toHaveAttribute("lang", "ro");
});

test("OS theme default tracks system preference and Light/Dark toggles persist across reload and language", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/en");
  const root = page.locator("html");
  const choice = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(choice("Use device theme")).toHaveAttribute("aria-pressed", "true");
  await expect(choice("Dark")).toHaveAttribute("aria-pressed", "false");
  await expect(root).toHaveClass(/dark/);
  const dark = await page.locator("body").evaluate((body) => getComputedStyle(body).backgroundColor);
  await page.emulateMedia({ colorScheme: "light" });
  await expect(choice("Use device theme")).toHaveAttribute("aria-pressed", "true");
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
  await expect(choice("Deschisă")).toHaveAttribute("aria-pressed", "true");
  await expect(choice("Urmează dispozitivul")).toHaveAttribute("aria-pressed","false");
  await choice("Închisă").click();
  await expect(root).toHaveClass(/dark/);
});

test("Home shows a single artist sign-in CTA per viewport without duplicate navigation CTAs", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/");
  expect(await page.locator("html").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await page.locator("a:visible", { hasText: /^Artiști(\s*→)?$/ }).count()).toBe(1);
  expect(await page.locator("a:visible", { hasText: /^Rezervările mele$/ }).count()).toBe(1);
  await expect(page.locator('a[href="/login"]:visible')).toHaveCount(1);
  const artistCta = page.getByRole("link", { name: "Cont artist",exact:true });
  await expect(artistCta).toBeVisible();
  const box = await artistCta.boundingBox();
  expect(box).toBeTruthy();
  expect(box!.y + box!.height).toBeLessThanOrEqual(667);

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator('a[href="/login"]:visible')).toHaveCount(1);
  await expect(page.getByRole("banner").getByRole("link", { name: "Acces artiști" })).toBeVisible();
  await expect(artistCta).toBeHidden();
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
