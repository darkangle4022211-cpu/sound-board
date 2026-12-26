import { DurableObject } from "cloudflare:workers";

interface Env {
  DB: D1Database;
  ROOMS: DurableObjectNamespace<CallRoom>;
  ASSETS: Fetcher;
  TURN_KEY_ID?: string;
  TURN_KEY_API_TOKEN?: string;
}
type User = { id: string; email: string; name: string };
type Room = {
  id: string;
  user_id: string;
  label: string;
  created_at: number;
  expires_at: number;
  ended_at: number | null;
  notes: string;
  outcome: string;
};
const encoder = new TextEncoder();
const now = () => Math.floor(Date.now() / 1000);
const json = (data: unknown, status = 200, headers: HeadersInit = {}) =>
  Response.json(data, { status, headers });
const randomToken = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
const hex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
async function hash(value: string) {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}
async function passwordHash(password: string, salt: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  return hex(
    await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        salt: encoder.encode(salt),
        iterations: 100000,
        hash: "SHA-256",
      },
      key,
      256,
    ),
  );
}
function equal(a: string, b: string) {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++)
    difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}
async function body(req: Request): Promise<Record<string, unknown>> {
  if (Number(req.headers.get("content-length") || 0) > 20000)
    throw new Error("Request too large");
  const text = await req.text();
  if (text.length > 20000) throw new Error("Request too large");
  const value = JSON.parse(text);
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid request");
  return value;
}
function cookie(req: Request, value: string, age: number) {
  return `relay_session=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${new URL(req.url).protocol === "https:" ? "; Secure" : ""}`;
}
async function getUser(req: Request, env: Env): Promise<User | null> {
  const token = req.headers
    .get("cookie")
    ?.match(/(?:^|;\s*)relay_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  if (!token) return null;
  return env.DB.prepare(
    "SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON s.user_id = u.id WHERE s.token_hash = ? AND s.expires_at > ?",
  )
    .bind(await hash(token), now())
    .first<User>();
}
async function limit(env: Env, key: string, max: number, seconds: number) {
  const row = await env.DB.prepare(
    "INSERT INTO rate_limits(key, attempts, reset_at) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET attempts = CASE WHEN reset_at <= ? THEN 1 ELSE attempts + 1 END, reset_at = CASE WHEN reset_at <= ? THEN excluded.reset_at ELSE reset_at END RETURNING attempts",
  )
    .bind(key, now() + seconds, now(), now())
    .first<{ attempts: number }>();
  return (row?.attempts || 0) <= max;
}
function validOrigin(req: Request) {
  const origin = req.headers.get("origin");
  return !origin || origin === new URL(req.url).origin;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    if (
      (!["GET", "HEAD"].includes(req.method) || req.headers.get("upgrade")) &&
      !validOrigin(req)
    )
      return json(
        { error: "This request must come from the soundboard website." },
        403,
      );
    try {
      const response = await route(req, env, url);
      if (response.status === 101) return response;
      const headers = new Headers(response.headers);
      headers.set("Cache-Control", "no-store");
      headers.set("X-Content-Type-Options", "nosniff");
      headers.set("Referrer-Policy", "no-referrer");
      return new Response(response.body, { status: response.status, headers });
    } catch (e) {
      if (
        e instanceof SyntaxError ||
        (e instanceof Error &&
          ["Request too large", "Invalid request"].includes(e.message))
      )
        return json({ error: "Invalid request body." }, 400);
      console.error(
        "Request failed",
        e instanceof Error ? e.message : "Unknown error",
      );
      return json({ error: "Something went wrong. Please try again." }, 500);
    }
  },
} satisfies ExportedHandler<Env>;

async function route(req: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname;
  if (path === "/api/health") return json({ ok: true });
  if (path === "/api/auth/register" || path === "/api/auth/login") {
    if (req.method !== "POST")
      return json({ error: "Method not allowed" }, 405);
    const ip = req.headers.get("CF-Connecting-IP") || "local";
    if (!(await limit(env, `auth:${ip}`, 20, 900)))
      return json(
        { error: "Too many attempts. Try again in 15 minutes." },
        429,
      );
    const input = await body(req);
    const email =
      typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
    const password = typeof input.password === "string" ? input.password : "";
    if (
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      email.length > 254 ||
      password.length < 10 ||
      password.length > 128
    )
      return json(
        {
          error:
            "Use a valid email and a password between 10 and 128 characters.",
        },
        400,
      );
    let user: User;
    if (path.endsWith("register")) {
      const name =
        typeof input.name === "string" ? input.name.trim().slice(0, 80) : "";
      if (!name) return json({ error: "Please enter your name." }, 400);
      const salt = randomToken();
      user = { id: crypto.randomUUID(), name, email };
      const digest = await passwordHash(password, salt);
      try {
        await env.DB.prepare(
          "INSERT INTO users(id,email,name,password_hash,salt,created_at) VALUES(?,?,?,?,?,?)",
        )
          .bind(user.id, email, name, digest, salt, now())
          .run();
      } catch (e) {
        if (e instanceof Error && e.message.includes("UNIQUE"))
          return json(
            {
              error:
                "An account with this email already exists. Sign in instead.",
            },
            409,
          );
        throw e;
      }
    } else {
      const row = await env.DB.prepare("SELECT * FROM users WHERE email = ?")
        .bind(email)
        .first<User & { salt: string; password_hash: string }>();
      const calculated = await passwordHash(
        password,
        row?.salt || "unknown-account-padding",
      );
      if (!row || !equal(calculated, row.password_hash))
        return json({ error: "Email or password is incorrect." }, 401);
      user = { id: row.id, email: row.email, name: row.name };
    }
    const token = randomToken();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now()),
      env.DB.prepare("DELETE FROM rate_limits WHERE reset_at <= ?").bind(now()),
      env.DB.prepare(
        "INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)",
      ).bind(await hash(token), user.id, now() + 604800),
    ]);
    return json({ user }, path.endsWith("register") ? 201 : 200, {
      "Set-Cookie": cookie(req, token, 604800),
    });
  }
  if (path === "/api/auth/logout" && req.method === "POST") {
    const token = req.headers
      .get("cookie")
      ?.match(/relay_session=([a-f0-9]{64})/)?.[1];
    if (token)
      await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?")
        .bind(await hash(token))
        .run();
    return json({ ok: true }, 200, { "Set-Cookie": cookie(req, "", 0) });
  }
  const user = await getUser(req, env);
  if (path === "/api/auth/me") return json({ user });
  // Customer exchanges an invitation secret for a short-lived, room-scoped credential.
  if (path === "/api/join" && req.method === "POST") {
    const ip = req.headers.get("CF-Connecting-IP") || "local";
    if (!(await limit(env, `join:${ip}`, 60, 900)))
      return json(
        { error: "Too many attempts. Please wait before trying again." },
        429,
      );
    const { roomId, token } = await body(req);
    if (
      typeof roomId !== "string" ||
      typeof token !== "string" ||
      token.length !== 64
    )
      return json({ error: "Invalid invitation." }, 400);
    const room = await env.DB.prepare(
      "SELECT id,label,created_at,expires_at,ended_at FROM rooms WHERE id = ? AND token_hash = ?",
    )
      .bind(roomId, await hash(token))
      .first<Room>();
    if (!room || room.ended_at || room.expires_at <= now())
      return json(
        {
          error:
            "This invitation has expired or the call has ended. Ask the operator for a new link.",
        },
        404,
      );
    const credential = randomToken();
    const stub = env.ROOMS.get(env.ROOMS.idFromName(room.id));
    await stub.fetch(
      new Request("https://room/credential", {
        method: "POST",
        body: JSON.stringify({
          credential,
          expires: room.expires_at,
          role: "customer",
        }),
      }),
    );
    return json({ room, credential });
  }
  const signalMatch = path.match(/^\/api\/rooms\/([\w-]+)\/signal$/);
  if (signalMatch && req.method === "POST") {
    const input = await body(req);
    const room = await env.DB.prepare("SELECT * FROM rooms WHERE id = ?")
      .bind(signalMatch[1]).first<Room>();
    if (!room) return json({ error: "Room not found.", code: "ENDED" }, 404);
    const role = input.role;
    if (role !== "operator" && role !== "customer")
      return json({ error: "Invalid role." }, 400);
    if (role === "operator" && user?.id !== room.user_id)
      return json({ error: "Sign in to your operator account." }, 401);
    if (room.ended_at || room.expires_at <= now())
      return json({ error: "This call has ended. Ask the operator for a new invitation.", code: "ENDED" }, 410);
    return env.ROOMS.get(env.ROOMS.idFromName(room.id)).fetch(new Request("https://room/signal", {
      method: "POST", body: JSON.stringify({ ...input, expires: room.expires_at }),
    }));
  }
  const socketMatch = path.match(/^\/api\/rooms\/([\w-]+)\/socket$/);
  if (
    socketMatch &&
    req.headers.get("upgrade")?.toLowerCase() === "websocket"
  ) {
    const room = await env.DB.prepare("SELECT * FROM rooms WHERE id = ?")
      .bind(socketMatch[1])
      .first<Room>();
    if (!room || room.ended_at || room.expires_at <= now())
      return json({ error: "Room is not available." }, 404);
    const role = url.searchParams.get("role");
    if (role === "operator" && user?.id !== room.user_id)
      return json({ error: "Sign in to your operator account." }, 401);
    if (role !== "operator" && role !== "customer")
      return json({ error: "Invalid role." }, 400);
    const forwarded = new URL("https://room/socket");
    forwarded.searchParams.set("role", role);
    forwarded.searchParams.set(
      "credential",
      url.searchParams.get("credential") || "",
    );
    forwarded.searchParams.set("expires", String(room.expires_at));
    return env.ROOMS.get(env.ROOMS.idFromName(room.id)).fetch(
      new Request(forwarded, req),
    );
  }
  // ICE credentials are available to authenticated operators or admitted customers only.
  if (path === "/api/ice" && req.method === "POST") {
    const input = await body(req);
    let allowed = false;
    if (typeof input.roomId === "string") {
      const room = await env.DB.prepare("SELECT * FROM rooms WHERE id = ?")
        .bind(input.roomId)
        .first<Room>();
      if (room && !room.ended_at && room.expires_at > now()) {
        allowed = user?.id === room.user_id;
        if (!allowed && typeof input.credential === "string") {
          const checked = await env.ROOMS.get(
            env.ROOMS.idFromName(room.id),
          ).fetch(
            new Request("https://room/check", {
              method: "POST",
              body: JSON.stringify({ credential: input.credential }),
            }),
          );
          allowed = checked.ok;
        }
      }
    }
    if (!allowed) return json({ error: "Join an active call first." }, 401);
    const iceServers: RTCIceServer[] = [
      { urls: "stun:stun.cloudflare.com:3478" },
    ];
    if (env.TURN_KEY_ID && env.TURN_KEY_API_TOKEN) {
      const response = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ ttl: 86400 }),
        },
      );
      if (!response.ok)
        return json(
          {
            error:
              "The configured voice relay could not be reached. Check the TURN configuration.",
          },
          502,
        );
      const result = (await response.json()) as {
        iceServers: RTCIceServer | RTCIceServer[];
      };
      iceServers.push(
        ...(Array.isArray(result.iceServers)
          ? result.iceServers
          : [result.iceServers]),
      );
    }
    return json({
      iceServers,
      relayConfigured: !!(env.TURN_KEY_ID && env.TURN_KEY_API_TOKEN),
    });
  }
  if (!user) return json({ error: "Please sign in to continue." }, 401);
  if (path === "/api/preferences") {
    if (req.method === "GET") {
      const row = await env.DB.prepare(
        "SELECT favorites FROM preferences WHERE user_id = ?",
      )
        .bind(user.id)
        .first<{ favorites: string }>();
      return json({ favorites: row ? JSON.parse(row.favorites) : [] });
    }
    if (req.method === "PUT") {
      const { favorites } = await body(req);
      if (
        !Array.isArray(favorites) ||
        favorites.length > 200 ||
        favorites.some((x) => typeof x !== "string" || x.length > 80)
      )
        return json({ error: "Invalid favorites." }, 400);
      await env.DB.prepare(
        "INSERT INTO preferences(user_id,favorites) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET favorites = excluded.favorites",
      )
        .bind(user.id, JSON.stringify(favorites))
        .run();
      return json({ ok: true });
    }
  }
  if (path === "/api/rooms") {
    if (req.method === "GET") {
      const { results } = await env.DB.prepare(
        "SELECT id,label,created_at,expires_at,ended_at,notes,outcome FROM rooms WHERE user_id = ? ORDER BY created_at DESC LIMIT 100",
      )
        .bind(user.id)
        .all();
      return json({ rooms: results });
    }
    if (req.method === "POST") {
      if (!(await limit(env, `rooms:${user.id}`, 30, 3600)))
        return json(
          { error: "Room limit reached. Try again in an hour." },
          429,
        );
      const input = await body(req);
      const id = crypto.randomUUID();
      const token = randomToken();
      const label =
        typeof input.label === "string" && input.label.trim()
          ? input.label.trim().slice(0, 100)
          : "BaseWork website meeting";
      const room = {
        id,
        label,
        created_at: now(),
        expires_at: now() + 86400,
        ended_at: null,
        notes: "",
        outcome: "In progress",
      };
      await env.DB.prepare(
        "INSERT INTO rooms(id,user_id,token_hash,label,created_at,expires_at) VALUES(?,?,?,?,?,?)",
      )
        .bind(
          id,
          user.id,
          await hash(token),
          label,
          room.created_at,
          room.expires_at,
        )
        .run();
      return json({ room, invite: `${url.origin}/join/${id}#${token}` }, 201);
    }
  }
  const match = path.match(/^\/api\/rooms\/([\w-]+)$/);
  if (match) {
    const room = await env.DB.prepare(
      "SELECT * FROM rooms WHERE id = ? AND user_id = ?",
    )
      .bind(match[1], user.id)
      .first<Room>();
    if (!room) return json({ error: "Call not found." }, 404);
    if (req.method === "PATCH") {
      const input = await body(req);
      const notes =
        typeof input.notes === "string"
          ? input.notes.slice(0, 8000)
          : room.notes;
      const outcomes = [
        "In progress",
        "Proposal requested",
        "Follow up",
        "Won",
        "Not interested",
        "Test complete",
      ];
      const outcome =
        typeof input.outcome === "string" && outcomes.includes(input.outcome)
          ? input.outcome
          : room.outcome;
      await env.DB.prepare(
        "UPDATE rooms SET notes = ?, outcome = ? WHERE id = ?",
      )
        .bind(notes, outcome, room.id)
        .run();
      return json({ ok: true });
    }
    if (req.method === "DELETE") {
      await env.DB.prepare(
        "UPDATE rooms SET ended_at = COALESCE(ended_at, ?) WHERE id = ?",
      )
        .bind(now(), room.id)
        .run();
      await env.ROOMS.get(env.ROOMS.idFromName(room.id)).fetch(
        new Request("https://room/end", { method: "POST" }),
      );
      return json({ ok: true });
    }
  }
  return json({ error: "Endpoint not found." }, 404);
}

type SignalMessage = { type: string; [key: string]: unknown };
type HttpParticipant = {
  id: string; seen: number; accepted: number; next: number;
  count: number; window: number;
  inbox: { seq: number; message: SignalMessage }[];
};
type HttpParticipants = Partial<Record<"operator" | "customer", HttpParticipant>>;

export class CallRoom extends DurableObject<Env> {
  async fetch(req: Request): Promise<Response> {
    return this.ctx.blockConcurrencyWhile(() => this.route(req));
  }
  private async participants() {
    return (await this.ctx.storage.get<HttpParticipants>("httpsParticipants")) || {};
  }
  private async publish(role: "operator" | "customer", message: SignalMessage) {
    for (const ws of this.ctx.getWebSockets(role)) {
      const meta = ws.deserializeAttachment() as { superseded?: boolean };
      if (ws.readyState === 1 && !meta.superseded) {
        try { ws.send(JSON.stringify(message)); } catch {}
      }
    }
    const participants = await this.participants();
    const participant = participants[role];
    if (participant && Date.now() - participant.seen < 120000) {
      participant.inbox.push({ seq: ++participant.next, message });
      participant.inbox = participant.inbox.slice(-256);
      await this.ctx.storage.put("httpsParticipants", participants);
    }
  }
  private hasSocket(role: string) {
    return this.ctx.getWebSockets(role).some(ws =>
      ws.readyState === 1 && !(ws.deserializeAttachment() as { superseded?: boolean }).superseded,
    );
  }
  private async signal(req: Request) {
    const input = await req.json() as {
      role: "operator" | "customer"; action: string; credential?: string;
      id?: string; ack?: number; expires: number;
      messages?: { seq: number; message: SignalMessage }[];
    };
    const { role, action } = input;
    const peer = role === "operator" ? "customer" : "operator";
    if (await this.ctx.storage.get("ended"))
      return json({ error: "This call has ended.", code: "ENDED" }, 410);
    let participants = await this.participants();
    for (const expiredRole of ["operator", "customer"] as const) {
      if (participants[expiredRole] && Date.now() - participants[expiredRole]!.seen >= 120000) {
        delete participants[expiredRole];
        await this.ctx.storage.put("httpsParticipants", participants);
        await this.publish(expiredRole === "operator" ? "customer" : "operator", { type: "peer-left" });
        participants = await this.participants();
      }
    }
    if (action === "join") {
      if (role === "customer" && !(await this.validCredential(input.credential || "")))
        return json({ error: "Your admission expired. Join again using the invitation.", code: "ADMISSION" }, 401);
      const id = randomToken();
      participants[role] = { id, seen: Date.now(), accepted: 0, next: 0, count: 0, window: Date.now(), inbox: [] };
      await this.ctx.storage.put("httpsParticipants", participants);
      for (const old of this.ctx.getWebSockets(role)) {
        const meta = old.deserializeAttachment() as Record<string, unknown>;
        old.serializeAttachment({ ...meta, superseded: true });
        try { old.send(JSON.stringify({ type: "replaced" })); old.close(4001, "Call moved to another connection"); } catch {}
      }
      await this.ctx.storage.setAlarm(input.expires * 1000);
      if (participants[peer] || this.hasSocket(peer)) {
        await this.publish(role, { type: "peer-joined" });
        await this.publish(peer, { type: "peer-joined" });
      }
      return json({ id });
    }
    const participant = participants[role];
    if (!participant)
      return json({ error: "Your room session timed out. Rejoin this call.", code: "REJOIN" }, 409);
    if (typeof input.id !== "string" || !equal(participant.id, input.id))
      return json({ error: "This call was opened in another tab or device. Continue there, or resume here to move it back.", code: "MOVED" }, 409);
    if (action === "leave") {
      delete participants[role];
      await this.ctx.storage.put("httpsParticipants", participants);
      await this.publish(peer, { type: "peer-left" });
      return json({ ok: true });
    }
    if (action !== "poll" || !Array.isArray(input.messages) || input.messages.length > 16)
      return json({ error: "Invalid room request." }, 400);
    participant.seen = Date.now();
    participant.inbox = participant.inbox.filter(event => event.seq > (Number(input.ack) || 0));
    if (Date.now() - participant.window > 10000) {
      participant.count = 0; participant.window = Date.now();
    }
    const accepted: SignalMessage[] = [];
    for (const event of input.messages) {
      if (!Number.isSafeInteger(event.seq) || !event.message || typeof event.message.type !== "string")
        return json({ error: "Invalid room message." }, 400);
      if (event.seq <= participant.accepted) continue;
      if (event.seq !== participant.accepted + 1)
        return json({ error: "Room messages are out of order. Reconnect audio.", code: "ORDER" }, 409);
      if (++participant.count > 150) return json({ error: "Too many room messages. Reconnect audio." }, 429);
      const message = event.message;
      if (!["offer", "answer", "ice", "playback", "mute"].includes(message.type) ||
          (message.type === "offer" && role !== "operator") ||
          (message.type === "answer" && role !== "customer") ||
          (message.type === "playback" && role !== "operator"))
        return json({ error: "Invalid room message for this role." }, 400);
      participant.accepted = event.seq;
      accepted.push(message);
    }
    await this.ctx.storage.put("httpsParticipants", participants);
    for (const message of accepted) await this.publish(peer, message);
    return json({ messages: participant.inbox, accepted: participant.accepted });
  }
  private async route(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/signal" && req.method === "POST") return this.signal(req);
    if (url.pathname === "/credential" && req.method === "POST") {
      const { credential, expires } = (await req.json()) as {
        credential: string;
        expires: number;
      };
      // Only retain the most recent pending invitation exchange. Connected customers keep their slot.
      await this.ctx.storage.put("customerCredential", {
        hash: await hash(credential),
        expires,
      });
      return json({ ok: true });
    }
    if (url.pathname === "/check" && req.method === "POST") {
      const { credential } = (await req.json()) as { credential: string };
      return json({}, (await this.validCredential(credential)) ? 200 : 401);
    }
    if (url.pathname === "/end" && req.method === "POST") {
      await this.ctx.storage.put("ended", true);
      await this.ctx.storage.delete("httpsParticipants");
      for (const ws of this.ctx.getWebSockets()) {
        ws.send(JSON.stringify({ type: "ended" }));
        ws.close(1000, "Call ended");
      }
      return json({ ok: true });
    }
    if (
      url.pathname !== "/socket" ||
      req.headers.get("upgrade")?.toLowerCase() !== "websocket"
    )
      return json({ error: "Not found" }, 404);
    if (await this.ctx.storage.get("ended"))
      return json({ error: "Call ended" }, 410);
    const role = url.searchParams.get("role")!;
    if (
      role === "customer" &&
      !(await this.validCredential(url.searchParams.get("credential") || ""))
    )
      return json({ error: "Invalid invitation credential" }, 401);
    const existing = this.ctx
      .getWebSockets(role)
      .filter((ws) => ws.readyState === 1);
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [role]);
    pair[1].serializeAttachment({ role, count: 0, window: Date.now() });
    const httpParticipants = await this.participants();
    if (httpParticipants[role as "operator" | "customer"]) {
      delete httpParticipants[role as "operator" | "customer"];
      await this.ctx.storage.put("httpsParticipants", httpParticipants);
    }
    // A validated join moves this role here, including when a background tab
    // or a lost network connection still holds its previous socket open.
    for (const old of existing) {
      const meta = old.deserializeAttachment() as Record<string, unknown>;
      old.serializeAttachment({ ...meta, superseded: true });
      try {
        old.send(JSON.stringify({ type: "replaced" }));
        old.close(4001, "Call moved to another connection");
      } catch {}
    }
    const expires = Number(url.searchParams.get("expires"));
    if (Number.isFinite(expires))
      await this.ctx.storage.setAlarm(expires * 1000);
    pair[1].send(JSON.stringify({ type: "welcome", role }));
    const peerRole = role === "operator" ? "customer" : "operator";
    const peers = this.ctx
      .getWebSockets(peerRole)
      .filter((ws) => ws.readyState === 1);
    if (peers.length) {
      pair[1].send(JSON.stringify({ type: "peer-joined" }));
      for (const peer of peers)
        peer.send(JSON.stringify({ type: "peer-joined" }));
    }
    const httpPeer = httpParticipants[peerRole];
    if (httpPeer && Date.now() - httpPeer.seen < 120000) {
      pair[1].send(JSON.stringify({ type: "peer-joined" }));
      await this.publish(peerRole, { type: "peer-joined" });
    }
    return new Response(null, { status: 101, webSocket: pair[0] });
  }
  async validCredential(credential: string) {
    const saved = await this.ctx.storage.get<{ hash: string; expires: number }>(
      "customerCredential",
    );
    return (
      !!saved &&
      saved.expires > now() &&
      equal(await hash(credential), saved.hash)
    );
  }
  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    if (typeof message !== "string" || message.length > 65536) {
      ws.close(1009, "Message too large");
      return;
    }
    const meta = ws.deserializeAttachment() as {
      role: string;
      count: number;
      window: number;
      superseded?: boolean;
    };
    if (meta.superseded) return;
    if (Date.now() - meta.window > 10000) {
      meta.count = 0;
      meta.window = Date.now();
    }
    if (++meta.count > 150) {
      ws.close(1008, "Too many messages");
      return;
    }
    ws.serializeAttachment(meta);
    try {
      const value = JSON.parse(message);
      if (value.type === "ping") {
        ws.send(JSON.stringify({ type: "pong" }));
        return;
      }
      if (!["offer", "answer", "ice", "playback", "mute"].includes(value.type))
        return;
      if (value.type === "playback" && meta.role !== "operator") return;
      if (
        (value.type === "offer" && meta.role !== "operator") ||
        (value.type === "answer" && meta.role !== "customer")
      )
        return;
      await this.publish(meta.role === "operator" ? "customer" : "operator", value);
    } catch {
      ws.close(1003, "Invalid message");
    }
  }
  async webSocketClose(ws: WebSocket) {
    const meta = ws.deserializeAttachment() as { role: string; superseded?: boolean };
    ws.close(1000, "Participant left");
    if (meta.superseded) return;
    const httpParticipants = await this.participants();
    if (httpParticipants[meta.role as "operator" | "customer"]) return;
    // A refreshed tab can reconnect before the old close event arrives.
    // Only announce departure when that role really has no live socket.
    if (
      this.ctx
        .getWebSockets(meta.role)
        .some((other) => other !== ws && other.readyState === 1)
    )
      return;
    await this.publish(meta.role === "operator" ? "customer" : "operator", { type: "peer-left" });
  }
  webSocketError(ws: WebSocket) {
    ws.close(1011, "Connection error");
  }
  async alarm() {
    await this.ctx.storage.put("ended", true);
    await this.ctx.storage.delete("httpsParticipants");
    for (const ws of this.ctx.getWebSockets()) {
      ws.send(JSON.stringify({ type: "ended" }));
      ws.close(1000, "Invitation expired");
    }
  }
}
