import { test, expect } from "@playwright/test";
const suffix = Date.now();
const baseURL = process.env.PLAYWRIGHT_BASE_URL || "http://localhost:8787";
import { energy } from "./audio-probe";
test("two-party digital audio, local preview, interruption and saved notes", async ({
  browser,
}) => {
  const operator = await browser.newContext({ permissions: ["microphone"] });
  const customer = await browser.newContext({ permissions: ["microphone"] });
  for (const context of [operator, customer])
    await context.addInitScript(() => {
      window.addEventListener("relay:remote-stream", (e: any) => {
        (window as any).__remoteStream = e.detail.stream;
      });
    });
  const op = await operator.newPage();
  const guest = await customer.newPage();
  const errors: string[] = [];
  op.on("pageerror", (e) => errors.push(e.message));
  guest.on("pageerror", (e) => errors.push(e.message));
  await op.goto(baseURL);
  await expect(
    op.getByRole("heading", { name: "BaseWork · Sarah" }),
  ).toBeVisible();
  await op.getByRole("button", { name: "New test call", exact: true }).click();
  await op.getByLabel("Your name").fill("Test Operator");
  await op.getByLabel("Email address").fill(`operator-${suffix}@example.com`);
  await op
    .getByLabel("Password", { exact: true })
    .fill("test-secure-password-2026");
  await op.getByRole("button", { name: "Create account", exact: true }).click();
  await expect(op.getByText("Test Operator", { exact: true })).toBeVisible();
  await op.getByRole("button", { name: "New test call", exact: true }).click();
  await op.getByLabel("Call name").fill("Digital audio verification");
  await op
    .getByRole("button", { name: "Create room & get invitation" })
    .click();
  const link = op.getByLabel("Customer invitation link");
  await expect(link).toBeVisible();
  const invite = await link.inputValue();
  await guest.goto(invite);
  await guest.getByRole("button", { name: "Join call", exact: true }).click();
  await expect(op.locator(".status-pill")).toHaveText("Connected");
  await expect(guest.locator(".guest-status")).toHaveText("Connected");
  expect(await energy(op)).toBeGreaterThan(0.001);
  expect(await energy(guest)).toBeLessThan(0.001);
  await op.getByRole("switch", { name: "Local monitor", exact: true }).click();
  await op
    .getByRole("button", {
      name: "Listen locally: Website meeting pitch",
      exact: true,
    })
    .click();
  expect(await energy(guest, 1200)).toBeLessThan(0.001);
  await op.keyboard.press("Escape");
  await op
    .getByRole("button", { name: "Send Website meeting pitch", exact: true })
    .click();
  expect(await energy(guest, 3500)).toBeGreaterThan(0.005);
  await op
    .getByRole("button", { name: "Stop audio immediately", exact: true })
    .click();
  await expect(op.locator(".status-pill")).toHaveText("Connected");
  expect(await energy(op)).toBeGreaterThan(0.001);
  await op.waitForTimeout(600);
  expect(await energy(guest)).toBeLessThan(0.001);
  await op.getByRole("button", { name: "Mic off", exact: true }).click();
  expect(await energy(guest)).toBeGreaterThan(0.001);
  await op.getByRole("button", { name: "Mic on", exact: true }).click();
  await op
    .getByLabel("Call notes")
    .fill("Needs booking integration. Send proposal.");
  await op.getByLabel("Call outcome").selectOption("Proposal requested");
  await op.getByRole("button", { name: "Save", exact: true }).click();
  await expect(op.getByText("Saved", { exact: true })).toBeVisible();
  await op
    .getByRole("button", {
      name: "Save Website meeting pitch to favorites",
      exact: true,
    })
    .click();
  await op.getByRole("button", { name: "Favorites", exact: true }).click();
  await expect(op.locator(".response-card")).toHaveCount(1);
  await op.screenshot({
    path: "tests/screenshots/connected-desktop.png",
    fullPage: true,
  });
  await op.getByRole("button", { name: "End call", exact: true }).click();
  await expect(guest.locator(".guest-status")).toHaveText("Call ended");
  await op.getByRole("button", { name: "Call history", exact: true }).click();
  await op.getByRole("button", { name: /Digital audio verification/ }).click();
  await expect(op.getByRole("dialog").locator("textarea")).toHaveValue(
    "Needs booking integration. Send proposal.",
  );
  await op.getByRole("button", { name: "Close dialog" }).click();
  await op.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(
    op.getByRole("button", { name: "Sign in", exact: true }).first(),
  ).toBeVisible();
  const ended = await customer.request.post("/api/join", {
    data: {
      roomId: invite.split("/join/")[1].split("#")[0],
      token: invite.split("#")[1],
    },
  });
  expect(ended.status()).toBe(404);
  expect(errors).toEqual([]);
  await operator.close();
  await customer.close();
});
test("responsive library, search and categories", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".response-card")).toHaveCount(36);
  await expect(page.getByRole("button", {name:"Preview Hello",exact:true})).toBeEnabled();
  await expect(page.getByRole("button", {name:"Preview Do you have a website?",exact:true})).toBeEnabled();
  await expect(page.getByRole("button", {name:"Preview Yes",exact:true})).toBeEnabled();
  await expect(page.getByRole("button", {name:"Preview No",exact:true})).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Stop audio immediately", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Stop playing audio", exact: true }),
  ).toBeVisible();
  const bounds = await page.locator(".response-card").first().boundingBox();
  expect(bounds!.height).toBeLessThanOrEqual(50);
  await page.locator('[data-clip-id="pricing"]').hover();
  await expect(
    page.getByRole("region", { name: "Response script" }),
  ).toContainText("The exact cost depends on what you need");
  await page.getByRole("tab", { name: "Objections" }).click();
  await expect(page.locator(".response-card")).toHaveCount(11);
  await page.getByRole("tab", { name: "All responses" }).click();
  await page.getByLabel("Search responses").fill("guarantee");
  await expect(page.locator(".response-card")).toHaveCount(1);
  await page.getByLabel("Search responses").fill("");
  await page.screenshot({
    path: "tests/screenshots/studio-desktop.png",
    fullPage: false,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("button", { name: "Open menu" })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "tests/screenshots/studio-mobile.png",
    fullPage: false,
  });
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("button", { name: "How to test", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Find your flow." }),
  ).toBeVisible();
});
test("account isolation, invitation scope and origin protection", async ({
  playwright,
}) => {
  const a = await playwright.request.newContext({
    baseURL,
  });
  const b = await playwright.request.newContext({
    baseURL,
  });
  const anon = await playwright.request.newContext({
    baseURL,
  });
  expect((await anon.get("/api/rooms")).status()).toBe(401);
  for (const [context, name] of [
    [a, "Alpha"],
    [b, "Bravo"],
  ] as const) {
    const r = await context.post("/api/auth/register", {
      data: {
        name,
        email: `${name}-${suffix}@example.com`,
        password: "test-secure-password-2026",
      },
    });
    expect(r.status()).toBe(201);
    expect(r.headers()["set-cookie"]).toContain("HttpOnly");
  }
  const created = await a.post("/api/rooms", {
    data: { label: "Private room" },
  });
  expect(created.status()).toBe(201);
  const { room, invite } = await created.json();
  expect(
    (
      await b.patch(`/api/rooms/${room.id}`, {
        data: { notes: "unauthorized" },
      })
    ).status(),
  ).toBe(404);
  expect(
    (await anon.post("/api/ice", { data: { roomId: room.id } })).status(),
  ).toBe(401);
  expect(
    (
      await anon.post("/api/join", {
        data: { roomId: room.id, token: "x".repeat(64) },
      })
    ).status(),
  ).toBe(404);
  const joined = await anon.post("/api/join", {
    data: { roomId: room.id, token: invite.split("#")[1] },
  });
  expect(joined.status()).toBe(200);
  const { credential } = await joined.json();
  expect(
    (
      await anon.post("/api/ice", { data: { roomId: room.id, credential } })
    ).status(),
  ).toBe(200);
  expect(
    (
      await a.post("/api/rooms", {
        headers: { Origin: "https://unrelated.example" },
        data: { label: "blocked" },
      })
    ).status(),
  ).toBe(403);
  await a.put("/api/preferences", {
    data: { favorites: ["pricing", "expensive"] },
  });
  expect((await (await a.get("/api/preferences")).json()).favorites).toEqual([
    "pricing",
    "expensive",
  ]);
  expect((await (await b.get("/api/preferences")).json()).favorites).toEqual(
    [],
  );
  await a.delete(`/api/rooms/${room.id}`);
  expect(
    (
      await anon.post("/api/ice", { data: { roomId: room.id, credential } })
    ).status(),
  ).toBe(401);
  await a.post("/api/auth/logout");
  expect((await a.get("/api/rooms")).status()).toBe(401);
  await a.dispose();
  await b.dispose();
  await anon.dispose();
});

test("stop cancels pending playback and Escape works while typing", async ({
  page,
}) => {
  await page.goto("/");
  await page.route("**/audio/sarah-complete-v3/location.mp3", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 900));
    await route.continue();
  });
  await page
    .getByRole("button", {
      name: "Preview Where are you located?",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: "Stop playing audio", exact: true })
    .click();
  await page.waitForTimeout(1400);
  await expect(page.locator(".player")).not.toHaveClass(/has-track/);
  await page
    .getByRole("button", { name: "Preview Website meeting pitch", exact: true })
    .click();
  await expect(page.locator(".player")).toHaveClass(/has-track/);
  await page.getByLabel("Search responses").focus();
  await page.keyboard.press("Escape");
  await expect(page.locator(".player")).not.toHaveClass(/has-track/);
  await expect(
    page.getByRole("button", { name: "Stop playing audio", exact: true }),
  ).toBeVisible();
});
