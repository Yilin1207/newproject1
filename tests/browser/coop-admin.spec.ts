import { expect, test } from "@playwright/test";

test("administrator watches a two-player room, messages it, removes a player and closes it", async ({ browser, baseURL }, info) => {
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
    for (const page of [guest,host]) await page.getByRole("button",{name:"Я готов",exact:true}).click();
    await host.getByRole("button",{name:"Начать игру",exact:true}).click();
    for (const page of [guest, host]) {
      const enter = page.getByRole("button", { name: /Выйти на улицу/ });
      await enter.click({ timeout: 45_000 });
      await expect(page.locator(".district-game")).toHaveAttribute("data-phase", "preparing");
    }
    await admin.goto("/admin");
    await admin.getByLabel("Ключ администратора").fill(process.env.DISTRICT_ADMIN_KEY!);
    await admin.getByRole("button", { name: "Войти", exact: true }).click();
    await expect(admin.getByRole("tab", { name: /^Обзор/ })).toHaveAttribute("aria-selected", "true");
    await expect(admin.getByText("Игроки онлайн за последний час")).toBeVisible();

    await admin.keyboard.press("4");
    await expect(admin.getByRole("region", { name: "Журнал событий" })).toContainText(`входит в комнату ${code}`);

    await admin.getByRole("tab", { name: /^Игры/ }).click();
    await admin.getByLabel("Поиск игры").fill(code);
    const row = admin.getByRole("listitem").filter({ hasText: code }).first();
    await expect(row).toContainText("вдвоём · 2/2");
    await expect(row).toContainText("до грозы");
    await row.getByRole("button", { name: `Подробнее про комнату ${code}` }).click();
    await expect(row).toContainText("Игроки (2/2)");

    await row.getByPlaceholder("Сообщение игрокам в комнате…").fill("Держитесь вместе");
    await row.getByRole("button", { name: "Отправить" }).click();
    await expect(host.getByText("Администратор: Держитесь вместе")).toBeVisible();

    await row.getByRole("button", { name: /^Исключить / }).nth(1).click();
    await row.getByRole("button", { name: "Да, исключить" }).click();
    await expect(guest.getByText("Администратор исключил вас из комнаты.")).toBeVisible();
    await expect(host.getByText("Передайте другу код комнаты")).toBeVisible();
    await expect(row).toContainText("Игроки (1/2)");

    await admin.reload();
    await expect(admin.getByRole("tab", { name: /^Игры/ })).toHaveAttribute("aria-selected", "true");
    await expect(row).toContainText("Ожидает игрока");
    await row.getByRole("button", { name: `Подробнее про комнату ${code}` }).click();
    await row.getByRole("button", { name: "Закрыть комнату" }).click();
    await row.getByRole("button", { name: "Да, закрыть" }).click();
    await expect(host.getByText("Комната закрыта.", { exact: true })).toBeVisible();
  } finally {
    await Promise.all([guest, host, admin].map(page => page.close()));
  }
});
