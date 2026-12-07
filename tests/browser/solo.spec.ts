import { expect, test, type APIResponse } from "@playwright/test";
import { advanceGame, createGame, getOutcome } from "../../src/game/model";

test.use({ launchOptions: { args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] } });

test("solo player can pick up a supply, resume after reload, and finish into profile history", async ({ page, isMobile }) => {
  test.skip(isMobile, "The desktop run exercises the full 3D scene.");
  test.setTimeout(180_000);
  async function json(response: APIResponse) {
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  }
  const api = page.context().request;
  await json(await api.get("/api/profile"));
  const profile = (data: object) => api.post("/api/profile", { data }).then(json);
  await profile({ action: "initialize" });
  await profile({ action: "preferences", values: { quality: "low", reducedMotion: true, volume: 0 } });
  const { room: { code } } = await profile({ action: "createRoom" });
  await profile({ action: "ready", code, matchId: null, ready: true });
  const { name, character, room: { matchId: id } } = await profile({ action: "start", code, matchId: null });

  // A short walk has already brought the player to the water crate.
  const game = advanceGame(createGame(character), 35);
  const position = { x: 2, y: 0, z: 4 };
  const session = await json(await api.post("/api/solo", { data: { action: "start", id, name, character } }));
  await json(await api.post("/api/solo", {
    headers: { Authorization: "Bearer " + session.token }, data: { action: "update", game, id, position, revision: 1 },
  }));

  await page.goto("/lobby");
  const dialog = page.getByRole("dialog", { name: "Игра Наш район" });
  const resume = dialog.getByRole("button", { name: /Продолжить/ });
  await expect(resume).toBeVisible({ timeout: 90_000 });
  await resume.click();
  const acknowledged = page.waitForResponse(response => {
    if (!response.url().endsWith("/api/solo") || response.request().method() !== "POST") return false;
    return response.ok() && response.request().postDataJSON()?.game?.carried === "water";
  });
  await dialog.getByRole("button", { name: /Поднять: питьевая вода/i }).click();
  await acknowledged;
  await page.reload();
  await expect(resume).toBeVisible({ timeout: 60_000 });
  await expect(dialog).toHaveAttribute("data-carried", "water");
  await expect(dialog).toHaveAttribute("data-player-position", /^2\.00,[\d.-]+,4\.00$/);
  await resume.click();
  await dialog.getByRole("button", { name: /Встретить грозу/ }).click();
  await dialog.getByRole("button", { name: "Да, встретить грозу" }).click();
  await expect(dialog.getByText("Результат добавлен в историю профиля.")).toBeVisible({ timeout: 50_000 });
  await page.goto("/profile");
  await expect(page.getByRole("heading", { name: getOutcome(game).title, exact: true })).toHaveCount(1);
  const saved = await json(await api.get("/api/profile"));
  expect(saved.history.map((row: { id: string }) => row.id)).toEqual([id]);
});
