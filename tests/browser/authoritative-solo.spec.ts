import { expect, test } from "@playwright/test";

test.use({
  launchOptions: {
    args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
  },
});
test("a fresh solo lobby plays server actions and saves its ending", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop");
  test.setTimeout(120000);
  await page.goto("/lobby");
  await page
    .getByRole("button", { name: "Создать комнату", exact: true })
    .click();
  await page.getByRole("button", { name: "Я готов", exact: true }).click();
  await page.getByRole("button", { name: "Начать игру", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Игра Наш район" });
  await dialog
    .getByRole("button", { name: /Выйти на улицу/ })
    .click({ timeout: 45000 });
  const action = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/solo/action") &&
      r.request().postDataJSON()?.running === true,
  );
  await action;
  await page.reload();
  await dialog
    .getByRole("button", { name: /Продолжить/ })
    .click({ timeout: 45000 });
  await dialog.getByRole("button", { name: /Встретить грозу/ }).click();
  await dialog.getByRole("button", { name: "Да, встретить грозу" }).click();
  await expect(
    dialog.getByText("Результат добавлен в историю профиля."),
  ).toBeVisible({ timeout: 50000 });
});
