import { expect, test } from "@playwright/test";

test("restoring a co-op session blocks entry until the old room is checked", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("district.coop.session", JSON.stringify({
    code: "ABC123", token: "old-session-token",
  })));
  let release!: () => void;
  const restored = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/coop", async route => {
    await restored;
    await route.fulfill({ status: 404, json: { error: "Комната закрыта." } });
  });
  try {
    await page.goto("/coop");
    await expect(page.getByRole("status")).toHaveText("Восстанавливаем подключение…");
    await expect(page.getByRole("button", { name: "Создать комнату на двоих" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Присоединиться", exact: true })).toBeDisabled();
  } finally { release(); }
  await expect(page.getByRole("button", { name: "Создать комнату на двоих" })).toBeEnabled();
  expect(await page.evaluate(() => sessionStorage.getItem("district.coop.session"))).toBeNull();
});

test("invalid stored co-op tickets are cleared without sending a request", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("district.coop.session", JSON.stringify({
    code: 123456, token: "old-session-token",
  })));
  let requests = 0;
  page.on("request", request => { if (request.url().endsWith("/api/coop")) requests++; });
  await page.goto("/coop");
  await expect(page.getByRole("button", { name: "Создать комнату на двоих" })).toBeEnabled();
  expect(await page.evaluate(() => sessionStorage.getItem("district.coop.session"))).toBeNull();
  expect(requests).toBe(0);
});
