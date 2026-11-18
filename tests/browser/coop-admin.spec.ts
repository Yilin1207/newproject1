import { expect, test } from "@playwright/test";

test("two players enter the neighborhood and see the administrator close their room", async ({ browser, baseURL }, info) => {
  test.skip(!process.env.DISTRICT_ADMIN_KEY || info.project.name !== "desktop", "Requires a test server and its admin key");
  test.setTimeout(120_000);
  const [host, guest, admin] = await Promise.all([1, 2, 3].map(() => browser.newPage({ baseURL })));
  try {
    await host.goto("/coop");
    await host.getByRole("button", { name: "Создать комнату на двоих" }).click();
    const code = await host.locator("main strong").innerText();
    await guest.goto("/coop");
    await guest.getByLabel("Код комнаты друга").fill(code);
    await guest.getByRole("button", { name: "Присоединиться" }).click();
    for (const page of [guest, host]) {
      const enter = page.getByRole("button", { name: /Выйти на улицу/ });
      await enter.click({ timeout: 45_000 });
      await expect(page.locator(".district-game")).toHaveAttribute("data-phase", "preparing");
    }
    await admin.goto("/admin");
    await admin.getByLabel("Ключ администратора").fill(process.env.DISTRICT_ADMIN_KEY!);
    await admin.getByRole("button", { name: "Войти", exact: true }).click();
    const row = admin.getByRole("listitem").filter({ hasText: code });
    await expect(row).toContainText("Игроки (2/2)");
    await row.getByRole("button", { name: "Закрыть комнату" }).click();
    await row.getByRole("button", { name: "Да, закрыть" }).click();
    for (const page of [guest, host]) await expect(page.getByText("Комната закрыта.", { exact: true })).toBeVisible();
  } finally {
    await Promise.all([guest, host, admin].map(page => page.close()));
  }
});
