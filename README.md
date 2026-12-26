# Relay — BaseWork / Sarah soundboard

A full-stack manual call simulator built for testing a website-sales soundboard before an AI operator is connected. Operators create accounts; customers join private invitation links without registering.

Public deployment: **https://relay-soundboard.relay-soundboard.workers.dev**. The app uses the configured Cloudflare account and `relay-db` database in `wrangler.jsonc`.

## Features

- 36 BaseWork/Sarah scripts. 31 recordings are playable at a target 185 words per minute; five recordings are unavailable after Sound blocked either the original request or a requested voice correction.
- Private two-person WebRTC calls. A soundboard clip is mixed directly into the outgoing audio stream, independent of local speakers.
- Separate local previews, monitor volume, customer volume, send volume, optional live operator microphone, and immediate stop/replace.
- Compact, color-coded soundboard pads, category groups, a separate full-script preview, keyboard shortcuts, and favorites saved to your account.
- Private call notes, outcomes, history, and JSON export.
- Active-call restoration after a refresh, **Resume operator** from Call history, matching room codes on both screens, and separate microphone/incoming audio meters.
- Expiring customer invitations, scoped room access, hashed passwords, HttpOnly sessions, request rate limits, and same-origin mutation checks.
- Responsive operator studio and a simple customer call screen.

This version does **not** place telephone calls, connect to VICIdial, or include an autonomous AI salesperson. It establishes the manual call and soundboard path first, as agreed. No call recordings or transcripts are stored.

## Local development

Use Node 22 LTS (or a compatible Node 20 release), npm, and Chrome/Chromium.

```bash
npm install
npm run dev
```

Open **http://localhost:8787**. `dev` builds the frontend, applies the local D1 migration, and starts the Cloudflare Worker with local D1 and Durable Objects. Local account data is under `.wrangler/state` and is not production data.

For frontend edits, keep `npm run preview` running on 8787 and run `npm run dev:ui` in another terminal. The Vite server proxies `/api` and WebSockets to the Worker. Rebuild before using the bundled Worker interface again. If you rebuild while `preview` is running, restart `npm run preview` afterward to refresh the local static asset manifest.

## First test

1. Create an operator account and choose **New test call**.
2. Copy the customer invitation. Open it on another device or in a separate browser session, then choose **Join call** and allow microphone access.
3. Wait for both screens to say **Connected**. The operator should hear the customer speaking.
4. Switch **Local monitor** off on the operator screen. Click a response. The customer should still hear it and the outgoing audio meter should move.
5. Use the headphone icon to preview locally; the customer should hear nothing from that preview. Click either permanent red **STOP AUDIO** button or press **Escape** to stop playback. This also cancels a response that is still loading. Customer audio stays connected. A new response replaces the current one.
6. Optionally enable the operator microphone to speak directly. The operator mic starts muted, while the customer mic is enabled on joining.
7. Save notes, choose an outcome, and end the call. Check the saved entry under **Call history**.

Headphones prevent acoustic feedback when devices are near each other. HTTPS is required for microphone access outside localhost. A user click is required to initialize browser audio.

After refreshing the operator page, click **Resume operator** to reconnect to the same room. You can also select an open call in **Call history** and resume it from another tab or browser where you are signed in. The customer keeps using the original invitation. Selecting another open room saves the current draft notes and moves the operator into the selected room; it keeps the previous room open. Compare the **Room code** on both screens to confirm you are in the same call. The operator microphone starts muted again after reconnecting; turn **Mic on** to speak directly.

The current client uses authenticated HTTPS requests for room signaling, with ordered messages, acknowledgments, retries, and room-scoped sessions. WebSockets are not required to join. Both screens show **HTTPS room link** to identify this version. Audio still travels over WebRTC; HTTPS signaling does not replace TURN where NAT/firewall restrictions require a media relay. Legacy WebSocket clients are supported during migration.

The operator preloads playable speech clips during call setup. All recorded clips use the same female reference voice, without pitch shifting or time stretching. Unknown pricing, location, contact-source, ownership, and payment details use neutral wording. The robot question discloses the recorded AI-generated voice.

Both screens offer **Reconnect audio** during an active session. A validated join or resume moves that role to the new connection, replacing any old tab or stale socket. The previous tab stops its audio and displays a message explaining that the call moved. Customer rejoin exchanges the original invitation for a fresh credential. Ending a call closes that room permanently; start a new test call and share its new invitation for another conversation.

The invitation secret lives in the URL fragment, rather than query parameters, to keep it out of ordinary HTTP requests. Treat the full invitation as private. Invitations expire after 24 hours and ending a room invalidates it immediately. Only one active operator and one active customer can occupy a room. Close the previous tab before rejoining as the same role. Customer links are shown only on creation; if lost, end the old room and create a new one.

## Deploy to Cloudflare

This is deployed as **Cloudflare Workers with Static Assets**, D1, and SQLite-backed Durable Objects. Uploading `dist` alone to Cloudflare Pages will not include the backend.

```bash
npx wrangler login
# Only for a new deployment/database:
npx wrangler d1 create relay-db
```

The current deployment already has its account and database IDs configured. For a different account, replace those IDs with your own. Then:

```bash
npm run db:remote
npm run deploy
```

Wrangler prints your `https://relay-soundboard.<your-subdomain>.workers.dev` URL. Operator and customer use this application URL; your friend's application can be hosted separately. Operator and customer accounts on localhost do not transfer to production.

The UI, D1, and SQLite Durable Objects are compatible with Cloudflare's Free plan within its quotas. There is no paid live speech-generation dependency: the included clips are prerecorded. Usage beyond service limits, optional relay service, domains, and any later AI integration can have their own costs. Check your Cloudflare account's current limits before broader use.

### Signing in through a different browser

If the normal OAuth redirect shows `localhost refused to connect`, use device-code authentication with Wrangler 4.119 or newer. The following command runs a compatible Node runtime and CLI without changing the project dependencies:

```bash
npx --yes --package=node@22 --package=wrangler@4.177.0 -c 'wrangler login --device --browser=false'
```

Copy the verification address into your own browser, enter the code, and approve Wrangler. Keep the command running until it reports success. No Google password needs to be entered in chat.

### TURN for calls across restrictive networks

Without TURN, direct WebRTC connections work on many networks but cannot be guaranteed across all NAT/firewall combinations. Configure TURN before relying on remote tests:

1. Create a TURN key in **Cloudflare dashboard → Realtime → TURN Server**.
2. Store its key ID and **key secret** as Worker secrets. The key secret is not your Cloudflare account API token.

```bash
npx wrangler secret put TURN_KEY_ID
npx wrangler secret put TURN_KEY_API_TOKEN
```

For local tests, copy `.dev.vars.example` to `.dev.vars` and add those values. Never put secrets in frontend source. The backend issues temporary ICE credentials only to an admitted customer or that room's operator. The client displays a helpful error if a connection fails or the configured relay cannot be reached.

Cloudflare documentation: [Workers static assets](https://developers.cloudflare.com/workers/static-assets/), [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/), [Durable Object WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/), [TURN credentials](https://developers.cloudflare.com/realtime/turn/generate-credentials/), [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/).

## Connect your friend's app later

The current manual operator surface provides stable selectors:

```js
// A card has data-clip-id="pricing" and a labeled play button.
document.querySelector('[data-clip-id="pricing"] [data-action="play"]').click();
```

Within the operator page, these browser events are available:

```js
window.addEventListener("relay:remote-stream", (event) => {
  const { stream, roomId } = event.detail; // Customer's incoming MediaStream
});
window.addEventListener("relay:playback", (event) => {
  const { id, preview } = event.detail;
});
```

These are same-page integration hooks, not a cross-origin API. Another website cannot read a page's audio or click its buttons merely because it has its URL. Your friend must implement authorized browser automation, or the two apps must agree on an explicit, authenticated audio/control bridge. Do not expose the incoming stream or room secrets to arbitrary origins. Authentication and an initial audio-enabling gesture are still required unless handled by the authorized automation environment.

For VICIdial migration, independently verify the target installation's agent soundboard buttons and its actual incoming-audio capture path. This simulator intentionally uses browser WebRTC mixing; VICIdial commonly uses an Asterisk server. Success here validates this simulator's flow and does not establish VICIdial compatibility.

## Project layout

- `src/main.tsx`: operator studio, account UI, customer view, settings, and guide.
- `src/audio.ts`: Web Audio mixing, direct send, monitoring, and WebRTC lifecycle.
- `src/library.json`: response scripts and audio metadata.
- `worker/index.ts`: authentication, D1 routes, TURN credentials, room signaling Durable Object.
- `migrations/0001_init.sql`: database schema.
- `public/audio`: bundled, AI-generated response MP3s.
- `audio-source`: original generated WAVs and matching continuation files; kept locally and excluded from deployment/git.
- `scripts/prepare-basework-voice.py`: exports independent female speech takes, preserves natural internal pauses, trims clip boundaries, and matches loudness. Private masters and continuation files stay in `audio-source`; retired responses are not in the public bank.

The library's prices, licenses, support terms, and performance commitments are deliberately non-specific. Review them against your actual offer before real client use. A disclosure response and customer-page notice identify the AI-generated prerecorded voice. Declined offers are handled respectfully.

## Verification

```bash
npm run build
npm test
# Start npm run preview in another terminal first:
npm run test:e2e
```

To verify the deployed app, run `PLAYWRIGHT_BASE_URL=https://relay-soundboard.relay-soundboard.workers.dev npm run test:e2e`.

The browser tests use fake microphones and separate operator/customer contexts. Recovery tests also cover refreshing either participant, restoring an active room, joining as the customer first, resuming an open room from Call history, replacing old tabs for either role, reconnecting audio, repeated leave/rejoin attempts, and starting a second call. These controlled tests do not guarantee direct peer-to-peer connectivity between every pair of external networks; configure TURN when needed. They measure incoming audio energy to verify that local preview stays private, clips reach the customer with local monitoring off, Escape interrupts playback, and a live mic can be toggled. They also check notes, favorites, logout, account isolation, and invitation scope. The HTTPS tests block WebSockets on both sides and discard a response after an offer has been committed, then verify retry deduplication, incoming audio, and interruption. Room admission, role restrictions, and cross-room credentials are tested separately. Set `CHROME_PATH` to your Chromium executable if it differs from `/opt/google/chrome/chrome`.

### Deployment verification

The HTTPS transport was verified at deployment `ab5e5b6f-54cc-415a-af9c-afef46545b4a`. All nine browser checks passed across live verification runs. They cover two-party digital audio, private previews, instant stop, microphone controls, notes, favorites, account isolation, invitation scope, refresh recovery, history-based switching between rooms, replacing old tabs, repeated rejoins, a second call, blocked WebSockets, a lost committed response, and HTTPS admission/message deduplication. Audio assertions wait for actual clip playback before measuring the received stream, including a first download from the public site. Public-network checks allow the room protocol's request retries to complete.

An additional self-contained check used two independent Chrome processes and prerecorded spoken microphone input. Customer speech reached the operator, operator microphone speech reached the customer, and the board reached the customer with local monitoring disabled. Stop reduced the customer's received audio to silence while customer speech continued reaching the operator. Speech also arrived after leaving and rejoining. Evidence is saved under `tests/verification/`: the JSON report, screenshots, and short received synthetic speech recordings. These are test captures made by the verification script; the application does not add a call-recording feature.

Run that optional check with `node scripts/verify-live-voices.mjs` after preparing `/tmp/relay-customer-voice.wav` from `public/audio/basework-female-v1/more-detail.mp3` and `/tmp/relay-operator-voice.wav` from `public/audio/basework-female-v1/who.mp3`, both mono 48 kHz WAV. The script creates a synthetic test account and room, ends its room, and closes both browsers. Remove synthetic test accounts after public verification.

The isolated test browser used an explicit `PLAYWRIGHT_HOST_RESOLVER_RULES` mapping to a resolved Cloudflare IPv4 address; the test process also used a temporary DNS override for API requests. TLS certificate validation stayed enabled. These overrides affect only the test environment. The tests use prerecorded or simulated microphone input; they do not establish connectivity between every pair of external networks. TURN remains available through the documented deployment secrets for networks requiring a media relay.

### BaseWork / Sam voice bank

The current bank contains exactly the supplied response set plus the full meeting pitch, more-detail response, website follow-up, and Hello/No/Yes: 36 scripts total. All 34 available recordings use one catalog female reference voice, with natural internal pauses retained and loudness normalized. Yes and No last approximately 0.28 and 0.39 seconds. No pitch shifting or time stretching is used. The standalone Hello and website follow-up were blocked by Sound and are explicitly disabled; no old recording or browser speech fallback fills those buttons. The robot question truthfully describes the prerecorded AI-generated voice. Missing business details use the user's chosen neutral wording.

The previous public voice bank was retired to private source storage. Build, script/audio integrity checks, and all four main local browser checks passed, including two-party soundboard delivery and interruption. The short recordings were checked for valid decoding, duration, volume, and asset mapping; subjective human likeness remains a listening judgment.

BaseWork/Sam bank deployed as `e179151f-0d28-43ea-9716-e042a0382175`. Both data/audio integrity tests and all four main browser tests passed locally; all four main browser tests also passed on the public HTTPS site. The public voice manifest confirms 34 recorded clips and the two unavailable buttons.

### Requested Sarah, speed, and phone-sleep fixes

The active `sarah-fast-v2` bank uses pitch-preserving tempo processing to target about 185 words per minute. The main pitch is 10.71 seconds, previously 13.75 seconds; Yes and No remain brief. An acoustic consistency check identified four much lower-register takes. The Sarah disclosure correction succeeded; Sound blocked the identity, short reason-for-calling, and interested-closing corrections, so those lower-register takes are not used by the current bank. The two previously blocked recordings remain unavailable. Their scripts remain visible. Audio buffers are keyed by the versioned audio URL to prevent reuse across banks.

Active calls acquire a Screen Wake Lock where supported, release it on hangup, and reacquire it after returning to a visible page. An interrupted or suspended AudioContext is resumed when possible; the existing enable-audio control remains available if a gesture is required. The Audio Session API is set to play-and-record during calls where available and restored afterward. Browsers and operating systems can still suspend audio after a manual screen lock or deny wake lock in battery-saving mode. This is idle-sleep prevention and interruption recovery, not a promise of unrestricted locked-screen background operation. See [Screen Wake Lock](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API) and [AudioContext interruption](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/state).

The build, audio integrity checks, all four main browser checks, and two new wake-lock/interruption checks passed locally. Wake-lock tests use a mocked browser wake-lock interface and a real AudioContext suspend/resume; they do not physically lock a handset.

Sarah/speed/phone-lifecycle deployment: `f589b2f0-7723-45f7-a734-cb3de6f226e3`. Both audio/script integrity checks and all six selected browser tests passed locally; the same six browser checks passed on the public HTTPS site. The five unavailable recordings are explicit limitations of the delivered bank.
