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
  if (process.env.ASK_DEMO === "true") {
    await page.getByRole("button", { name: "Nuntă", exact: true }).click();
    await page.getByRole("button", { name: /Recomandă-mi artiști/ }).click();
    await expect(page.getByText(/Iată câțiva/)).toBeVisible();
    await expect(page.getByText("Potrivit pentru acest tip de eveniment").first()).toBeVisible();
    await page.getByRole("button", { name: "Caută după nume sau dată" }).click();
  }
  for (const width of [320, 360, 375, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(width)).toBe(
      true,
    );
  }
  const date = localDateAt(Date.now()).add({ days: 10 }).toString();
  await page.locator('[name="genre"]').selectOption("");
  await page.locator('[name="q"]').fill("Orbíta");
  await page.locator('[name="city"]').fill("Cluj");
  await page.locator('[name="date"]').fill(date);
  await page.locator('[name="q"]').press("Enter");
  await expect(page).toHaveURL(new RegExp("artisti.*date=" + date));
  await expect(page.getByRole("link", { name: /Ecou Demo/ })).toHaveCount(0);
  await page.getByRole("link", { name: "English" }).click();
  await expect(page.locator('[name="city"]')).toHaveValue("Cluj");
  await expect(page.locator("meta[name=robots]")).toHaveAttribute("content", /noindex/);
  await page.locator('[name="q"]').fill("Ecou");
  await expect(page.getByRole("link", { name: /Ecou Demo/ })).toHaveAttribute(
    "href",
    new RegExp("date=" + date),
  );
  await page.getByRole("link", { name: /Ecou Demo/ }).click();
  await expect(
    page
      .locator("button[aria-pressed=true]")
      .filter({ hasText: String(Number(date.slice(-2))) })
      .first(),
  ).toBeVisible();
});
