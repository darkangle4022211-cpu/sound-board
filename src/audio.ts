import { api, ApiError } from "./api";
export type Clip = {
  id: string;
  title: string;
  text: string;
  audio: string;
  duration: number;
  category: string;
  tags: string;
  color: string;
  shortcut?: string;
  unavailableReason?: string;
};
export type CallState = {
  status: "idle" | "connecting" | "waiting" | "connected" | "ended" | "error";
  message: string;
  peerPresent: boolean;
  micOn: boolean;
  peerMuted: boolean;
  playing: string | null;
  preview: boolean;
  progress: number;
  duration: number;
  incomingLevel: number;
  outgoingLevel: number;
  relayConfigured: boolean;
  startedAt: number | null;
  remotePlayback: string | null;
  needsAudioGesture: boolean;
};
export const initialState: CallState = {
  status: "idle",
  message: "",
  peerPresent: false,
  micOn: false,
  peerMuted: false,
  playing: null,
  preview: false,
  progress: 0,
  duration: 0,
  incomingLevel: 0,
  outgoingLevel: 0,
  relayConfigured: false,
  startedAt: null,
  remotePlayback: null,
  needsAudioGesture: false,
};
type SignalEvent = {
  type: string; sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit;
  muted?: boolean; title?: string;
};
type HttpSession = {
  roomId: string; role: "operator" | "customer"; id: string;
  cursor: number; next: number; outgoing: {seq: number; message: unknown}[];
  stopped: boolean; inFlight: boolean; timer?: ReturnType<typeof setTimeout>;
  controller?: AbortController; lastSuccess: number; attempt: number;
};
export class CallAudio {
  state = { ...initialState };
  onChange: (s: CallState) => void = () => {};
  onEvent: (text: string) => void = () => {};
  private context?: AudioContext;
  private destination?: MediaStreamAudioDestinationNode;
  private clipGain?: GainNode;
  private monitorGain?: GainNode;
  private micGain?: GainNode;
  private mic?: MediaStream;
  private micSource?: MediaStreamAudioSourceNode;
  private silent?: ConstantSourceNode;
  private pc?: RTCPeerConnection;
  private signal?: HttpSession;
  private remoteAudio?: HTMLAudioElement;
  private remoteSource?: MediaStreamAudioSourceNode;
  private incoming?: AnalyserNode;
  private outgoing?: AnalyserNode;
  private source?: AudioBufferSourceNode;
  private buffers = new Map<string, AudioBuffer>();
  private pending = new Map<string, Promise<AudioBuffer>>();
  private candidates: RTCIceCandidateInit[] = [];
  private configuration?: RTCConfiguration;
  private role: "operator" | "customer" = "operator";
  private raf = 0;
  private negotiationTimer?: ReturnType<typeof setTimeout>;
  private playbackStart = 0;
  private generation = 0;
  private connectionGeneration = 0;
  private closed = false;
  private talking = false;
  private lastMeterUpdate = 0;
  private roomId = "";
  private inputDevice = "";
  private outputDevice = "";
  private monitorVolume = 0.5;
  private callVolume = 1;
  private clipVolume = 0.85;
  private monitor = true;
  private keepAwake = false;
  private wakeEpoch = 0;
  private wakePending = false;
  private wakeLock?: WakeLockSentinel;
  private recoveringAudio = false;
  private previousAudioSessionType?: string;
  private audioSession() {
    return (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  }
  private async requestWakeLock() {
    if (!this.keepAwake || document.visibilityState !== "visible" || this.wakePending ||
        (this.wakeLock && !this.wakeLock.released) || !navigator.wakeLock) return;
    const epoch = this.wakeEpoch;
    this.wakePending = true;
    try {
      const lock = await navigator.wakeLock.request("screen");
      if (!this.keepAwake || epoch !== this.wakeEpoch || document.visibilityState !== "visible") {
        await lock.release();
        return;
      }
      this.wakeLock = lock;
      lock.addEventListener("release", () => {
        if (this.wakeLock === lock) this.wakeLock = undefined;
      });
    } catch {
      // Battery saver, browser policy, and manual locking can refuse a screen lock.
    } finally {
      this.wakePending = false;
      if (this.keepAwake && epoch !== this.wakeEpoch) void this.requestWakeLock();
    }
  }
  private foreground = () => {
    if (!this.keepAwake || document.visibilityState !== "visible") return;
    void this.requestWakeLock();
    void this.recoverAudio();
  };
  private async recoverAudio() {
    if (!this.keepAwake || this.recoveringAudio || document.visibilityState !== "visible") return;
    this.recoveringAudio = true;
    try {
      await this.resumeAudio();
    } catch {
      if (this.keepAwake) this.update({ needsAudioGesture: true });
    } finally {
      this.recoveringAudio = false;
    }
  }
  private startCallLifecycle() {
    this.keepAwake = true;
    document.addEventListener("visibilitychange", this.foreground);
    window.addEventListener("pageshow", this.foreground);
    const session = this.audioSession();
    if (session) {
      try {
        this.previousAudioSessionType = session.type;
        session.type = "play-and-record";
      } catch {}
    }
    void this.requestWakeLock();
  }
  private stopCallLifecycle() {
    this.keepAwake = false;
    this.wakeEpoch++;
    this.recoveringAudio = false;
    document.removeEventListener("visibilitychange", this.foreground);
    window.removeEventListener("pageshow", this.foreground);
    const lock = this.wakeLock;
    this.wakeLock = undefined;
    if (lock) void lock.release().catch(() => {});
    const session = this.audioSession();
    if (session && this.previousAudioSessionType !== undefined) {
      try {
        if (session.type === "play-and-record") session.type = this.previousAudioSessionType;
      } catch {}
    }
    this.previousAudioSessionType = undefined;
  }
  update(patch: Partial<CallState>) {
    if (
      Object.entries(patch).every(
        ([key, value]) => this.state[key as keyof CallState] === value,
      )
    )
      return;
    this.state = { ...this.state, ...patch };
    this.onChange({ ...this.state });
  }
  private async init() {
    if (!this.context || this.context.state === "closed") {
      this.closed = false;
      this.context = new AudioContext();
      this.context.onstatechange = () => {
        const state = this.context?.state as string | undefined;
        if (state === "interrupted" || state === "suspended") this.foreground();
      };
      this.destination = this.context.createMediaStreamDestination();
      this.clipGain = this.context.createGain();
      this.clipGain.gain.value = this.clipVolume;
      this.clipGain.connect(this.destination);
      this.monitorGain = this.context.createGain();
      this.monitorGain.gain.value = this.monitor ? this.monitorVolume : 0;
      this.monitorGain.connect(this.context.destination);
      this.micGain = this.context.createGain();
      this.micGain.gain.value = 0;
      this.micGain.connect(this.destination);
      this.outgoing = this.context.createAnalyser();
      this.outgoing.fftSize = 256;
      const outputSource = this.context.createMediaStreamSource(
        this.destination.stream,
      );
      outputSource.connect(this.outgoing);
      this.silent = this.context.createConstantSource();
      const zero = this.context.createGain();
      zero.gain.value = 0;
      this.silent.connect(zero).connect(this.destination);
      this.silent.start();
      this.remoteAudio = new Audio();
      this.remoteAudio.autoplay = true;
      this.remoteAudio.volume = this.callVolume;
      this.tick();
    }
    await this.context.resume();
  }
  async unlock() {
    await this.init();
  }
  private tick = () => {
    if (this.closed) return;
    if (performance.now() - this.lastMeterUpdate < 80) {
      this.raf = requestAnimationFrame(this.tick);
      return;
    }
    this.lastMeterUpdate = performance.now();
    const level = (analyser?: AnalyserNode) => {
      if (!analyser) return 0;
      const data = new Uint8Array(analyser.fftSize);
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (const x of data) sum += ((x - 128) / 128) ** 2;
      return (
        Math.round(Math.min(1, Math.sqrt(sum / data.length) * 4) * 100) / 100
      );
    };
    const progress =
      this.state.playing && this.context
        ? Math.min(
            this.state.duration,
            this.context.currentTime - this.playbackStart,
          )
        : 0;
    this.update({
      incomingLevel: level(this.incoming),
      outgoingLevel: level(this.outgoing),
      progress,
    });
    this.raf = requestAnimationFrame(this.tick);
  };
  setVolumes({
    monitor,
    monitorVolume,
    callVolume,
    clipVolume,
  }: {
    monitor: boolean;
    monitorVolume: number;
    callVolume: number;
    clipVolume: number;
  }) {
    this.monitor = monitor;
    this.monitorVolume = monitorVolume;
    this.callVolume = callVolume;
    this.clipVolume = clipVolume;
    if (this.monitorGain)
      this.monitorGain.gain.value = monitor ? monitorVolume : 0;
    if (this.clipGain) this.clipGain.gain.value = clipVolume;
    if (this.remoteAudio) this.remoteAudio.volume = callVolume;
  }
  async setDevices(input: string, output: string) {
    if (this.inputDevice !== input && this.mic) {
      await this.setMic(false);
      this.mic.getTracks().forEach((t) => t.stop());
      this.micSource?.disconnect();
      this.mic = undefined;
    }
    this.inputDevice = input;
    this.outputDevice = output;
    if (output && this.remoteAudio && "setSinkId" in this.remoteAudio)
      await (
        this.remoteAudio as HTMLAudioElement & {
          setSinkId(id: string): Promise<void>;
        }
      ).setSinkId(output);
    if (this.context && "setSinkId" in this.context)
      await (
        this.context as AudioContext & { setSinkId(id: string): Promise<void> }
      ).setSinkId(output || "");
  }
  async setMic(on: boolean) {
    await this.init();
    if (on && !this.mic) {
      if (!navigator.mediaDevices?.getUserMedia)
        throw new Error(
          "Microphone access requires HTTPS or localhost and a supported browser.",
        );
      this.mic = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: this.inputDevice ? { exact: this.inputDevice } : undefined,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      this.micSource = this.context!.createMediaStreamSource(this.mic);
      this.micSource.connect(this.micGain!);
    }
    this.mic?.getAudioTracks().forEach((track) => {
      track.enabled = on;
    });
    this.micGain!.gain.value = on ? 1 : 0;
    this.update({ micOn: on });
    this.send({ type: "mute", muted: !on });
  }
  private async buffer(clip: Clip) {
    const key = clip.audio;
    if (this.buffers.has(key)) return this.buffers.get(key)!;
    if (this.pending.has(key)) return this.pending.get(key)!;
    const promise = (async () => {
      const response = await fetch(clip.audio);
      if (
        !response.ok ||
        !response.headers.get("content-type")?.startsWith("audio/")
      )
        throw new Error(
          "This voice clip is unavailable. Please check the audio library.",
        );
      const decoded = await this.context!.decodeAudioData(
        await response.arrayBuffer(),
      );
      this.buffers.set(key, decoded);
      return decoded;
    })();
    this.pending.set(key, promise);
    try {
      return await promise;
    } finally {
      this.pending.delete(key);
    }
  }
  async preload(clips: Clip[]) {
    await this.init();
    const ready = clips.filter(clip => !clip.unavailableReason && clip.audio);
    for (let offset = 0; offset < ready.length && !this.closed; offset += 3) {
      await Promise.allSettled(ready.slice(offset, offset + 3).map(clip => this.buffer(clip)));
    }
  }
  async play(clip: Clip, preview = false) {
    if (clip.unavailableReason) throw new Error(clip.unavailableReason);
    const version = ++this.generation;
    await this.init();
    if (!preview && this.state.status !== "connected")
      throw new Error(
        "Connect a customer before sending a response. Use the preview button to listen locally.",
      );
    const buffer = await this.buffer(clip);
    if (version !== this.generation || this.closed) return;
    this.stop(false);
    const source = this.context!.createBufferSource();
    source.buffer = buffer;
    if (!preview) source.connect(this.clipGain!);
    source.connect(this.monitorGain!);
    // Preview always stays local, even during an active call.
    if (preview && !this.monitor) {
      source.disconnect(this.monitorGain!);
      source.connect(this.context!.destination);
    }
    this.source = source;
    this.playbackStart = this.context!.currentTime;
    this.update({
      playing: clip.id,
      preview,
      duration: buffer.duration,
      progress: 0,
    });
    if (!preview)
      this.send({ type: "playback", title: clip.title, id: clip.id });
    source.onended = () => {
      if (this.source === source) {
        this.source = undefined;
        this.update({ playing: null, progress: 0 });
        if (!preview) this.send({ type: "playback", title: null });
      }
      source.disconnect();
    };
    source.start();
    this.onEvent(`${preview ? "Previewed locally" : "Sent"}: ${clip.title}`);
    window.dispatchEvent(
      new CustomEvent("relay:playback", { detail: { id: clip.id, preview } }),
    );
  }
  stop(invalidate = true) {
    if (invalidate) this.generation++;
    if (this.source) {
      this.source.onended = null;
      try {
        this.source.stop();
      } catch {}
      this.source.disconnect();
      this.source = undefined;
    }
    this.update({ playing: null, progress: 0 });
    if (this.role === "operator") this.send({ type: "playback", title: null });
  }
  private send(data: unknown) {
    const session = this.signal;
    if (!session || session.stopped) return;
    session.outgoing.push({ seq: ++session.next, message: data });
    if (!session.inFlight) {
      clearTimeout(session.timer);
      session.timer = setTimeout(() => void this.pollSignal(session), 20);
    }
  }
  private releaseSignal(session: HttpSession) {
    session.stopped = true;
    clearTimeout(session.timer);
    session.controller?.abort();
    void api(`/rooms/${session.roomId}/signal`, "POST", {
      action: "leave", role: session.role, id: session.id,
    }, { keepalive: true }).catch(() => {});
  }
  private async pollSignal(session: HttpSession) {
    if (session.stopped || this.signal !== session || session.inFlight) return;
    session.inFlight = true;
    const controller = new AbortController();
    session.controller = controller;
    const timeout = setTimeout(() => controller.abort(), 10000);
    let retry = false;
    let received = false;
    try {
      const result = await api<{
        messages: {seq: number; message: SignalEvent}[]; accepted: number;
      }>(`/rooms/${session.roomId}/signal`, "POST", {
        action: "poll", role: session.role, id: session.id,
        ack: session.cursor, messages: session.outgoing.slice(0, 16),
      }, {signal: controller.signal});
      if (session.stopped || this.signal !== session) return;
      received = true;
      session.lastSuccess = Date.now();
      session.outgoing = session.outgoing.filter(event => event.seq > result.accepted);
      for (const event of result.messages) {
        if (session.stopped || this.signal !== session) return;
        if (event.seq <= session.cursor) continue;
        await this.handle(event.message);
        session.cursor = event.seq;
      }
      if (this.state.message.startsWith("Room link interrupted")) {
        this.update({message: "", status: this.pc?.connectionState === "connected"
          ? "connected" : this.state.peerPresent ? "connecting" : "waiting"});
      }
    } catch (error) {
      if (session.stopped || this.signal !== session) return;
      if (received) {
        this.onEvent(`Audio negotiation failed: ${error instanceof Error ? error.message : "Unknown error"}`);
        this.leave();
        this.update({status: "error", message: "Audio negotiation failed. Rejoin this call to retry."});
        return;
      }
      if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408) {
        this.leave();
        this.update({status: error.code === "ENDED" ? "ended" : "error", message: error.message});
        this.onEvent(`Room request failed: ${error.code || error.status}`);
        return;
      }
      retry = true;
      this.onEvent("Room link interrupted; retrying HTTPS");
      this.update({
        message: "Room link interrupted. Retrying automatically…",
        ...(Date.now() - session.lastSuccess > 20000 && this.pc?.connectionState !== "connected"
          ? {status: "error" as const} : {}),
      });
    } finally {
      clearTimeout(timeout);
      session.inFlight = false;
      if (!session.stopped && this.signal === session) {
        session.timer = setTimeout(() => void this.pollSignal(session), retry ? 1000
          : session.outgoing.length ? 20 : this.state.status === "connected" ? 1200 : 400);
      }
    }
  }
  private resetPeer() {
    clearTimeout(this.negotiationTimer);
    if (this.pc) {
      this.pc.onconnectionstatechange = null;
      this.pc.ontrack = null;
      this.pc.onicecandidate = null;
      this.pc.close();
      this.pc = undefined;
    }
    this.remoteSource?.disconnect();
    this.remoteSource = undefined;
    this.incoming = undefined;
    if (this.remoteAudio) {
      this.remoteAudio.pause();
      this.remoteAudio.srcObject = null;
    }
    this.candidates = [];
  }
  private makePeer() {
    this.resetPeer();
    const pc = new RTCPeerConnection(this.configuration);
    this.pc = pc;
    for (const track of this.destination!.stream.getTracks())
      pc.addTrack(track, this.destination!.stream);
    pc.onicecandidate = (event) => {
      if (this.pc === pc && event.candidate)
        this.send({ type: "ice", candidate: event.candidate.toJSON() });
    };
    pc.ontrack = (event) => {
      if (this.pc !== pc) return;
      const stream = event.streams[0] || new MediaStream([event.track]);
      this.remoteAudio!.srcObject = stream;
      this.remoteAudio!.play().catch(() =>
        this.update({ needsAudioGesture: true }),
      );
      this.remoteSource?.disconnect();
      this.incoming = this.context!.createAnalyser();
      this.incoming.fftSize = 256;
      this.remoteSource = this.context!.createMediaStreamSource(stream);
      this.remoteSource.connect(this.incoming);
      window.dispatchEvent(
        new CustomEvent("relay:remote-stream", {
          detail: { stream, roomId: this.roomId },
        }),
      );
    };
    pc.onconnectionstatechange = () => {
      if (this.pc !== pc) return;
      if (pc.connectionState === "connected") {
        clearTimeout(this.negotiationTimer);
        this.update({
          status: "connected",
          message: "",
          startedAt: this.state.startedAt || Date.now(),
        });
        this.onEvent("Digital audio connected");
        this.send({ type: "mute", muted: !this.state.micOn });
      }
      if (pc.connectionState === "failed")
        this.update({
          status: "error",
          message: this.state.relayConfigured
            ? "Audio could not connect. Reconnect to retry."
            : "Audio could not connect on this network. Try another network or configure a TURN relay in deployment settings.",
        });
      if (pc.connectionState === "disconnected")
        this.update({
          status: "connecting",
          message: "Audio interrupted. Attempting to recover…",
        });
    };
    this.negotiationTimer = setTimeout(() => {
      if (this.pc !== pc || pc.connectionState === "connected") return;
      this.update({
        status: "error",
        message: this.state.relayConfigured
          ? "Both participants joined, but audio could not connect. Reconnect to retry."
          : "Both participants joined, but this network could not establish audio. Reconnect to retry. If it keeps failing, a TURN relay is needed.",
      });
    }, 25000);
    return pc;
  }
  async connect(
    roomId: string,
    role: "operator" | "customer",
    credential?: string,
  ) {
    const attempt = ++this.connectionGeneration;
    this.leave(false);
    this.role = role;
    this.roomId = roomId;
    this.startCallLifecycle();
    try {
      await this.init();
      if (attempt !== this.connectionGeneration) return;
      if (role === "customer") await this.setMic(true);
      if (attempt !== this.connectionGeneration) return;
      this.update({
        status: "connecting",
        message: "Connecting to the call…",
        peerPresent: false,
        startedAt: null,
      });
      const result = await api<{
        iceServers: RTCIceServer[];
        relayConfigured: boolean;
      }>("/ice", "POST", { roomId, credential });
      if (attempt !== this.connectionGeneration) return;
      this.configuration = { iceServers: result.iceServers };
      this.update({ relayConfigured: result.relayConfigured });
      const { id } = await api<{id: string}>(`/rooms/${roomId}/signal`, "POST", {
        action: "join", role, credential,
      }, {signal: AbortSignal.timeout(12000)});
      const session: HttpSession = {
        id, roomId, role, cursor: 0, next: 0, outgoing: [], stopped: false,
        inFlight: false, lastSuccess: Date.now(), attempt,
      };
      if (attempt !== this.connectionGeneration) { this.releaseSignal(session); return; }
      this.signal = session;
      this.update({status: "waiting", message: "Waiting for the other participant…"});
      this.onEvent(`${role === "operator" ? "Operator" : "Customer"} joined using HTTPS signaling`);
      void this.pollSignal(session);
      await this.setDevices(this.inputDevice, this.outputDevice);
    } catch (error) {
      if (attempt !== this.connectionGeneration) return;
      this.leave(false);
      this.update({
        status: "error",
        message:
          error instanceof DOMException && error.name === "NotAllowedError"
            ? "Microphone permission was denied. Allow microphone access and try again."
            : error instanceof Error
              ? error.message
              : "Could not start the call.",
      });
      throw error;
    }
  }
  private async handle(value: {
    type: string;
    sdp?: RTCSessionDescriptionInit;
    candidate?: RTCIceCandidateInit;
    muted?: boolean;
    title?: string;
  }) {
    const generation = this.connectionGeneration;
    switch (value.type) {
      case "replaced":
        this.leave();
        this.update({
          status: "error",
          message: "This call was opened in another tab or device. Continue there, or resume here to move it back.",
        });
        break;
      case "peer-joined": {
        this.update({
          peerPresent: true,
          status: "connecting",
          message: "Establishing digital audio…",
        });
        if (this.role === "operator") {
          const pc = this.makePeer();
          await pc.setLocalDescription(await pc.createOffer());
          if (generation !== this.connectionGeneration || this.pc !== pc) return;
          this.send({ type: "offer", sdp: pc.localDescription });
        }
        break;
      }
      case "offer": {
        const queued = this.candidates;
        const pc = this.makePeer();
        this.candidates = queued;
        await pc.setRemoteDescription(value.sdp!);
        if (generation !== this.connectionGeneration || this.pc !== pc) return;
        await pc.setLocalDescription(await pc.createAnswer());
        if (generation !== this.connectionGeneration || this.pc !== pc) return;
        this.send({ type: "answer", sdp: pc.localDescription });
        for (const candidate of this.candidates.splice(0))
          await pc.addIceCandidate(candidate);
        break;
      }
      case "answer":
        if (this.pc) {
          await this.pc.setRemoteDescription(value.sdp!);
          for (const candidate of this.candidates.splice(0))
            await this.pc.addIceCandidate(candidate);
        }
        break;
      case "ice":
        if (value.candidate) {
          if (this.pc?.remoteDescription)
            await this.pc.addIceCandidate(value.candidate);
          else this.candidates.push(value.candidate);
        }
        break;
      case "peer-left":
        this.stop();
        this.resetPeer();
        this.update({
          status: "waiting",
          peerPresent: false,
          peerMuted: false,
          remotePlayback: null,
          message: "The other participant left. Waiting for them to rejoin…",
        });
        this.onEvent("Other participant left");
        break;
      case "ended":
        this.leave();
        this.update({ status: "ended", message: "This call has ended." });
        this.onEvent("Call ended");
        break;
      case "mute":
        this.update({ peerMuted: !!value.muted });
        break;
      case "playback":
        this.update({ remotePlayback: value.title || null });
        break;
    }
  }
  async resumeAudio() {
    await this.context?.resume();
    if (this.context && this.context.state !== "running") {
      this.update({ needsAudioGesture: true });
      return;
    }
    if (this.remoteAudio?.srcObject) await this.remoteAudio.play();
    this.update({ needsAudioGesture: false });
  }
  leave(invalidate = true) {
    if (invalidate) this.connectionGeneration++;
    this.stopCallLifecycle();
    const session = this.signal;
    this.signal = undefined;
    if (session) this.releaseSignal(session);
    this.stop();
    this.resetPeer();
    this.mic?.getTracks().forEach((t) => t.stop());
    this.micSource?.disconnect();
    this.mic = undefined;
    if (this.micGain) this.micGain.gain.value = 0;
    this.update({
      status: "idle",
      micOn: false,
      peerPresent: false,
      startedAt: null,
      remotePlayback: null,
      message: "",
    });
  }
  destroy() {
    this.leave();
    this.closed = true;
    cancelAnimationFrame(this.raf);
    this.silent?.stop();
    this.context?.close();
    this.context = undefined;
    this.buffers.clear();
  }
}
