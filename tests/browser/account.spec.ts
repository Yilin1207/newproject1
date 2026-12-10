import { expect, test } from "@playwright/test";

test("guest upgrades a profile and signs back in from another browser context", async ({
  page,
  browser,
  baseURL,
}) => {
  await page.goto("/profile");
  const account = page.getByRole("region", { name: "Аккаунт и друзья" });
  await account.getByRole("button", { name: "Регистрация" }).click();
  const name = "Player" + Date.now();
  const email = name + "@example.test";
  const password = crypto.randomUUID();
  await account.getByLabel("Имя аккаунта").fill(name);
  await account.getByLabel("Почта").fill(email);
  await account.getByLabel("Пароль").fill(password);
  await account.getByRole("button", { name: "Создать аккаунт" }).click();
  await expect(
    account.getByRole("heading", { name, exact: true }),
  ).toBeVisible();
  const other = await browser.newPage({ baseURL });
  try {
    await other.goto("/profile");
    const form = other.getByRole("region", { name: "Аккаунт и друзья" });
    await form.getByLabel("Почта").fill(email);
    await form.getByLabel("Пароль").fill(password);
    await form.getByRole("button", { name: "Войти", exact: true }).click();
    await expect(
      form.getByRole("heading", { name, exact: true }),
    ).toBeVisible();
    await form.getByRole("button", { name: "Выйти из аккаунта" }).click();
    await expect(
      form.getByRole("button", { name: "Регистрация" }),
    ).toBeVisible();
    await page.reload();
    await expect(
      account.getByRole("heading", { name, exact: true }),
    ).toBeVisible();
  } finally {
    await other.close();
  }
});
