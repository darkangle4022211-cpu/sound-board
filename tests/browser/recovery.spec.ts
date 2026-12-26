import { test, expect } from "@playwright/test";
import { energy } from "./audio-probe";
const baseURL = process.env.PLAYWRIGHT_BASE_URL || "http://localhost:8787";
// Public-network retries can include multiple 10-second request deadlines.
test.setTimeout(120000);

test("operator can resume the same call after refreshing the soundboard", async ({
  browser,
}) => {
  const operator = await browser.newContext({ permissions: ["microphone"] });
  const customer = await browser.newContext({ permissions: ["microphone"] });
  let roomId = "";
  try {
    const signup = await operator.request.post(`${baseURL}/api/auth/register`, {
      data: {
        name: "Recovery Operator",
        email: `recovery-${Date.now()}@example.com`,
        password: "test-secure-password-2026",
      },
    });
    expect(signup.status()).toBe(201);
    for (const context of [operator, customer])
      await context.addInitScript(() =>
        window.addEventListener("relay:remote-stream", (event: any) => {
          (window as any).__remoteStream = event.detail.stream;
        }),
      );
    const op = await operator.newPage();
    const guest = await customer.newPage();
    await op.goto(baseURL);
    await expect(
      op.getByText("Recovery Operator", { exact: true }),
    ).toBeVisible();
    await op
      .getByRole("button", { name: "New test call", exact: true })
      .click();
    await op.getByLabel("Call name").fill("Operator refresh verification");
    await op
      .getByRole("button", { name: "Create room & get invitation" })
      .click();
    const invitation = op.getByLabel("Customer invitation link");
    await expect(invitation).toBeVisible();
    const invite = await invitation.inputValue();
    roomId = new URL(invite).pathname.split("/").pop()!;
    await guest.goto(invite);
    await guest
      .getByRole("button", { name: "Test speaker before joining", exact: true })
      .click();
    await expect(
      guest.getByRole("button", { name: "Stop speaker test", exact: true }),
    ).toBeVisible();
    await guest.getByRole("button", { name: "Join call", exact: true }).click();
    await expect(op.locator(".status-pill")).toHaveText("Connected");
    await expect(guest.locator(".guest-status")).toHaveText("Connected");
    await expect(op.getByLabel("Room code")).toHaveText(
      `Room ${roomId.slice(0, 8).toUpperCase()}`,
    );
    await expect(guest.getByLabel("Room code")).toHaveText(
      `Room ${roomId.slice(0, 8).toUpperCase()}`,
    );
    await op.getByLabel("Call notes", { exact: true }).fill("Keep these recovery notes");
    await op.getByRole("button", { name: "Save", exact: true }).click();
    await expect(op.getByRole("button", { name: "Saved", exact: true })).toBeVisible();
    op.once("dialog", (dialog) => dialog.accept());
    await op.reload();
    await expect(guest.locator(".guest-status")).toHaveText(
      "Waiting for your operator",
    );
    await expect(
      op.getByRole("button", { name: "Resume operator", exact: true }),
    ).toBeVisible();
    await expect(op.getByLabel("Customer invitation link")).toHaveValue(invite);
    await expect(op.getByLabel("Call notes", { exact: true })).toHaveValue("Keep these recovery notes");
    await op
      .getByRole("button", { name: "Resume operator", exact: true })
      .click();
    await expect(op.locator(".status-pill")).toHaveText("Connected");
    await expect(guest.locator(".guest-status")).toHaveText("Connected");
    await expect(op.getByLabel("Call notes", { exact: true })).toHaveValue("Keep these recovery notes");
    expect(await energy(op)).toBeGreaterThan(0.001);
    await op
      .getByRole("button", { name: "Send Website meeting pitch", exact: true })
      .click();
    await expect(op.locator('[data-clip-id="opening"] .pad-trigger')).toHaveAttribute("aria-pressed", "true");
    expect(await energy(guest, 2000)).toBeGreaterThan(0.005);
    await op
      .getByRole("button", { name: "Stop audio immediately", exact: true })
      .click();
    await guest.reload();
    await guest.getByRole("button", { name: "Join call", exact: true }).click();
    await expect(op.locator(".status-pill")).toHaveText("Connected");
    await expect(guest.locator(".guest-status")).toHaveText("Connected");
    expect(await energy(op)).toBeGreaterThan(0.001);
    await op.getByRole("button", { name: "Mic off", exact: true }).click();
    expect(await energy(guest)).toBeGreaterThan(0.001);
    await op.getByRole("button", { name: "End call", exact: true }).click();
    await expect(guest.locator(".guest-status")).toHaveText("Call ended");
    await expect(
      op.getByRole("button", { name: "New test call", exact: true }),
    ).toBeEnabled();
    await op.reload();
    await expect(
      op.getByRole("button", { name: "New test call", exact: true }),
    ).toBeEnabled();
    await expect(
      op.getByRole("button", { name: "Resume operator", exact: true }),
    ).toHaveCount(0);
  } finally {
    if (roomId) await operator.request.delete(`${baseURL}/api/rooms/${roomId}`);
    await operator.close();
    await customer.close();
  }
});

test("customer can join first and operator can resume from call history in a new tab", async ({
  browser,
}) => {
  const operator = await browser.newContext({ permissions: ["microphone"] });
  const customer = await browser.newContext({ permissions: ["microphone"] });
  let roomId = "";
  let previousRoomId = "";
  try {
    const signup = await operator.request.post(`${baseURL}/api/auth/register`, {
      data: {
        name: "Recovery Operator",
        email: `recovery-${Date.now()}@example.com`,
        password: "test-secure-password-2026",
      },
    });
    expect(signup.status()).toBe(201);
    const created = await operator.request.post(`${baseURL}/api/rooms`, {
      data: { label: "History recovery verification" },
    });
    expect(created.status()).toBe(201);
    const { room, invite } = await created.json();
    roomId = room.id;
    for (const context of [operator, customer])
      await context.addInitScript(() =>
        window.addEventListener("relay:remote-stream", (event: any) => {
          (window as any).__remoteStream = event.detail.stream;
        }),
      );
    const guest = await customer.newPage();
    await guest.goto(invite);
    await guest.getByRole("button", { name: "Join call", exact: true }).click();
    await expect(guest.locator(".guest-status")).toHaveText(
      "Waiting for your operator",
    );
    const op = await operator.newPage();
    await op.goto(baseURL);
    await expect(
      op.getByText("Recovery Operator", { exact: true }),
    ).toBeVisible();
    await op.getByRole("button", { name: "New test call", exact: true }).click();
    await op.getByLabel("Call name").fill("Other active room");
    await op.getByRole("button", { name: "Create room & get invitation" }).click();
    await expect(op.getByLabel("Customer invitation link")).toBeVisible();
    previousRoomId = new URL(await op.getByLabel("Customer invitation link").inputValue()).pathname.split("/").pop()!;
    await op.getByLabel("Call notes", { exact: true }).fill("Preserve this draft when switching rooms");
    await op.getByRole("button", { name: "Call history", exact: true }).click();
    await op
      .getByRole("button", { name: /History recovery verification/ })
      .click();
    await op
      .getByRole("button", { name: "Resume operator", exact: true })
      .click();
    await expect(op.locator(".status-pill")).toHaveText("Connected");
    await expect(guest.locator(".guest-status")).toHaveText("Connected");
    const history = await (await operator.request.get(`${baseURL}/api/rooms`)).json();
    expect(history.rooms.find((r: any) => r.id === previousRoomId)).toMatchObject({notes: "Preserve this draft when switching rooms", ended_at: null});
    expect(await energy(op)).toBeGreaterThan(0.001);
    await op
      .getByRole("button", { name: "Send Website meeting pitch", exact: true })
      .click();
    await expect(op.locator('[data-clip-id="opening"] .pad-trigger')).toHaveAttribute("aria-pressed", "true");
    expect(await energy(guest, 2000)).toBeGreaterThan(0.005);
    await op
      .getByRole("button", { name: "Stop playing audio", exact: true })
      .click();
    await op.getByRole("button", { name: "End call", exact: true }).click();
    await expect(guest.locator(".guest-status")).toHaveText("Call ended");
  } finally {
    if (roomId) await operator.request.delete(`${baseURL}/api/rooms/${roomId}`);
    if (previousRoomId) await operator.request.delete(`${baseURL}/api/rooms/${previousRoomId}`);
    await operator.close();
    await customer.close();
  }
});

test("an authorized rejoin replaces an old tab and supports repeated calls", async ({ browser }) => {
  test.setTimeout(240000);
  const operator = await browser.newContext({ permissions: ["microphone"] });
  const customer = await browser.newContext({ permissions: ["microphone"] });
  let roomId = "";
  try {
    expect((await operator.request.post(`${baseURL}/api/auth/register`, { data: {
      name: "Recovery Operator", email: `recovery-${Date.now()}@example.com`, password: "test-secure-password-2026",
    } })).status()).toBe(201);
    for (const context of [operator, customer]) await context.addInitScript(() => {
      window.addEventListener("relay:remote-stream", (event: any) => { (window as any).__remoteStream = event.detail.stream; (window as any).__remoteStreamCount = ((window as any).__remoteStreamCount || 0) + 1; });
    });
    const op = await operator.newPage();
    await op.goto(baseURL);
    await expect(op.getByText("Recovery Operator", { exact: true })).toBeVisible();
    await op.getByRole("button", { name: "New test call", exact: true }).click();
    await op.getByRole("button", { name: "Create room & get invitation" }).click();
    const invitation = op.getByLabel("Customer invitation link");
    await expect(invitation).toBeVisible();
    const invite = await invitation.inputValue();
    roomId = new URL(invite).pathname.split("/").pop()!;
    const oldGuest = await customer.newPage();
    await oldGuest.goto(invite);
    await oldGuest.getByRole("button", { name: "Join call", exact: true }).click();
    await expect(oldGuest.locator(".guest-status")).toHaveText("Connected");
    // The original tab remains open, as with a background/stale browser tab.
    const guest = await customer.newPage();
    await guest.goto(invite);
    await guest.getByRole("button", { name: "Join call", exact: true }).click();
    await expect(guest.locator(".guest-status")).toHaveText("Connected");
    await expect(oldGuest.getByText(/call was opened in another tab/)).toBeVisible();
    expect(await energy(op)).toBeGreaterThan(0.001);
    const newOp = await operator.newPage();
    await newOp.goto(baseURL);
    await expect(newOp.getByText("Recovery Operator", { exact: true })).toBeVisible();
    await newOp.getByRole("button", { name: "Call history", exact: true }).click();
    await newOp.getByRole("button", { name: /BaseWork website meeting/ }).click();
    await newOp.getByRole("button", { name: "Resume operator", exact: true }).click();
    await expect(newOp.locator(".status-pill")).toHaveText("Connected");
    await expect(op.getByText(/call was opened in another tab/)).toBeVisible();
    const guestStream = await guest.evaluate(() => (window as any).__remoteStreamCount);
    await guest.getByRole("button", { name: "Reconnect audio", exact: true }).click();
    await expect.poll(() => guest.evaluate(() => (window as any).__remoteStreamCount)).toBeGreaterThan(guestStream);
    await expect(guest.locator(".guest-status")).toHaveText("Connected");
    await expect(newOp.locator(".status-pill")).toHaveText("Connected");
    const operatorStream = await newOp.evaluate(() => (window as any).__remoteStreamCount);
    await newOp.getByRole("button", { name: "Reconnect audio", exact: true }).click();
    await expect.poll(() => newOp.evaluate(() => (window as any).__remoteStreamCount)).toBeGreaterThan(operatorStream);
    await expect(newOp.locator(".status-pill")).toHaveText("Connected");
    expect(await energy(newOp)).toBeGreaterThan(0.001);
    for (let i = 0; i < 3; i++) {
      await guest.getByRole("button", { name: "Leave call", exact: true }).click();
      await guest.getByRole("button", { name: "Rejoin call", exact: true }).click();
      await expect(guest.locator(".guest-status")).toHaveText("Connected");
      await expect(newOp.locator(".status-pill")).toHaveText("Connected");
      expect(await energy(newOp)).toBeGreaterThan(0.001);
    }
    await newOp.getByRole("button", { name: "Send Website meeting pitch", exact: true }).click();
    await expect(newOp.locator('[data-clip-id="opening"] .pad-trigger')).toHaveAttribute("aria-pressed", "true");
    expect(await energy(guest, 1600)).toBeGreaterThan(0.005);
    await newOp.getByRole("button", { name: "Stop audio immediately", exact: true }).click();
    await newOp.getByRole("button", { name: "End call", exact: true }).click();
    await expect(guest.locator(".guest-status")).toHaveText("Call ended");
    await newOp.getByRole("button", { name: "New test call", exact: true }).click();
    await newOp.getByRole("button", { name: "Create room & get invitation" }).click();
    await expect(newOp.getByLabel("Customer invitation link")).not.toHaveValue(invite);
    const nextInvite = await newOp.getByLabel("Customer invitation link").inputValue();
    expect(nextInvite).not.toBe(invite);
    roomId = new URL(nextInvite).pathname.split("/").pop()!;
    await guest.goto(nextInvite);
    await guest.getByRole("button", { name: "Join call", exact: true }).click();
    await expect(guest.locator(".guest-status")).toHaveText("Connected");
    await expect(newOp.locator(".status-pill")).toHaveText("Connected");
    expect(await energy(newOp)).toBeGreaterThan(0.001);
    await newOp.getByRole("button", { name: "End call", exact: true }).click();
  } finally {
    try { if (roomId) await operator.request.delete(`${baseURL}/api/rooms/${roomId}`); }
    finally { await operator.close(); await customer.close(); }
  }
});
