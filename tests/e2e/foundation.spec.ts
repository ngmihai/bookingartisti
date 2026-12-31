import { expect, test } from "@playwright/test";

test("Romanian is the default even for an English browser; locale links work both ways", async ({ page }) => {
  await page.goto("/");
  const root = page.locator("html");
  await expect(root).toHaveAttribute("lang", "ro");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Găsește artistul\s*potrivit/);
  await expect(page.locator("footer").getByText("România", { exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: "English" }).click();
  await expect(page).toHaveURL(/\/en$/);
  await expect(root).toHaveAttribute("lang", "en");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Find your\s*artist/);
  await expect(page.locator("footer").getByText("Romania", { exact: true })).toHaveCount(0);
  expect(await root.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.getByRole("link", { name: "Română" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(root).toHaveAttribute("lang", "ro");
});

test("booking steps align across screen sizes without promising a reply time", async ({ page }) => {
  for (const [path, name] of [["/", "Cum rezervi"], ["/en", "How to book"]] as const) {
    await page.goto(path);
    const steps = page.getByRole("region", { name });
    await expect(steps.getByRole("listitem")).toHaveCount(3);
    const headings = steps.getByRole("heading", { level: 3 });
    await expect(headings).toHaveCount(3);
    await expect(steps).not.toContainText(/\d+\s*(?:h|(?:de )?ore)/i);
    for (const width of [320, 440, 1280]) {
      await page.setViewportSize({ width, height: 720 });
      const positions = await headings.evaluateAll((elements) =>
        elements.map((el) => {
          const { x, y } = el.getBoundingClientRect();
          return { x, y };
        }),
      );
      expect(new Set(positions.map((pt) => width < 768 ? pt.x : pt.y)).size).toBe(1);
    }
  }
});

test("OS theme default tracks system preference and Light/Dark toggles persist across reload and language", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/en");
  const root = page.locator("html");
  const choice = (name: string) => page.getByRole("button", { name, exact: true });
  await expect(choice("Use device theme")).toHaveCount(0);
  await expect(choice("Dark")).toHaveAttribute("aria-pressed", "true");
  await expect(root).toHaveClass(/dark/);
  const dark = await page.locator("body").evaluate((body) => getComputedStyle(body).backgroundColor);
  await page.emulateMedia({ colorScheme: "light" });
  await expect(choice("Light")).toHaveAttribute("aria-pressed", "true");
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
  await expect(choice("Urmează dispozitivul")).toHaveCount(0);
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

test("the three header links share one row and only the active section is underlined", async ({ page }) => {
  const nav = page.getByRole("navigation", { name: "BookingArtisti" });
  const links = nav.getByRole("link");
  for (const [url, current] of [["/", -1], ["/artisti/demo-orbita", 0], ["/en/my-bookings", 1], ["/login", 2]] as const) {
    await page.goto(url);
    await page.evaluate(() => document.fonts.ready);
    await expect(links).toHaveCount(3);
    for (const width of [320, 375, 1024, 1280]) {
      await page.setViewportSize({ width, height: 768 });
      const styles = await links.evaluateAll(items => items.map(item => {
        const { top, right, height } = item.getBoundingClientRect();
        const css = getComputedStyle(item);
        return { top, right, height, color: css.color, line: css.textDecorationLine,
          accent: css.textDecorationColor, border: css.borderTopWidth, background: css.backgroundColor };
      }));
      expect(styles.every(s => s.top === styles[0].top && s.height >= 44 && s.right <= width)).toBe(true);
      expect(styles.every(s => s.border === "0px" && s.background === "rgba(0, 0, 0, 0)")).toBe(true);
      expect(styles.map(s => s.line)).toEqual(styles.map((_, i) => i === current ? "underline" : "none"));
      if (current === -1) expect(new Set(styles.map(s => s.color)).size).toBe(1);
      else {
        await expect(links.nth(current)).toHaveAttribute("aria-current", "page");
        expect(styles[current].accent).toMatch(/^rgb\((250, 80, 35|255, 99, 58)\)$/);
      }
    }
  }
});

test("public headings share the catalogue spacing and fit narrow phones", async ({ page }) => {
  for (const path of ["/artisti", "/rezervarile-mele", "/login", "/verify", "/en/login"]) {
    await page.goto(path);
    await page.evaluate(() => document.fonts.ready);
    const access = page.locator(".access-form");
    if (path.endsWith("/login")) await expect(page.locator("main .record, main .eyebrow")).toHaveCount(0);
    for (const width of [320, 360, 375, 440, 640, 1280]) {
      await page.setViewportSize({ width, height: 568 });
      const heading = page.getByRole("heading", { level: 1 });
      const header = await page.getByRole("banner").boundingBox();
      const gap = (await heading.boundingBox())!.y - header!.y - header!.height;
      expect(gap, `${path} at ${width}px`).toBeCloseTo(width < 640 ? 20 : 24, 0);
      expect(await heading.evaluate(el =>
        el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().height <= Math.ceil(parseFloat(getComputedStyle(el).lineHeight)),
      )).toBe(true);
      if (await access.count()) await expect(access.locator(".primary")).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
  }
});
