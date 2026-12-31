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
  await expect(page.getByText("Muzică pentru evenimentul tău")).toHaveCount(0);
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
  const today = localDateAt(Date.now());
  const target = today.add({ days: 10 });
  const date = target.toString();
  await page.getByRole("combobox", { name: "Tip sau gen" }).click();
  await page.getByRole("option", { name: "Jazz", exact: true }).click();
  await page.locator('[name="q"]').fill("Orbíta");
  await page.getByRole("combobox", { name: "Județul" }).click();
  await page.getByRole("option", { name: "Cluj", exact: true }).click();

  // Pick the date through the custom calendar popover.
  await page.getByRole("button", { name: /Data evenimentului/ }).click();
  const dialog = page.getByRole("dialog", { name: "Data evenimentului" });
  await expect(dialog).toBeVisible();
  if (target.month !== today.month || target.year !== today.year) {
    await dialog.getByRole("button", { name: "›" }).click();
  }
  await dialog.locator(`button[data-date="${date}"]`).click();
  await expect(dialog).toHaveCount(0);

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
  await expect(page.getByRole("link", { name: /Ecou Demo/ })).toBeVisible();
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
  await expect(page.getByRole("option", { name: "Manele", exact: true })).toBeVisible();
  const searchBox = page.getByRole("textbox", { name: "Caută…" });
  if (await searchBox.isVisible()) {
    await searchBox.focus();
    await expect(searchBox).toHaveCSS("outline-style", "none");
  }
  await page.keyboard.press("Escape");
  await expect(genre).toBeFocused();
  await page.getByRole("link", { name: "Șterge filtrele" }).first().click();
  await expect(name).toHaveValue("");
  await expect(cards.filter({ hasText: "Ecou Demo" })).toBeVisible();
});

test("country dropdown supports instant search and foreign destination shows clear callout", async ({ page }) => {
  await page.goto("/artisti");
  const select = async (label: string, search: string | null, value: string) => {
    await page.getByRole("combobox", { name: label }).click();
    if (search) {
      await page.getByRole("textbox").fill(search);
    }
    await page.getByRole("option", { name: value, exact: true }).click();
  };
  await select("Județul", "cluj", "Cluj");
  await expect(page).toHaveURL(/country=RO&county=Cluj/);
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Județul" })).toContainText("Cluj");

  await select("Țara", "germ", "Germania");
  await expect(page).toHaveURL(/country=DE$/);
  await expect(page.getByRole("combobox", { name: "Regiunea" })).toContainText("Toate regiunile");
  await select("Regiunea", "berl", "Berlin");
  await expect(page).toHaveURL(/country=DE&county=Berlin/);

  await page.goto("/artisti?country=AL");
  await expect(page.getByText("Niciun artist cu baza în Albania")).toBeVisible();
  await expect(page.getByText(/Nu am găsit artiști disponibili din Albania/)).toBeVisible();
  await page.getByRole("link", { name: "Șterge filtrele" }).first().click();
  await expect(page.getByRole("combobox", { name: "Țara" })).toContainText("România");
});

test("demo audio preview streams with Range support, shortlist shares multi-platform, OG previews work, and concierge modal opens", async ({ page, request }) => {
  await page.goto("/artisti");

  // 1. Seeded demo audio preview button toggles cleanly and streams HTTP 206 byte ranges.
  const previewBtn = page.getByRole("button", { name: /Ascultă demo — Orbita Demo/ });
  await expect(previewBtn).toBeVisible();
  await previewBtn.click();
  const stopBtn = page.getByRole("button", { name: /Oprește demo — Orbita Demo/ });
  await expect(stopBtn).toBeVisible();
  const rangeRes = await request.get("/api/v1/previews/00000000-0000-4000-8000-000000000111", {
    headers: { Range: "bytes=0-63" },
  });
  expect(rangeRes.status()).toBe(206);
  expect(rangeRes.headers()["content-range"]).toMatch(/^bytes 0-63\/\d+$/);
  await stopBtn.click();

  // 2. Manele genre filter works and surfaces seeded artists.
  await page.getByRole("combobox", { name: "Tip sau gen" }).click();
  await page.getByRole("option", { name: "Manele", exact: true }).click();
  await expect(page).toHaveURL(/genre=manele/);
  await expect(page.getByRole("link", { name: /Taraful Carpați Demo/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Ritm Balcanic Demo/ })).toBeVisible();
  await page.getByRole("link", { name: "Șterge filtrele" }).first().click();

  // 3. Shortlist save, multi-platform Share popover, bottom clearance, and /artisti?shortlist=... compare view.
  await page.getByRole("button", { name: /Salvează în listă — Orbita Demo/ }).click();
  await page.getByRole("button", { name: /Salvează în listă — Ecou Demo/ }).click();
  const bar = page.getByRole("complementary", { name: /2 artiști salvați/ });
  await expect(bar).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const gap = await page.evaluate(() => {
    const bottom = document.querySelector(".roster .performer:last-child")!.getBoundingClientRect().bottom;
    return document.querySelector(".shortlist-bar")!.getBoundingClientRect().top - bottom;
  });
  expect(gap).toBeGreaterThanOrEqual(8);
  expect(gap).toBeLessThan(36);
  await bar.getByRole("button", { name: "Distribuie" }).click();
  const shareDialog = page.getByRole("dialog", { name: /Distribuie lista \(2\)/ });
  await expect(shareDialog).toBeVisible();
  const wa = await shareDialog.getByRole("link", { name: "WhatsApp" }).getAttribute("href");
  const message = new URL(wa!).searchParams.get("text")!;
  expect(message).not.toMatch(/orbita|ecou/i);
  const parts = message.split("\n");
  expect(parts).toHaveLength(2);
  expect(parts[0]).toMatch(/BookingArtisti/);
  const sharedUrl = new URL(parts[1]);
  expect(sharedUrl.pathname).toBe("/artisti");
  expect(sharedUrl.searchParams.has("shortlist")).toBe(true);
  const facebook = shareDialog.getByRole("link", { name: "Facebook" });
  const fb = new URL((await facebook.getAttribute("href"))!);
  expect(fb.searchParams.get("u")).toBe(sharedUrl.href);
  expect(fb.searchParams.has("quote")).toBe(false);
  await facebook.click();
  await expect(shareDialog.getByRole("status")).toContainText("localhost");
  await expect(shareDialog.locator(".share-apps").getByRole("button", { name: "Instagram" })).toBeVisible();
  await expect(shareDialog.locator(".share-apps svg[data-platform]")).toHaveCount(6);
  await expect(shareDialog.locator('svg[data-platform="facebook"]')).toHaveCSS("background-color", "rgb(24, 119, 242)");
  await expect(shareDialog.getByRole("link", { name: "Telegram" })).toBeVisible();
  await expect(shareDialog.getByRole("button", { name: "Copiază link" })).toBeVisible();
  await page.keyboard.press("Escape");
  await bar.getByRole("link", { name: /2 artiști salvați/ }).click();
  await expect(page).toHaveURL(/shortlist=demo-orbita%2Cdemo-ecou|shortlist=demo-orbita,demo-ecou/);
  await expect(page.getByRole("status").getByText(/Selecție de artiști \(2\)/)).toBeVisible();
  await page.getByRole("button", { name: "Golește lista" }).click();
  await expect(bar).toHaveCount(0);
  const crawler = await request.get(sharedUrl.href, {headers: {"user-agent": "facebookexternalhit/1.1"}});
  const head = (await crawler.text()).split("</head>")[0];
  expect(head).toContain(`property="og:url" content="${sharedUrl.href}"`);
  expect(head).toContain('property="og:image"');
  await page.goto(sharedUrl.href);
  await expect(page.locator(".roster .performer")).toHaveCount(2);
  await expect(page.locator('meta[property="og:url"]')).toHaveAttribute("content", sharedUrl.href);
  const imageURL = await page.locator('meta[property="og:image"]').getAttribute("content");
  const listImage = await request.get(imageURL!);
  expect(listImage.status()).toBe(200);
  expect(listImage.headers()["content-type"]).toContain("image/png");

  // 4. Artist profile shows social links, Share button, and rich OG preview PNG.
  await page.goto("/artisti/demo-orbita");
  const checkPlatformRows = async (count: number, rows: number) => {
    const targets = page.locator(".platform-groups > ul a:visible, .artist-listen:visible");
    await expect(targets).toHaveCount(count);
    const boxes = await targets.evaluateAll(elements => elements.map(el => {
      const { top, width, height } = el.getBoundingClientRect();
      return { top, width, height };
    }));
    expect(boxes.every(box => box.width >= 44 && box.height >= 44)).toBe(true);
    expect(new Set(boxes.map(box => box.top)).size).toBe(rows);
    for (const list of await page.locator(".artist-platforms").all()) {
      const tops = await list.locator("a, button").evaluateAll(items => items.map(el => el.getBoundingClientRect().top));
      expect(new Set(tops).size).toBe(1);
    }
    await expect(page.locator('a[href="#availability"]')).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Verifică disponibilitatea" })).toBeVisible();
  };
  for (const width of [320, 375, 440]) {
    await page.setViewportSize({ width, height: 667 });
    await checkPlatformRows(5, 1);
    await expect(page.locator(".platform-more")).toHaveCount(0);
  }
  await expect(page.getByRole("link", { name: "Instagram" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Spotify" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Distribuie" })).toBeVisible();
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute("content", /\/api\/v1\/og\?slug=demo-orbita/);
  const ogRes = await request.get("/api/v1/og?slug=demo-orbita&locale=ro");
  expect(ogRes.status()).toBe(200);
  expect(ogRes.headers()["content-type"]).toContain("image/png");

  // 5. Georgiana Lobonț featured profile: accent-folded search, photo, gallery, demo preview, official links & OG image.
  await page.goto("/");
  await expect(page.locator(".storefront img")).toHaveCount(0);
  await expect(page.locator(".featured-track h3").first()).toHaveText("Georgiana Lobonț");
  await expect(page.locator(".featured-track img").first()).toHaveAttribute("loading", "eager");
  await page.goto("/artisti?q=Lobont");
  await expect(page.getByRole("link", { name: /Georgiana Lobonț/ })).toBeVisible();
  await page.goto("/artisti/georgiana-lobont");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Georgiana Lobonț");
  const avatar = page.getByAltText("Georgiana Lobonț — portret oficial");
  await expect(avatar).toHaveAttribute("loading", "eager");
  await expect(avatar).toHaveJSProperty("complete", true);
  expect(await avatar.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  const gallery = page.getByRole("button", { name: /Deschide galeria pentru Georgiana/ });
  await expect(page.locator(".artist-gallery img")).toHaveCount(0);
  await gallery.click();
  const viewer = page.getByRole("dialog", { name: "Galerie" });
  await expect(viewer.locator("button img")).toHaveCount(3);
  await page.keyboard.press("ArrowRight");
  await expect(viewer.getByRole("button", { name: "Fotografia 2" })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(viewer).not.toBeVisible();
  await expect(page.locator(".artist-listen")).toHaveText("Demo");
  await expect(page.locator(".platform-groups > ul a")).toHaveCount(7);
  for (const link of await page.locator(".platform-groups > ul a").all()) {
    await expect(link).toHaveText(/\S/);
  }
  await expect(page.getByRole("button", { name: /Ascultă demo — Georgiana Lobonț/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "YouTube" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Instagram" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Ascultă pe" }).getByRole("link", { name: "Spotify" })).toBeVisible();
  for (const width of [320, 375, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 667 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const tools = await page.locator(".artist-tools > button")
      .evaluateAll(items => items.map(el => el.getBoundingClientRect().height));
    expect(tools.every(height => height >= 44)).toBe(true);
    await checkPlatformRows(8, width === 1280 ? 1 : 2);
    await expect(page.getByRole("link", { name: "Apple Music" })).toBeVisible();
    await expect(page.getByRole("list", { name: "Urmărește" }).getByRole("link", { name: "TikTok" })).toBeVisible();
  }
  const glOgRes = await request.get("/api/v1/og?slug=georgiana-lobont&locale=ro");
  expect(glOgRes.status()).toBe(200);
  expect(glOgRes.headers()["content-type"]).toContain("image/png");

  // 6. Agency concierge modal opens prefilled from foreign destination fallback.
  await page.goto("/artisti?country=AL");
  await page.getByRole("button", { name: /Cere o alternativă agenției/ }).click();
  const dialog = page.getByRole("dialog", { name: "Cere ajutorul agenției" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Oraș sau zonă")).toHaveValue("Albania");
  await dialog.getByRole("button", { name: "Închide" }).click();
  await expect(dialog).toHaveCount(0);
});

test("mobile sheets use the same close control and dismiss only the active layer", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 720 });
  await page.goto("/artisti?country=AL");
  const close = page.getByRole("button", { name: "Închide", exact: true });
  const genre = page.getByRole("combobox", { name: "Tip sau gen" });
  await genre.click();
  await expect(close).toHaveCSS("width", "44px");
  await expect(close).toHaveCSS("height", "44px");
  await expect(close).toHaveCSS("border-top-width", "0px");
  await page.getByRole("textbox", { name: "Caută…" }).fill("Jazz");
  await page.getByRole("button", { name: "Șterge căutarea" }).click();
  await close.click();
  await expect(genre).toBeFocused();
  await page.getByRole("button", { name: /Cere o alternativă agenției/ }).click();
  const agency = page.getByRole("dialog", { name: "Cere ajutorul agenției" });
  const date = agency.getByRole("button", { name: /Data orientativă/ });
  await date.click();
  const picker = agency.getByRole("dialog", { name: /Data orientativă/ });
  await picker.getByRole("button", { name: "Închide" }).click();
  await expect(date).toBeFocused();
  await date.click();
  await page.keyboard.press("Escape");
  await expect(picker).not.toBeVisible();
  await expect(agency).toBeVisible();
  await close.click();
  await expect(agency).not.toBeVisible();
});

test("mobile catalogue view survives filters and reload without changing the shared URL", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/artisti");
  const cards = page.locator(".roster .performer");
  const columns = () => page.locator(".roster").evaluate(el => getComputedStyle(el).gridTemplateColumns.split(" ").length);
  const grid = page.getByRole("button", { name: "Grilă", exact: true });
  const list = page.getByRole("button", { name: "Listă", exact: true });
  await expect(list).toHaveAttribute("aria-pressed", "true");
  expect(await columns()).toBe(1);
  const count = await cards.count();
  const url = page.url();
  await grid.click();
  await expect(grid).toHaveAttribute("aria-pressed", "true");
  expect(page.url()).toBe(url);
  expect(await columns()).toBe(2);
  await expect(cards).toHaveCount(count);
  await page.reload();
  await expect(grid).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("searchbox", { name: "Nume artist" }).fill("Orbita");
  await expect(cards).toHaveCount(1);
  await expect(grid).toHaveAttribute("aria-pressed", "true");
  await cards.getByRole("button", { name: /Salvează/ }).click();
  await expect(cards.getByRole("button", { name: /Elimină/ })).toHaveAttribute("aria-pressed", "true");
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(grid).toBeHidden();
  await page.setViewportSize({ width: 375, height: 720 });
  await list.click();
  expect(await columns()).toBe(1);
  await expect(cards).toHaveCount(1);
});

test("stopping an artist demo clears the touch highlight and preserves mouse hover", async ({ page }) => {
  await page.goto("/artisti/georgiana-lobont");
  const demo = page.locator(".artist-listen");
  const hover = await page.evaluate(() => matchMedia("(hover: hover)").matches);
  const background = await demo.evaluate(el => getComputedStyle(el).backgroundColor);
  if (hover) {
    await demo.hover();
    await expect(demo).not.toHaveCSS("background-color", background);
    return;
  }
  await demo.tap();
  await expect(demo).toHaveAttribute("aria-pressed", "true");
  await demo.tap();
  await expect(demo).toHaveAttribute("aria-pressed", "false");
  await expect(demo).toHaveCSS("background-color", background);
});
