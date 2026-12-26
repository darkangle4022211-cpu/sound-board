import { test, expect } from "@playwright/test";
import { energy } from "./audio-probe";
const baseURL = process.env.PLAYWRIGHT_BASE_URL || "http://localhost:8787";

test("operator, board and customer work when WebSockets are unavailable", async ({ browser }) => {
  test.setTimeout(120000);
  const operator = await browser.newContext({ permissions: ["microphone"] });
  const customer = await browser.newContext({ permissions: ["microphone"] });
  let roomId = "";
  let droppedOfferResponse = false;
  try {
    for (const context of [operator, customer]) {
      await context.routeWebSocket("**/api/rooms/**/socket*", route => route.close({ code: 1013, reason: "WebSocket unavailable in network test" }));
      await context.addInitScript(() => window.addEventListener("relay:remote-stream", (event: any) => {
        (window as any).__remoteStream = event.detail.stream;
      }));
    }
    await operator.route("**/api/rooms/*/signal", async route => {
      const data = route.request().postDataJSON();
      if (!droppedOfferResponse && data.action === "poll" && data.messages?.some((event: any) => event.message.type === "offer")) {
        droppedOfferResponse = true;
        await route.fetch();
        await route.abort("failed");
      } else await route.continue();
    });
    expect((await operator.request.post(`${baseURL}/api/auth/register`, {data:{name:"Recovery Operator",email:`recovery-${Date.now()}@example.com`,password:"test-secure-password-2026"}})).status()).toBe(201);
    const op = await operator.newPage();
    const guest = await customer.newPage();
    await op.goto(baseURL);
    await expect(op.getByText("Recovery Operator", {exact:true})).toBeVisible();
    await op.getByRole("button", {name:"New test call",exact:true}).click();
    await op.getByRole("button", {name:"Create room & get invitation"}).click();
    const invitation = op.getByLabel("Customer invitation link");
    await expect(invitation).toBeVisible();
    const invite = await invitation.inputValue();
    roomId = new URL(invite).pathname.split("/").pop()!;
    await guest.goto(invite);
    await guest.getByRole("button", {name:"Join call",exact:true}).click();
    await expect(op.locator(".status-pill")).toHaveText("Connected");
    await expect(guest.locator(".guest-status")).toHaveText("Connected");
    await expect(op.getByLabel("Room connection mode")).toHaveText("HTTPS room link");
    await expect(guest.getByLabel("Room connection mode")).toHaveText("HTTPS room link");
    expect(droppedOfferResponse).toBe(true);
    expect(await energy(op)).toBeGreaterThan(0.001);
    await op.getByRole("button", {name:"Mic off",exact:true}).click();
    expect(await energy(guest)).toBeGreaterThan(0.001);
    await op.getByRole("button", {name:"Mic on",exact:true}).click();
    await op.getByRole("switch", {name:"Local monitor",exact:true}).click();
    await op.getByRole("button", {name:"Send Website meeting pitch",exact:true}).click();
    await expect(op.locator('[data-clip-id="opening"] .pad-trigger')).toHaveAttribute("aria-pressed", "true");
    expect(await energy(guest,2000)).toBeGreaterThan(0.005);
    await op.getByRole("button", {name:"Stop audio immediately",exact:true}).click();
    await guest.waitForTimeout(500);
    expect(await energy(guest)).toBeLessThan(0.001);
    expect(await energy(op)).toBeGreaterThan(0.001);
    await op.getByRole("button", {name:"End call",exact:true}).click();
    await expect(guest.locator(".guest-status")).toHaveText("Call ended");
  } finally {
    try {if(roomId) await operator.request.delete(`${baseURL}/api/rooms/${roomId}`);}
    finally {await operator.close();await customer.close();}
  }
});

test("HTTPS room messages enforce admission, scope and retry deduplication", async ({ playwright }) => {
  const operator = await playwright.request.newContext({baseURL});
  const customer = await playwright.request.newContext({baseURL});
  const rooms: string[] = [];
  try {
    expect((await operator.post("/api/auth/register", {data:{name:"Recovery Operator",email:`recovery-${Date.now()}@example.com`,password:"test-secure-password-2026"}})).status()).toBe(201);
    const {room,invite} = await (await operator.post("/api/rooms",{data:{label:"HTTPS scope verification"}})).json();
    rooms.push(room.id);
    const path = `/api/rooms/${room.id}/signal`;
    expect((await customer.post(path,{data:{role:"operator",action:"join"}})).status()).toBe(401);
    expect((await customer.post(path,{data:{role:"customer",action:"join",credential:"invalid"}})).status()).toBe(401);
    const {credential} = await (await customer.post("/api/join",{data:{roomId:room.id,token:invite.split("#")[1]}})).json();
    const opSession = await (await operator.post(path,{data:{role:"operator",action:"join"}})).json();
    const guestSession = await (await customer.post(path,{data:{role:"customer",action:"join",credential}})).json();
    expect(typeof opSession.id).toBe("string");
    expect(typeof guestSession.id).toBe("string");
    expect((await customer.post(path,{data:{role:"customer",action:"poll",id:"wrong",ack:0,messages:[]}})).status()).toBe(409);
    expect((await customer.post(path,{data:{role:"customer",action:"poll",id:guestSession.id,ack:0,messages:[{seq:1,message:{type:"offer",sdp:{}}}]}})).status()).toBe(400);
    const message = {role:"customer",action:"poll",id:guestSession.id,ack:0,messages:[{seq:1,message:{type:"mute",muted:true}}]};
    expect((await customer.post(path,{data:message})).status()).toBe(200);
    expect((await customer.post(path,{data:message})).status()).toBe(200);
    const received = await (await operator.post(path,{data:{role:"operator",action:"poll",id:opSession.id,ack:0,messages:[]}})).json();
    expect(received.messages.filter((event:any)=>event.message.type==="mute")).toHaveLength(1);
    const second = await (await operator.post("/api/rooms",{data:{label:"Other HTTPS room"}})).json();
    rooms.push(second.room.id);
    expect((await customer.post(`/api/rooms/${second.room.id}/signal`,{data:{role:"customer",action:"join",credential}})).status()).toBe(401);
    await operator.delete(`/api/rooms/${room.id}`);
    expect((await customer.post(path,{data:message})).status()).toBe(410);
  } finally {
    try {for(const id of rooms) await operator.delete(`/api/rooms/${id}`);}
    finally {await operator.dispose();await customer.dispose();}
  }
});
