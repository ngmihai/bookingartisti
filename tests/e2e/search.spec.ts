import { expect, test } from "@playwright/test";
import { localDateAt } from "../../src/server/booking/event-day";

test("search stays bilingual and fits small screens", async ({ page }) => {
  await page.goto("/");
  if (process.env.AI_ASK_ENABLED !== "true") {
    expect((await page.request.post("/api/v1/ask", { data: {} })).status()).toBe(404);
  }
  if (process.env.MCP_ENABLED !== "true") {
    expect((await page.request.post("/api/mcp", { data: {} })).status()).toBe(404);
  }
  await expect(page.getByRole("search")).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Țara" })).toHaveText(/România/);
  if (process.env.ASK_DEMO === "true") {
    await page.getByRole("button", { name: "Nuntă", exact: true }).click();
    await page.getByRole("button", { name: /Recomandă-mi artiști/ }).click();
    await expect(page.getByText(/Iată câțiva/)).toBeVisible();
    await expect(page.getByText("Potrivit pentru acest tip de eveniment").first()).toBeVisible();
    await expect(page.getByRole("search")).toBeVisible();
  }
  for (const width of [320, 360, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(width)).toBe(
      true,
    );
  }
  const date = localDateAt(Date.now()).add({ days: 10 }).toString();
  await page.getByRole("combobox", { name: "Tip sau gen" }).click();
  await page.getByRole("option", { name: "Jazz", exact: true }).click();
  await page.locator('[name="q"]').fill("Orbíta");
  await page.getByRole("combobox", { name: "Județul" }).click();
  await page.getByRole("option", { name: "Cluj", exact: true }).click();
  await page.locator('[name="date"]').fill(date);
  await page.locator('[name="q"]').press("Enter");
  await expect(page).toHaveURL(new RegExp("artisti.*date=" + date));
  await expect(page.getByRole("link", { name: /Ecou Demo/ })).toHaveCount(0);
  await page.getByRole("link", { name: "English" }).click();
  await expect(page.getByRole("combobox", { name: "County" })).toContainText("Cluj");
  await expect(page.getByRole("combobox", { name: "Country" })).toContainText("Romania");
  await page.getByRole("combobox", { name: "Type or genre" }).click();
  await page.getByRole("option", { name: "All styles" }).click();
  await expect(page.locator("meta[name=robots]")).toHaveAttribute("content", /noindex/);
  await page.locator('[name="q"]').fill("Ecou");
  await expect(page.getByRole("link", { name: /Ecou Demo/ })).toHaveAttribute(
    "href",
    new RegExp("date=" + date),
  );
  await page.getByRole("link", { name: /Ecou Demo/ }).click();
  await expect(page).toHaveURL(/country=RO&county=Cluj/);
  expect(new URL(page.url()).searchParams.has("city")).toBe(false);
  await expect(
    page
      .locator("button[aria-pressed=true]")
      .filter({ hasText: String(Number(date.slice(-2))) })
      .first(),
  ).toBeVisible();
});

test("search controls and card geometry stay stable after narrowing or clearing", async ({ page }) => {
  await page.goto("/artisti");
  await page.evaluate(() => document.fonts.ready);
  const name = page.getByRole("searchbox", { name: "Nume artist" });
  const cards = page.locator(".performer");
  await expect(cards.filter({ hasText: "Ecou Demo" })).toBeVisible();
  const before = await cards.first().boundingBox();
  await name.fill("Orbita");
  await expect(name).toHaveCSS("outline-style", "none");
  await expect(cards).toHaveCount(1);
  const after = await cards.first().boundingBox();
  expect(after!.width).toBeCloseTo(before!.width);
  expect(after!.y + (await page.evaluate(() => scrollY))).toBeCloseTo(before!.y);
  const genre = page.getByRole("combobox", { name: "Tip sau gen" });
  await genre.press("Enter");
  await expect(page.getByRole("option", { name: "DJ" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(genre).toBeFocused();
  await page.getByRole("link", { name: "Șterge filtrele" }).click();
  await expect(name).toHaveValue("");
  await expect(cards.filter({ hasText: "Ecou Demo" })).toBeVisible();
});

test("county follows country and survives a reload", async ({ page }) => {
  await page.goto("/artisti");
  const select = async (label: string, value: string) => {
    await page.getByRole("combobox", { name: label }).click();
    await page.getByRole("option", { name: value, exact: true }).click();
  };
  await select("Județul", "Cluj");
  await expect(page).toHaveURL(/country=RO&county=Cluj/);
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Județul" })).toContainText("Cluj");
  await select("Țara", "Germania");
  await expect(page).toHaveURL(/country=DE$/);
  await expect(page.getByRole("combobox", { name: "Regiunea" })).toContainText("Toate regiunile");
  await select("Regiunea", "Berlin");
  await expect(page).toHaveURL(/country=DE&county=Berlin/);
  await page.getByRole("link", { name: "Șterge filtrele" }).click();
  await expect(page.getByRole("combobox", { name: "Țara" })).toContainText("România");
});
