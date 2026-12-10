import { expect, test, type Page } from "@playwright/test";

async function createRoom(page: Page, touch: boolean) {
  const create = page.getByRole("button", { name: "Создать комнату" });
  if (touch) await create.tap();
  else await create.click();
  await expect(page.getByText("Одиночная комната", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Я готов", exact: true })).toBeVisible();
  await expect(create).toHaveCount(0);
}

test("create room responds on loopback URL and survives reload", async ({ page, isMobile }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => {
    if (response.url().includes("/_next/") && response.status() >= 400) {
      errors.push(`${response.status()} ${response.url()}`);
    }
  });
  await page.goto("/lobby");
  await createRoom(page, !!isMobile);
  const roomCode = await page.locator(".lobby-room-bar .font-mono").innerText();
  expect(roomCode).toMatch(/^[A-Z0-9]{6}$/);
  await expect(page.getByRole("button", { name: "Начать игру", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Я готов", exact: true }).click();
  await expect(page.getByRole("button", { name: "Начать игру", exact: true })).toBeEnabled();
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByText(roomCode, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Начать игру", exact: true })).toBeEnabled();
  expect(errors).toEqual([]);
});

test("room remains usable when browser storage is blocked", async ({ page, isMobile }) => {
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => { throw new DOMException("Storage blocked", "SecurityError"); };
  });
  await page.goto("/lobby");
  await createRoom(page, !!isMobile);
  await page.reload();
  await expect(page.getByRole("button", { name: "Я готов", exact: true })).toBeVisible();
});

test("create button waits for the client before accepting input", async ({ page, isMobile }) => {
  let releaseScripts!: () => void;
  const scriptsReady = new Promise<void>((resolve) => { releaseScripts = resolve; });
  await page.route("**/_next/**", async (route) => {
    if (route.request().resourceType() === "script") await scriptsReady;
    await route.continue();
  });
  try {
    await page.goto("/lobby", { waitUntil: "commit" });
    await expect(page.getByRole("button", { name: "Создать комнату" })).toBeDisabled();
    await expect(page.getByText("Загружаем игру…", { exact: true })).toBeVisible();
  } finally {
    releaseScripts();
  }
  await createRoom(page, !!isMobile);
});

test("legacy results import once and a failed profile save keeps the edit for retry", async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("legacy-seeded")) return;
    sessionStorage.setItem("legacy-seeded", "1");
    localStorage.setItem("nash-rayon.frontend.v1", JSON.stringify({
      name: "Старый сосед", character: "ren", notifications: false, reducedMotion: true,
      history: [{ id: "previous-game", date: "2026-11-01T12:00:00Z", title: "Старая история", score: 2, power: "shop" }],
    }));
  });
  await page.goto("/profile");
  const name = page.getByLabel("Как вас называть?");
  await expect(name).toHaveValue("Старый сосед");
  await page.getByRole("button", { name: /^Мои игры/ }).click();
  await expect(page.getByRole("heading", { name: "Старая история" })).toBeVisible();
  await name.fill("Новый сосед");
  await page.route("**/api/profile", async route => {
    if (route.request().method() === "POST") await route.fulfill({ status: 503, json: { error: "Не удалось сохранить изменения." } });
    else await route.continue();
  });
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Не удалось сохранить изменения");
  await expect(name).toHaveValue("Новый сосед");
  await page.unroute("**/api/profile");
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await expect(page.getByText("Профиль сохранён.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(name).toHaveValue("Новый сосед");
  await page.getByRole("button", { name: /^Мои игры/ }).click();
  await expect(page.getByRole("heading", { name: "Старая история" })).toHaveCount(1);
  await page.getByRole("button", { name: "Очистить историю" }).click();
  await page.getByRole("button", { name: "Удалить результаты" }).click();
  await expect(page.getByRole("heading", { name: "Старая история" })).toHaveCount(0);
});

test("a failed profile bootstrap can be retried from the page", async({page})=>{
  await page.route("**/api/profile",route=>route.fulfill({status:503,json:{error:"Связь прервана."}}));
  await page.goto("/profile");
  await expect(page.getByRole("alert").filter({hasText:"Связь прервана."})).toBeVisible();
  await page.unroute("**/api/profile");
  await page.getByRole("button",{name:"Обновить профиль"}).click();
  await expect(page.getByLabel("Как вас называть?")).toBeVisible();
});
