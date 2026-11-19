import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

async function register(page: Page, username: string) {
  await page.goto("/coop");
  await page.getByRole("button", { name: "Создать аккаунт" }).click();
  await page.getByLabel("Логин", { exact: true }).fill(username);
  await page.getByLabel("Пароль", { exact: true }).fill("test-account-password");
  await page.getByRole("button", { name: "Зарегистрироваться" }).click();
  await expect(page.getByRole("button", { name: "Выйти из аккаунта" })).toBeVisible();
}
test("friends register, accept a request and play one invited match", async ({ browser, baseURL }, info) => {
  test.skip(!process.env.DISTRICT_ACCOUNT_DB || info.project.name !== "desktop", "Requires a server with a test account database");
  test.setTimeout(150_000);
  const id = randomBytes(5).toString("hex");
  const [host, guest] = await Promise.all([1, 2].map(() => browser.newPage({ baseURL })));
  try {
    await Promise.all([register(host, "host_" + id), register(guest, "guest_" + id)]);
    await host.getByLabel("Логин друга").fill("guest_" + id);
    await host.getByRole("button", { name: "Отправить заявку" }).click();
    await guest.getByRole("button", { name: "Принять заявку" }).click();
    await host.getByRole("button", { name: "Пригласить в игру" }).click();
    await guest.getByRole("button", { name: "Принять приглашение" }).click();
    for (const page of [host, guest]) {
      await page.getByRole("button", { name: /Выйти на улицу/ }).click({ timeout: 60000 });
      await expect(page.locator(".district-game")).toHaveAttribute("data-phase", "preparing");
    }
    await guest.getByRole("button", { name: /Встретить грозу/ }).click();
    await guest.getByRole("button", { name: "Да, встретить грозу" }).click();
    for (const page of [host, guest]) await expect(page.locator(".district-game")).toHaveAttribute("data-phase", "storm");
  } finally {
    await Promise.all([host.close(), guest.close()]);
  }
});
