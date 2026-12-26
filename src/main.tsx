import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  AudioLines,
  BookOpen,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Clipboard,
  Clock3,
  Copy,
  ExternalLink,
  Headphones,
  History,
  Info,
  Keyboard,
  Link2,
  LoaderCircle,
  LogOut,
  Menu,
  Mic,
  MicOff,
  MoreHorizontal,
  Phone,
  PhoneCall,
  PhoneOff,
  Play,
  Plus,
  Radio,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Star,
  Volume2,
  VolumeX,
  Waves,
  X,
} from "lucide-react";
import library from "./library.json";
import { api, type Room, type User } from "./api";
import { CallAudio, initialState, type CallState, type Clip } from "./audio";
import "./style.css";

const clips: Clip[] = library;
const openingClip = clips.find(c => c.id === "opening" && !c.unavailableReason) || clips.find(c => !c.unavailableReason) || clips[0];
const operatorSessionKey = "relay.operator-call";
type OperatorSession = { userId: string; roomId: string; invite: string };
function readOperatorSession(): OperatorSession | null {
  try {
    const saved = JSON.parse(
      sessionStorage.getItem(operatorSessionKey) || "null",
    );
    if (
      !saved ||
      typeof saved.userId !== "string" ||
      typeof saved.roomId !== "string"
    )
      return null;
    let invite = "";
    if (typeof saved.invite === "string" && saved.invite) {
      const url = new URL(saved.invite);
      if (
        url.origin === location.origin &&
        url.pathname === `/join/${saved.roomId}` &&
        /^#[a-f0-9]{64}$/.test(url.hash)
      )
        invite = url.href;
    }
    return { userId: saved.userId, roomId: saved.roomId, invite };
  } catch {
    return null;
  }
}
function rememberOperatorSession(value: OperatorSession | null) {
  try {
    if (value)
      sessionStorage.setItem(operatorSessionKey, JSON.stringify(value));
    else sessionStorage.removeItem(operatorSessionKey);
  } catch {
    /* The call still works when tab storage is unavailable. */
  }
}
const categories = ["All responses", ...new Set(clips.map(clip => clip.category))];
const categoryColors: Record<string, string> = {
  "Quick replies": "gray",
  Introduction: "green",
  Objections: "peach",
  "Service questions": "blue",
  Closing: "purple",
};
const time = (value: number) =>
  `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, "0")}`;
const date = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
function useAudio() {
  const engine = useMemo(() => new CallAudio(), []);
  const [state, setState] = useState<CallState>({ ...initialState });
  const [events, setEvents] = useState<{ text: string; at: number }[]>([]);
  useEffect(() => {
    engine.onChange = setState;
    engine.onEvent = (text) =>
      setEvents((items) => [{ text, at: Date.now() }, ...items].slice(0, 80));
    const leavePage = () => engine.leave();
    window.addEventListener("pagehide", leavePage);
    return () => {
      window.removeEventListener("pagehide", leavePage);
      engine.destroy();
    };
  }, [engine]);
  return { engine, state, events, setEvents };
}
function Meter({
  level = 0,
  active = false,
  bars = 24,
}: {
  level?: number;
  active?: boolean;
  bars?: number;
}) {
  return (
    <div
      className={`meter ${active ? "active" : ""}`}
      aria-label={`Audio level ${Math.round(level * 100)} percent`}
    >
      {Array.from({ length: bars }, (_, i) => (
        <i
          key={i}
          style={{
            height: `${7 + ((i * 17 + 3) % 23)}px`,
            opacity: level > i / bars ? 1 : 0.16,
          }}
        />
      ))}
    </div>
  );
}
function Brand({ light = false }: { light?: boolean }) {
  return (
    <div className={`brand ${light ? "light" : ""}`}>
      <span className="brand-icon">
        <AudioLines size={23} />
      </span>
      <span>
        relay<span className="brand-dot">.</span>
      </span>
    </div>
  );
}
function App() {
  const guestMatch = location.pathname.match(/^\/join\/([\w-]+)$/);
  return guestMatch ? <Customer roomId={guestMatch[1]} /> : <Studio />;
}
function Studio() {
  const { engine, state, events, setEvents } = useAudio();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [auth, setAuth] = useState<"login" | "register" | null>(null);
  const [view, setView] = useState("soundboard");
  const [category, setCategory] = useState("All responses");
  const [inspectedClip, setInspectedClip] = useState<Clip>(openingClip);
  const [search, setSearch] = useState("");
  const [favorites, setFavorites] = useState<string[]>([]);
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [activeRoom, setActiveRoom] = useState<Room | null>(null);
  const [invite, setInvite] = useState("");
  const [rooms, setRooms] = useState<Room[]>([]);
  const [notes, setNotes] = useState("");
  const [outcome, setOutcome] = useState("In progress");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [restoringCall, setRestoringCall] = useState(false);
  const [toast, setToast] = useState("");
  const [modal, setModal] = useState<"create" | "shortcuts" | null>(null);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [monitor, setMonitor] = useState(true);
  const [monitorVolume, setMonitorVolume] = useState(0.5);
  const [callVolume, setCallVolume] = useState(1);
  const [clipVolume, setClipVolume] = useState(0.85);
  const [tick, setTick] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  function notify(message: string) {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 5000);
  }
  const action = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Something went wrong.");
    }
  };
  async function loadRooms() {
    const data = await api<{ rooms: Room[] }>("/rooms");
    setRooms(data.rooms);
    return data.rooms;
  }
  useEffect(() => {
    api<{ user: User | null }>("/auth/me")
      .then((data) => setUser(data.user))
      .catch(() =>
        notify(
          "The server is unavailable. You can still browse and preview responses.",
        ),
      )
      .finally(() => setLoading(false));
    return () => clearTimeout(toastTimer.current);
  }, []);
  useEffect(() => {
    if (!user) {
      setRooms([]);
      setFavorites([]);
      return;
    }
    let cancelled = false;
    const savedCall = readOperatorSession();
    setRestoringCall(true);
    Promise.all([
      api<{ favorites: string[] }>("/preferences"),
      api<{ rooms: Room[] }>("/rooms"),
    ])
      .then(([preferences, history]) => {
        if (cancelled) return;
        setFavorites(preferences.favorites);
        setRooms(history.rooms);
        if (savedCall?.userId === user.id) {
          const room = history.rooms.find(
            (r) =>
              r.id === savedCall.roomId &&
              !r.ended_at &&
              r.expires_at > Date.now() / 1000,
          );
          if (room) {
            setActiveRoom(room);
            setInvite(savedCall.invite);
            setNotes(room.notes);
            setOutcome(room.outcome);
          } else rememberOperatorSession(null);
        }
      })
      .catch((error) => {
        if (!cancelled)
          notify(
            error instanceof Error
              ? error.message
              : "Unable to restore your workspace.",
          );
      })
      .finally(() => {
        if (!cancelled) setRestoringCall(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);
  useEffect(() => {
    if (!user || !activeRoom) return;
    if (activeRoom.ended_at) {
      if (readOperatorSession()?.roomId === activeRoom.id)
        rememberOperatorSession(null);
    } else {
      rememberOperatorSession({
        userId: user.id,
        roomId: activeRoom.id,
        invite,
      });
    }
  }, [user?.id, activeRoom?.id, activeRoom?.ended_at, invite]);
  useEffect(() => {
    engine.setVolumes({ monitor, monitorVolume, callVolume, clipVolume });
  }, [engine, monitor, monitorVolume, callVolume, clipVolume]);
  useEffect(() => {
    const id = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    if (!saved) return;
    const id = setTimeout(() => setSaved(false), 2500);
    return () => clearTimeout(id);
  }, [saved]);
  const filtered = clips.filter(
    (c) =>
      (category === "All responses" || c.category === category) &&
      (!onlyFavorites || favorites.includes(c.id)) &&
      `${c.title} ${c.text} ${c.tags}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const current = clips.find((c) => c.id === state.playing);
  const elapsed = state.startedAt
    ? Math.floor((Date.now() - state.startedAt) / 1000)
    : 0;
  const inCall = ["connecting", "waiting", "connected"].includes(state.status);
  function selectView(value: string) {
    setView(value);
    setMobileMenu(false);
    if (value === "history" && user) action(loadRooms);
  }
  function requestCall() {
    if (loading || restoringCall) return;
    if (!user) {
      setAuth("register");
      return;
    }
    setModal("create");
  }
  async function createCall(label: string) {
    setBusy(true);
    try {
      await engine.unlock();
      void engine.preload(clips).catch(() => {});
      const result = await api<{ room: Room; invite: string }>(
        "/rooms",
        "POST",
        { label },
      );
      setActiveRoom(result.room);
      setInvite(result.invite);
      setNotes("");
      setOutcome("In progress");
      setEvents([]);
      setModal(null);
      setView("soundboard");
      await engine.connect(result.room.id, "operator");
      await loadRooms();
    } finally {
      setBusy(false);
    }
  }
  async function resumeOperator(room = activeRoom, force = false) {
    if (!room || room.ended_at || room.expires_at <= Date.now() / 1000)
      throw new Error(
        "This call has ended or expired. Create a new test call.",
      );
    setView("soundboard");
    if (!force && room.id === activeRoom?.id && state.status === "connected") return;
    setBusy(true);
    try {
      await engine.unlock();
      void engine.preload(clips).catch(() => {});
      if (activeRoom && !activeRoom.ended_at && activeRoom.id !== room.id) {
        await api(`/rooms/${activeRoom.id}`, "PATCH", { notes, outcome });
      }
      const savedCall = readOperatorSession();
      setActiveRoom(room);
      setInvite(savedCall?.roomId === room.id ? savedCall.invite : "");
      if (room.id !== activeRoom?.id) {
        setNotes(room.notes);
        setOutcome(room.outcome);
      }
      await engine.connect(room.id, "operator");
    } finally {
      setBusy(false);
    }
  }
  async function endCall() {
    if (!activeRoom) return;
    setBusy(true);
    try {
      await api(`/rooms/${activeRoom.id}`, "PATCH", { notes, outcome });
      await api(`/rooms/${activeRoom.id}`, "DELETE");
      engine.leave();
      setActiveRoom({
        ...activeRoom,
        ended_at: Math.floor(Date.now() / 1000),
        notes,
        outcome,
      });
      await loadRooms();
      notify("Call ended. Your notes have been saved.");
    } finally {
      setBusy(false);
    }
  }
  async function saveNotes(roomId = activeRoom?.id) {
    if (!roomId) return;
    await api(`/rooms/${roomId}`, "PATCH", { notes, outcome });
    setActiveRoom((current) =>
      current?.id === roomId ? { ...current, notes, outcome } : current,
    );
    setSaved(true);
    await loadRooms();
  }
  async function favorite(id: string) {
    if (!user) {
      setAuth("register");
      return;
    }
    const prev = favorites;
    const next = prev.includes(id)
      ? prev.filter((x) => x !== id)
      : [...prev, id];
    setFavorites(next);
    try {
      await api("/preferences", "PUT", { favorites: next });
    } catch (e) {
      setFavorites(prev);
      throw e;
    }
  }
  async function copyInvite() {
    if (!invite) return;
    try {
      await navigator.clipboard.writeText(invite);
      notify("Customer invitation copied.");
    } catch {
      notify("Copy the customer link from the field below.");
    }
  }
  async function play(clip: Clip, preview = false) {
    setInspectedClip(clip);
    await engine.play(clip, preview || state.status !== "connected");
  }
  async function signOut() {
    if (activeRoom && !activeRoom.ended_at) {
      await api(`/rooms/${activeRoom.id}`, "PATCH", { notes, outcome });
      await api(`/rooms/${activeRoom.id}`, "DELETE");
    }
    await api("/auth/logout", "POST");
    engine.leave();
    rememberOperatorSession(null);
    setUser(null);
    setActiveRoom(null);
    setInvite("");
    setNotes("");
  }
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.key === "Escape") {
        engine.stop();
        return;
      }
      if (
        ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
        target.isContentEditable ||
        auth ||
        modal
      )
        return;
      if (event.key === "/") {
        event.preventDefault();
        searchRef.current?.focus();
      }
      if (/^[1-9]$/.test(event.key) && view === "soundboard") {
        const clip = filtered[Number(event.key) - 1];
        if (clip) {
          event.preventDefault();
          action(() => play(clip));
        }
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [filtered, auth, modal, state.status, view]);
  useEffect(() => {
    const before = (event: BeforeUnloadEvent) => {
      if (activeRoom && !activeRoom.ended_at) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", before);
    return () => window.removeEventListener("beforeunload", before);
  }, [activeRoom]);
  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileMenu ? "open" : ""}`}>
        <div className="sidebar-brand">
          <Brand />
          <button
            className="icon-button mobile-close"
            onClick={() => setMobileMenu(false)}
            aria-label="Close menu"
          >
            <X size={20} />
          </button>
        </div>
        <div className="workspace-switch">
          <span className="workspace-avatar">B</span>
          <span>
            BaseWork<small>Sarah · Female voice</small>
          </span>
          <ChevronDown size={15} />
        </div>
        <p className="nav-label">WORKSPACE</p>
        <nav>
          <button
            className={view === "soundboard" ? "selected" : ""}
            onClick={() => selectView("soundboard")}
          >
            <AudioLines size={19} />
            Soundboard<span className="nav-count">{clips.length}</span>
          </button>
          <button
            className={view === "history" ? "selected" : ""}
            onClick={() => selectView("history")}
          >
            <History size={19} />
            Call history
          </button>
          <button
            className={view === "guide" ? "selected" : ""}
            onClick={() => selectView("guide")}
          >
            <BookOpen size={19} />
            How to test
            <span className="new-dot" />
          </button>
          <button
            className={view === "settings" ? "selected" : ""}
            onClick={() => selectView("settings")}
          >
            <Settings2 size={19} />
            Audio settings
          </button>
        </nav>
        <div className="sidebar-bottom">
          <div className="test-card">
            <span className="tiny-status" /> BUILT FOR PRACTICE
            <h3>
              A better conversation
              <br />
              starts here.
            </h3>
            <p>
              Test your pitch. Find your flow.
              <br />
              Make every response count.
            </p>
            <button onClick={() => selectView("guide")}>
              Explore the test guide <ArrowRight size={15} />
            </button>
            <div className="decor-wave">
              <Waves size={90} />
            </div>
          </div>
          <button className="help-link" onClick={() => setModal("shortcuts")}>
            <Keyboard size={17} />
            Keyboard shortcuts<span>?</span>
          </button>
          <div className="profile">
            <span className="avatar">
              {user ? (
                user.name.slice(0, 2).toUpperCase()
              ) : (
                <Headphones size={18} />
              )}
            </span>
            <div>
              <strong>{user ? user.name : "Your studio awaits"}</strong>
              <small>{user ? "Operator account" : "Preview mode"}</small>
            </div>
            <button
              className="icon-button"
              onClick={() => (user ? action(signOut) : setAuth("login"))}
              aria-label={user ? "Sign out" : "Sign in"}
            >
              {user ? <LogOut size={17} /> : <ArrowRight size={17} />}
            </button>
          </div>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div className="breadcrumb">
            <button
              className="icon-button mobile-menu"
              onClick={() => setMobileMenu(true)}
              aria-label="Open menu"
            >
              <Menu size={20} />
            </button>
            <span>Workspace</span>
            <ChevronRight size={14} />
            <strong>
              {view === "soundboard"
                ? "Soundboard"
                : view === "history"
                  ? "Call history"
                  : view === "settings"
                    ? "Audio settings"
                    : "How to test"}
            </strong>
          </div>
          <div className="top-actions">
            <span className="environment">
              <i /> Manual testing
            </span>
            <span className="top-divider" />
            <button
              className="icon-button"
              aria-label="Open test guide"
              onClick={() => selectView("guide")}
            >
              <CircleHelp size={19} />
            </button>
            {!user && !loading ? (
              <button className="small-login" onClick={() => setAuth("login")}>
                Sign in <ArrowRight size={14} />
              </button>
            ) : (
              <span className="top-avatar">
                {user?.name.slice(0, 1).toUpperCase() || "R"}
              </span>
            )}
          </div>
        </header>
        <main
          className={`main-content ${view === "soundboard" ? "board-content" : ""}`}
        >
          {view === "soundboard" && (
            <>
              <div className="page-heading">
                <div>
                  <div className="eyebrow">
                    <span /> YOUR CONVERSATION, ONE CLICK AWAY
                  </div>
                  <h1>
                    Soundboard<span className="heading-period">.</span>
                  </h1>
                  <p>Click to speak. Stop to listen.</p>
                </div>
                <button
                  className="primary"
                  onClick={requestCall}
                  disabled={
                    loading ||
                    restoringCall ||
                    (!!activeRoom && !activeRoom.ended_at)
                  }
                >
                  <Plus size={17} />
                  New test call
                </button>
              </div>
              <div className="board-layout">
                <section className="library-panel">
                  <div className="collection-heading">
                    <div className="collection-icon">
                      <AudioLines size={21} />
                    </div>
                    <div>
                      <h2>
                        BaseWork · Sarah <span>EN</span>
                      </h2>
                      <p>One female voice · Click to speak · Stop to listen</p>
                    </div>
                    <span className="response-total">
                      {clips.length} responses
                    </span>
                  </div>
                  <div className="library-toolbar">
                    <label className="search">
                      <Search size={18} />
                      <input
                        ref={searchRef}
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Search responses or objections…"
                        aria-label="Search responses"
                      />
                      <kbd>/</kbd>
                    </label>
                    <button
                      className={`filter-button ${onlyFavorites ? "is-on" : ""}`}
                      onClick={() => setOnlyFavorites(!onlyFavorites)}
                      aria-pressed={onlyFavorites}
                      title="Show favorites"
                    >
                      <Star
                        size={17}
                        fill={onlyFavorites ? "currentColor" : "none"}
                      />
                      <span>Favorites</span>
                    </button>
                  </div>
                  <div
                    className="category-tabs"
                    role="tablist"
                    aria-label="Response categories"
                  >
                    {categories.map((cat) => (
                      <button
                        key={cat}
                        role="tab"
                        aria-selected={cat === category}
                        className={cat === category ? "active" : ""}
                        onClick={() => setCategory(cat)}
                      >
                        {cat === "All responses" ? "All responses" : cat}
                        {cat === "Objections" && <span>{clips.filter(c => c.category === cat).length}</span>}
                      </button>
                    ))}
                  </div>
                  <div className="section-title">
                    <h3>
                      {onlyFavorites
                        ? "Your favorites"
                        : category === "All responses"
                          ? "All responses"
                          : category}
                      <span>{filtered.length}</span>
                    </h3>
                    <span>
                      <span className="key-hint">1–9</span> to play ·{" "}
                      <span className="key-hint">esc</span> to stop
                    </span>
                  </div>
                  <div className="soundboard-command-bar">
                    <span>
                      <span
                        className={`command-dot ${current ? "speaking" : ""}`}
                      />
                      {current
                        ? state.preview
                          ? "Previewing locally"
                          : "Speaking to customer"
                        : state.status === "connected"
                          ? "Listening to customer"
                          : "Click a button to preview"}
                    </span>
                    <button
                      className={`stop-audio ${current ? "is-active" : ""}`}
                      onClick={() => engine.stop()}
                      aria-label="Stop audio immediately"
                    >
                      <Square size={14} fill="currentColor" />
                      STOP AUDIO<kbd>Esc</kbd>
                    </button>
                  </div>
                  {filtered.length === 0 ? (
                    <div className="empty-search">
                      <Search size={28} />
                      <h3>
                        {onlyFavorites
                          ? "No favorites here yet"
                          : "No matching responses"}
                      </h3>
                      <p>
                        {onlyFavorites
                          ? "Tap the star on a response to save it here."
                          : "Try a different phrase or browse another category."}
                      </p>
                      <button
                        className="secondary"
                        onClick={() => {
                          setSearch("");
                          setCategory("All responses");
                          setOnlyFavorites(false);
                        }}
                      >
                        Show all responses
                      </button>
                    </div>
                  ) : (
                    <div className="soundboard-groups">
                      {categories
                        .slice(1)
                        .filter((group) =>
                          filtered.some((c) => c.category === group),
                        )
                        .map((group) => (
                          <section
                            className={`pad-group ${categoryColors[group]}`}
                            key={group}
                            aria-label={`${group} responses`}
                          >
                            <h3 className="pad-group-title">
                              <i />
                              {group}
                              <span>
                                {
                                  filtered.filter((c) => c.category === group)
                                    .length
                                }
                              </span>
                            </h3>
                            <div className="response-grid">
                              {filtered
                                .filter((c) => c.category === group)
                                .map((clip) => {
                                  const index = filtered.indexOf(clip);
                                  const playing = state.playing === clip.id;
                                  return (
                                    <article
                                      key={clip.id}
                                      className={`response-card sound-pad ${playing ? "playing" : ""} ${categoryColors[group]} ${clip.unavailableReason ? "unavailable" : ""}`}
                                      data-clip-id={clip.id}
                                      onMouseEnter={() =>
                                        setInspectedClip(clip)
                                      }
                                      onFocus={() => setInspectedClip(clip)}
                                    >
                                      <button
                                        className="pad-trigger"
                                        data-action="play"
                                        onClick={() =>
                                          playing
                                            ? engine.stop()
                                            : action(() => play(clip))
                                        }
                                        aria-label={`${state.status === "connected" ? "Send" : "Preview"} ${clip.title}`}
                                        aria-pressed={playing}
                                        disabled={!!clip.unavailableReason}
                                        title={clip.unavailableReason || clip.text}
                                      >
                                        <span className="pad-state">
                                          {playing ? (
                                            <Square
                                              size={10}
                                              fill="currentColor"
                                            />
                                          ) : index < 9 ? (
                                            index + 1
                                          ) : (
                                            <Play
                                              size={10}
                                              fill="currentColor"
                                            />
                                          )}
                                        </span>
                                        <span className="pad-title">
                                          {clip.title}
                                        </span>
                                        <span className="pad-duration">
                                          {clip.unavailableReason ? "Unavailable" : clip.duration < 1 ? "<1s" : time(clip.duration)}
                                        </span>
                                      </button>
                                      <div className="pad-utilities">
                                        <button
                                          className="preview-button"
                                          onClick={() =>
                                            action(() => play(clip, true))
                                          }
                                          aria-label={`Listen locally: ${clip.title}`}
                                          title={clip.unavailableReason || "Preview locally"}
                                          disabled={!!clip.unavailableReason}
                                        >
                                          <Headphones size={12} />
                                        </button>
                                        <button
                                          className={`star-button ${favorites.includes(clip.id) ? "saved" : ""}`}
                                          onClick={() =>
                                            action(() => favorite(clip.id))
                                          }
                                          aria-label={`${favorites.includes(clip.id) ? "Remove" : "Save"} ${clip.title} ${favorites.includes(clip.id) ? "from" : "to"} favorites`}
                                        >
                                          <Star
                                            size={11}
                                            fill={
                                              favorites.includes(clip.id)
                                                ? "currentColor"
                                                : "none"
                                            }
                                          />
                                        </button>
                                      </div>
                                    </article>
                                  );
                                })}
                            </div>
                          </section>
                        ))}
                    </div>
                  )}
                  <section
                    className="response-readout"
                    aria-label="Response script"
                  >
                    <div>
                      <BookOpen size={14} />
                      <strong>{inspectedClip.title}</strong>
                      <span>Full response</span>
                    </div>
                    <p>{inspectedClip.text}</p>
                    {inspectedClip.unavailableReason && <p className="error-text">{inspectedClip.unavailableReason}</p>}
                    <button
                      onClick={() => action(() => play(inspectedClip, true))}
                      disabled={!!inspectedClip.unavailableReason}
                    >
                      <Headphones size={13} /> Preview locally
                    </button>
                  </section>
                  <div className="library-footnote">
                    <ShieldCheck size={14} />
                    <span>
                      BaseWork · Sarah · General wording is used for unprovided business terms.
                    </span>
                  </div>
                </section>
                <aside className="call-column">
                  <section className="session-panel">
                    <div className="panel-heading">
                      <h2>
                        <Radio size={17} />
                        Live session
                      </h2>
                      <span
                        className={`status-pill ${state.status === "connected" ? "connected" : ""}`}
                      >
                        <i />
                        {state.status === "connected"
                          ? "Connected"
                          : state.status === "waiting"
                            ? "Waiting"
                            : state.status === "connecting"
                              ? "Connecting"
                              : state.status === "error"
                                ? "Needs attention"
                                : "Standby"}
                      </span>
                    </div>
                    {!activeRoom || activeRoom.ended_at ? (
                      <div className="session-idle">
                        <div className="orbit">
                          <div className="orbit-inner">
                            <Headphones size={30} />
                          </div>
                          <i className="orbit-dot" />
                          <span className="orbit-spark">✦</span>
                        </div>
                        <h3>
                          Your next conversation
                          <br />
                          starts with a link.
                        </h3>
                        <p>
                          Create a private room, invite a customer,
                          <br />
                          and put your playbook to the test.
                        </p>
                        <button className="primary full" onClick={requestCall}>
                          <Plus size={16} />
                          Create a test call
                        </button>
                        <span className="invite-note">
                          <Link2 size={12} /> No account needed for your
                          customer
                        </span>
                      </div>
                    ) : (
                      <div className="session-active">
                        <div className="call-label">
                          <span className="avatar customer-avatar">C</span>
                          <div>
                            <strong>{activeRoom.label}</strong>
                            <small>
                              {state.peerPresent
                                ? "Customer in room"
                                : "Waiting for customer"}
                            </small>
                          </div>
                          <span className="call-timer">{time(elapsed)}</span>
                        </div>
                        {(state.message || state.status === "idle") && (
                          <p
                            className={`connection-message ${state.status === "error" ? "error-text" : ""}`}
                          >
                            {state.message ||
                              "Your room is still open. Click Resume operator to reconnect to the customer."}
                          </p>
                        )}
                        <label className="input-label">
                          CUSTOMER INVITATION
                        </label>
                        <div className="invite-input">
                          <input
                            value={invite}
                            placeholder="Existing customer invitation remains valid"
                            readOnly
                            aria-label="Customer invitation link"
                          />
                          <button
                            onClick={() => action(copyInvite)}
                            disabled={!invite}
                            aria-label="Copy invitation"
                          >
                            <Copy size={15} />
                          </button>
                        </div>
                        <div className="invitation-actions">
                          {invite ? (
                            <>
                              <button onClick={() => action(copyInvite)}>
                                <Copy size={13} />
                                Copy link
                              </button>
                              <a href={invite} target="_blank" rel="noreferrer">
                                Open customer view <ExternalLink size={12} />
                              </a>
                            </>
                          ) : (
                            <span>
                              The customer can keep using their original
                              invitation.
                            </span>
                          )}
                        </div>
                        <div
                          className="participant-state"
                          aria-label="Call participants"
                        >
                          <strong
                            className="room-reference"
                            aria-label="Room code"
                          >
                            Room {activeRoom.id.slice(0, 8).toUpperCase()}
                          </strong>
                          <span aria-label="Room connection mode">HTTPS room link</span>
                          <span>
                            <i className={inCall ? "online" : ""} />
                            Operator (you):{" "}
                            {inCall ? "in room" : "disconnected"}
                          </span>
                          <span>
                            <i className={state.peerPresent ? "online" : ""} />
                            Customer:{" "}
                            {state.peerPresent ? "in room" : "not joined"}
                          </span>
                        </div>
                        <div className="call-level">
                          <span>
                            Customer audio{" "}
                            {state.peerMuted && <MicOff size={12} />}
                          </span>
                          <Meter
                            level={state.incomingLevel}
                            active={state.status === "connected"}
                          />
                        </div>
                        <div className="call-level">
                          <span>Sent to customer</span>
                          <Meter
                            level={state.outgoingLevel}
                            active={state.status === "connected"}
                          />
                        </div>
                        <div className="call-controls">
                          <button
                            className={state.micOn ? "mic-live" : ""}
                            onClick={() =>
                              action(() => engine.setMic(!state.micOn))
                            }
                            title={
                              state.micOn
                                ? "Mute your microphone"
                                : "Speak directly"
                            }
                          >
                            {state.micOn ? (
                              <Mic size={17} />
                            ) : (
                              <MicOff size={17} />
                            )}
                            <span>{state.micOn ? "Mic on" : "Mic off"}</span>
                          </button>
                          <button
                            className="end-call"
                            onClick={() => action(endCall)}
                            disabled={busy}
                          >
                            <PhoneOff size={17} />
                            <span>End call</span>
                          </button>
                        </div>
                        <p className="mic-explanation">
                          {state.micOn
                            ? "Your microphone is on. The customer can hear you when connected."
                            : "Your microphone is muted. Turn Mic on to speak, or click a soundboard response."}
                        </p>
                        {(state.status === "error" ||
                          state.status === "idle") && (
                          <button
                            className="primary full"
                            disabled={busy}
                            onClick={() => action(() => resumeOperator())}
                          >
                            {busy ? (
                              <LoaderCircle size={15} className="spin" />
                            ) : (
                              <PhoneCall size={15} />
                            )}
                            Resume operator
                          </button>
                        )}
                        {inCall && (
                          <button
                            className="secondary full"
                            disabled={busy}
                            onClick={() => action(() => resumeOperator(activeRoom, true))}
                          >
                            Reconnect audio
                          </button>
                        )}
                        {state.needsAudioGesture && (
                          <button
                            className="primary full"
                            onClick={() => action(() => engine.resumeAudio())}
                          >
                            <Volume2 size={16} />
                            Enable incoming audio
                          </button>
                        )}
                      </div>
                    )}
                    <div className="digital-routing">
                      <span className="routing-icon">
                        <Activity size={15} />
                      </span>
                      <div>
                        <strong>Direct digital audio</strong>
                        <p>Responses go straight into the call.</p>
                      </div>
                      <ShieldCheck size={15} />
                    </div>
                  </section>
                  <section className="quick-settings">
                    <div className="panel-heading">
                      <h2>
                        <SlidersHorizontal size={16} />
                        Playback controls
                      </h2>
                    </div>
                    <div className="toggle-row">
                      <div>
                        <strong>Local monitor</strong>
                        <small>Hear the responses you send</small>
                      </div>
                      <button
                        className={`toggle ${monitor ? "on" : ""}`}
                        role="switch"
                        aria-checked={monitor}
                        aria-label="Local monitor"
                        onClick={() => setMonitor(!monitor)}
                      >
                        <span />
                      </button>
                    </div>
                    <div className="volume-row">
                      <Volume2 size={16} />
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step=".01"
                        value={monitorVolume}
                        onChange={(e) =>
                          setMonitorVolume(Number(e.target.value))
                        }
                        aria-label="Local monitor volume"
                      />
                      <span>{Math.round(monitorVolume * 100)}%</span>
                    </div>
                    <div className="setting-hint">
                      <Info size={13} />
                      <span>
                        Turning off your speakers won’t mute the audio sent to
                        your customer.
                      </span>
                    </div>
                  </section>
                  <section className="notes-panel">
                    <div className="panel-heading">
                      <h2>
                        <Clipboard size={16} />
                        Call notes
                      </h2>
                      <span className="private-label">Private</span>
                    </div>
                    <textarea
                      value={notes}
                      onChange={(e) => {
                        setNotes(e.target.value);
                        setSaved(false);
                      }}
                      placeholder="Goals, questions, follow-ups…\nKeep the important details here."
                      aria-label="Call notes"
                      maxLength={8000}
                      disabled={!activeRoom}
                    />
                    <div className="notes-bottom">
                      <select
                        value={outcome}
                        onChange={(e) => {
                          setOutcome(e.target.value);
                          setSaved(false);
                        }}
                        disabled={!activeRoom}
                        aria-label="Call outcome"
                      >
                        {[
                          "In progress",
                          "Proposal requested",
                          "Follow up",
                          "Won",
                          "Not interested",
                          "Test complete",
                        ].map((x) => (
                          <option key={x}>{x}</option>
                        ))}
                      </select>
                      <button
                        onClick={() => action(() => saveNotes())}
                        disabled={!activeRoom}
                      >
                        {saved ? <CheckCheck size={14} /> : null}
                        {saved ? "Saved" : "Save"}
                      </button>
                    </div>
                  </section>
                  <section className="activity-panel">
                    <details>
                      <summary>
                        <Activity size={14} />
                        Session activity<span>{events.length}</span>
                      </summary>
                      {events.length ? (
                        <ol>
                          {events.slice(0, 8).map((event, i) => (
                            <li key={`${event.at}-${i}`}>
                              <span>
                                {new Date(event.at).toLocaleTimeString([], {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                  second: "2-digit",
                                })}
                              </span>
                              {event.text}
                            </li>
                          ))}
                        </ol>
                      ) : (
                        <p>
                          Call connections and response playback will appear
                          here.
                        </p>
                      )}
                    </details>
                  </section>
                  <div className="tiny-tip">
                    <span>✦</span>
                    <p>
                      <strong>A little space goes a long way.</strong>
                      <br />
                      Let the customer finish before you play a reply.
                    </p>
                  </div>
                </aside>
              </div>
            </>
          )}
          {view === "history" && (
            <HistoryView
              rooms={rooms}
              user={user}
              onSignIn={() => setAuth("login")}
              onStart={requestCall}
              onSave={async (id, n, o) => {
                await api(`/rooms/${id}`, "PATCH", { notes: n, outcome: o });
                if (activeRoom?.id === id) {
                  setNotes(n);
                  setOutcome(o);
                }
                await loadRooms();
              }}
              onError={notify}
              onResume={resumeOperator}
            />
          )}
          {view === "guide" && <Guide onStart={requestCall} />}
          {view === "settings" && (
            <AudioSettings
              engine={engine}
              monitor={monitor}
              setMonitor={setMonitor}
              monitorVolume={monitorVolume}
              setMonitorVolume={setMonitorVolume}
              callVolume={callVolume}
              setCallVolume={setCallVolume}
              clipVolume={clipVolume}
              setClipVolume={setClipVolume}
              onError={notify}
            />
          )}
        </main>
        <footer className={`player ${current ? "has-track" : ""}`}>
          <div className="player-art">
            <AudioLines size={22} />
          </div>
          <div className="player-description">
            <strong>
              {current
                ? current.title
                : "A good conversation starts with listening."}
            </strong>
            <span>
              {current
                ? `${state.preview ? "Local preview" : "Sending to customer"} · AI-generated voice`
                : "Select a response to preview, or start a test call."}
            </span>
          </div>
          {current ? (
            <>
              <span className="player-time">{time(state.progress)}</span>
              <div className="progress-track">
                <span
                  style={{
                    width: `${state.duration ? (state.progress / state.duration) * 100 : 0}%`,
                  }}
                />
              </div>
              <span className="player-time">{time(state.duration)}</span>
            </>
          ) : (
            <div className="player-status">
              <span />
              Ready when you are
            </div>
          )}
          <button
            className={`stop-audio transport-stop ${current ? "is-active" : ""}`}
            onClick={() => engine.stop()}
            aria-label="Stop playing audio"
          >
            <Square size={14} fill="currentColor" />
            <span>STOP AUDIO</span>
            <kbd>Esc</kbd>
          </button>
          <button
            className="icon-button"
            onClick={() => setMonitor(!monitor)}
            aria-label={
              monitor ? "Disable local monitor" : "Enable local monitor"
            }
          >
            {monitor ? <Volume2 size={19} /> : <VolumeX size={19} />}
          </button>
        </footer>
      </div>
      {toast && (
        <div className="toast" role="status">
          <Info size={17} />
          {toast}
          <button
            aria-label="Dismiss notification"
            onClick={() => setToast("")}
          >
            <X size={15} />
          </button>
        </div>
      )}
      {auth && (
        <AuthModal
          mode={auth}
          setMode={setAuth}
          onClose={() => setAuth(null)}
          onSuccess={(u) => {
            setUser(u);
            setAuth(null);
            notify(`Welcome, ${u.name.split(" ")[0]}. Your studio is ready.`);
          }}
        />
      )}
      {modal === "create" && (
        <CreateModal
          busy={busy}
          onClose={() => setModal(null)}
          onCreate={(label) => action(() => createCall(label))}
        />
      )}
      {modal === "shortcuts" && (
        <Modal title="Make yourself at home" onClose={() => setModal(null)}>
          <p className="modal-description">
            Keep your focus on the conversation.
          </p>
          <div className="shortcut-list">
            <div>
              <span>Play one of the first nine visible responses</span>
              <kbd>1–9</kbd>
            </div>
            <div>
              <span>Stop the current response immediately</span>
              <kbd>esc</kbd>
            </div>
            <div>
              <span>Search your playbook</span>
              <kbd>/</kbd>
            </div>
          </div>
          <p className="muted">
            Without a connected customer, response buttons play a local preview.
            During a call, the headphone button always previews locally.
          </p>
        </Modal>
      )}
    </div>
  );
}
function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Tab") {
        const nodes = ref.current?.querySelectorAll<HTMLElement>(
          "button:not(:disabled),input,select,textarea,a[href]",
        );
        if (!nodes?.length) return;
        const first = nodes[0],
          last = nodes[nodes.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", handler);
    ref.current?.querySelector<HTMLElement>("input,button")?.focus();
    return () => {
      document.removeEventListener("keydown", handler);
      previous?.focus();
    };
  }, []);
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="modal"
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <button
          className="modal-close icon-button"
          onClick={onClose}
          aria-label="Close dialog"
        >
          <X size={20} />
        </button>
        <Brand light />
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}
function AuthModal({
  mode,
  setMode,
  onClose,
  onSuccess,
}: {
  mode: "login" | "register";
  setMode: (m: "login" | "register") => void;
  onClose: () => void;
  onSuccess: (u: User) => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await api<{ user: User }>(`/auth/${mode}`, "POST", {
        name,
        email,
        password,
      });
      onSuccess(result.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to sign in.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={
        mode === "register" ? "Your next great conversation." : "Welcome back."
      }
      onClose={onClose}
    >
      <p className="modal-description">
        {mode === "register"
          ? "Create an operator account to host calls, save notes, and build your favorites."
          : "Sign in to your soundboard studio."}
      </p>
      <form onSubmit={submit} className="auth-form">
        {mode === "register" && (
          <label>
            Your name
            <input
              autoComplete="name"
              required
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Alex Morgan"
            />
          </label>
        )}
        <label>
          Email address
          <input
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
          />
        </label>
        <label>
          Password
          <input
            type="password"
            autoComplete={
              mode === "register" ? "new-password" : "current-password"
            }
            required
            minLength={10}
            maxLength={128}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="At least 10 characters"
          />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button className="primary full" disabled={busy}>
          {busy ? <LoaderCircle size={17} className="spin" /> : null}
          {mode === "register" ? "Create account" : "Sign in"}
          <ArrowRight size={16} />
        </button>
      </form>
      <p className="auth-switch">
        {mode === "register" ? "Already have an account?" : "New to Relay?"}{" "}
        <button
          onClick={() => {
            setMode(mode === "register" ? "login" : "register");
            setError("");
          }}
        >
          {mode === "register" ? "Sign in" : "Create an account"}
        </button>
      </p>
    </Modal>
  );
}
function CreateModal({
  busy,
  onClose,
  onCreate,
}: {
  busy: boolean;
  onClose: () => void;
  onCreate: (label: string) => void;
}) {
  const [label, setLabel] = useState("BaseWork website meeting");
  return (
    <Modal title="Let’s start a conversation." onClose={onClose}>
      <p className="modal-description">
        Create a private test room. Your customer can join with a link, without
        an account.
      </p>
      <form
        className="auth-form"
        onSubmit={(e) => {
          e.preventDefault();
          onCreate(label);
        }}
      >
        <label>
          Call name
          <input
            autoFocus
            value={label}
            required
            maxLength={100}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Website discovery call"
          />
        </label>
        <div className="call-summary">
          <Headphones size={22} />
          <div>
            <strong>Manual soundboard call</strong>
            <p>
              You listen. Click a response. Your customer hears it directly.
            </p>
          </div>
        </div>
        <button className="primary full" disabled={busy}>
          {busy ? (
            <LoaderCircle size={17} className="spin" />
          ) : (
            <Plus size={17} />
          )}
          Create room & get invitation
        </button>
        <p className="muted center">
          Invitation expires in 24 hours. One customer per call.
        </p>
      </form>
    </Modal>
  );
}
function HistoryView({
  rooms,
  user,
  onSignIn,
  onStart,
  onSave,
  onError,
  onResume,
}: {
  rooms: Room[];
  user: User | null;
  onSignIn: () => void;
  onStart: () => void;
  onSave: (id: string, notes: string, outcome: string) => Promise<void>;
  onError: (s: string) => void;
  onResume: (room: Room) => Promise<void>;
}) {
  const [editing, setEditing] = useState<Room | null>(null);
  const [saving, setSaving] = useState(false);
  const exportHistory = () => {
    const blob = new Blob([JSON.stringify(rooms, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "relay-call-history.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">
            <span /> EVERY CONVERSATION IS A CHANCE TO LEARN
          </div>
          <h1>
            Call history<span className="heading-period">.</span>
          </h1>
          <p>Your conversations, notes, and next steps in one place.</p>
        </div>
        <button
          className="secondary"
          onClick={exportHistory}
          disabled={!rooms.length}
        >
          <ArrowDownToLine size={16} />
          Export
        </button>
      </div>
      {!user ? (
        <div className="large-empty">
          <History size={36} />
          <h2>Your conversations live here.</h2>
          <p>Sign in to see your saved call history and private notes.</p>
          <button className="primary" onClick={onSignIn}>
            Sign in <ArrowRight size={16} />
          </button>
        </div>
      ) : !rooms.length ? (
        <div className="large-empty">
          <PhoneCall size={36} />
          <h2>A fresh start.</h2>
          <p>Create your first test call to start building your history.</p>
          <button className="primary" onClick={onStart}>
            <Plus size={16} />
            New test call
          </button>
        </div>
      ) : (
        <div className="history-list">
          <div className="history-row history-header">
            <span>CONVERSATION</span>
            <span>CREATED</span>
            <span>OUTCOME</span>
            <span />
          </div>
          {rooms.map((room) => (
            <button
              className="history-row"
              key={room.id}
              onClick={() => setEditing({ ...room })}
            >
              <span className="history-name">
                <span className="history-icon">
                  <Phone size={17} />
                </span>
                <span>
                  <strong>{room.label}</strong>
                  <small>
                    {room.ended_at
                      ? "Ended"
                      : room.expires_at < Date.now() / 1000
                        ? "Expired"
                        : `Open room · ${room.id.slice(0, 8).toUpperCase()}`}
                  </small>
                </span>
              </span>
              <span>{date(room.created_at)}</span>
              <span>
                <span
                  className={`outcome ${room.outcome === "Won" ? "won" : ""}`}
                >
                  {room.outcome}
                </span>
              </span>
              <ChevronRight size={17} />
            </button>
          ))}
        </div>
      )}
      {editing && (
        <Modal title={editing.label} onClose={() => setEditing(null)}>
          <p className="modal-description">
            {date(editing.created_at)} · Private call notes
          </p>
          {!editing.ended_at && editing.expires_at > Date.now() / 1000 && (
            <button
              className="primary full history-resume"
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                try {
                  await onResume(editing);
                  setEditing(null);
                } catch (error) {
                  onError(
                    error instanceof Error
                      ? error.message
                      : "Unable to resume this call.",
                  );
                } finally {
                  setSaving(false);
                }
              }}
            >
              <PhoneCall size={16} />
              Resume operator
            </button>
          )}
          <form
            className="auth-form"
            onSubmit={async (e) => {
              e.preventDefault();
              setSaving(true);
              try {
                await onSave(editing.id, editing.notes, editing.outcome);
                setEditing(null);
              } catch (err) {
                onError(
                  err instanceof Error ? err.message : "Could not save notes.",
                );
              } finally {
                setSaving(false);
              }
            }}
          >
            <label>
              Notes
              <textarea
                rows={7}
                maxLength={8000}
                value={editing.notes}
                onChange={(e) =>
                  setEditing({ ...editing, notes: e.target.value })
                }
              />
            </label>
            <label>
              Outcome
              <select
                value={editing.outcome}
                onChange={(e) =>
                  setEditing({ ...editing, outcome: e.target.value })
                }
              >
                {[
                  "In progress",
                  "Proposal requested",
                  "Follow up",
                  "Won",
                  "Not interested",
                  "Test complete",
                ].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <button className="primary full" disabled={saving}>
              {saving ? (
                <LoaderCircle size={16} className="spin" />
              ) : (
                <Check size={16} />
              )}
              Save changes
            </button>
          </form>
        </Modal>
      )}
    </>
  );
}
function Guide({ onStart }: { onStart: () => void }) {
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">
            <span /> A QUICK SOUND CHECK
          </div>
          <h1>
            Find your flow<span className="heading-period">.</span>
          </h1>
          <p>Everything you need for your first manual test call.</p>
        </div>
        <button className="primary" onClick={onStart}>
          <Plus size={16} />
          New test call
        </button>
      </div>
      <div className="guide-hero">
        <div>
          <span className="guide-badge">
            <Waves size={14} /> AUDIO THAT TAKES THE DIRECT ROUTE
          </span>
          <h2>
            A real conversation.
            <br />A response at your fingertips.
          </h2>
          <p>
            The customer’s microphone travels to you digitally. Your selected
            response travels back through the call. No speaker-to-microphone
            loop required.
          </p>
        </div>
        <div className="routing-diagram">
          <div>
            <Mic size={23} />
            <span>Customer</span>
          </div>
          <span className="diagram-line">
            <i />
            <i />
            <i />
          </span>
          <div className="diagram-center">
            <AudioLines size={29} />
            <span>Relay</span>
          </div>
          <span className="diagram-line">
            <i />
            <i />
            <i />
          </span>
          <div>
            <Headphones size={23} />
            <span>Operator</span>
          </div>
        </div>
      </div>
      <div className="guide-steps">
        {[
          [
            "01",
            "Open your studio",
            "Create an operator account, then start a new test call. Give it a name you’ll recognize in your history.",
          ],
          [
            "02",
            "Invite your test customer",
            "Copy the private invitation and open it on another device or in a separate browser session. The customer clicks Join call and allows their microphone.",
          ],
          [
            "03",
            "Listen, then respond",
            "Wait for Connected. Click a card to send its recording into the call. The headphone icon previews only on your side. Escape stops a response immediately.",
          ],
          [
            "04",
            "Check the digital audio",
            "Turn off Local monitor on the operator side. Play a response and ask the customer to confirm they hear it. The Sent to customer meter should still move.",
          ],
        ].map(([n, title, text]) => (
          <section key={n}>
            <span>{n}</span>
            <h3>{title}</h3>
            <p>{text}</p>
          </section>
        ))}
      </div>
      <div className="guide-bottom">
        <section>
          <h3>
            <Info size={18} />A few useful details
          </h3>
          <p>
            Use headphones if both people are nearby to avoid acoustic feedback.
            The operator’s microphone starts muted; use Mic on to speak
            directly. Customer audio requires microphone permission and HTTPS
            outside localhost.
          </p>
          <p>
            If a call cannot connect across networks, configure a TURN relay.
            Joining a room requires an initial click so the browser can enable
            audio.
          </p>
        </section>
        <section>
          <h3>
            <Link2 size={18} />
            Ready for the next stage
          </h3>
          <p>
            This release tests manual calls and soundboard audio. Your friend
            can later use the operator page and its labeled response controls as
            the automation surface.
          </p>
          <p>
            VICIdial compatibility still needs testing against your actual
            installation. This app does not connect to VICIdial or place phone
            calls.
          </p>
        </section>
      </div>
    </>
  );
}
function AudioSettings({
  engine,
  monitor,
  setMonitor,
  monitorVolume,
  setMonitorVolume,
  callVolume,
  setCallVolume,
  clipVolume,
  setClipVolume,
  onError,
}: {
  engine: CallAudio;
  monitor: boolean;
  setMonitor: (v: boolean) => void;
  monitorVolume: number;
  setMonitorVolume: (v: number) => void;
  callVolume: number;
  setCallVolume: (v: number) => void;
  clipVolume: number;
  setClipVolume: (v: number) => void;
  onError: (s: string) => void;
}) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  async function scan() {
    setBusy(true);
    try {
      if (!navigator.mediaDevices?.getUserMedia)
        throw new Error("Device access requires HTTPS or localhost.");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      setDevices(await navigator.mediaDevices.enumerateDevices());
      setLoaded(true);
    } catch (err) {
      onError(
        err instanceof Error ? err.message : "Could not access audio devices.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function changeDevice(i: string, o: string) {
    try {
      await engine.setDevices(i, o);
      setInput(i);
      setOutput(o);
    } catch (err) {
      onError(
        err instanceof Error
          ? err.message
          : "Device selection is not supported in this browser.",
      );
    }
  }
  const hasOutputSupport = "setSinkId" in HTMLMediaElement.prototype;
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">
            <span /> MAKE IT SOUND LIKE YOU
          </div>
          <h1>
            Audio settings<span className="heading-period">.</span>
          </h1>
          <p>A comfortable setup makes for a better conversation.</p>
        </div>
      </div>
      <div className="settings-grid">
        <section className="settings-card">
          <h2>
            <Headphones size={21} />
            Your devices
          </h2>
          <p>
            Allow temporary microphone access to see device names. It will stop
            immediately after the scan.
          </p>
          <button className="secondary" onClick={scan} disabled={busy}>
            {busy ? (
              <LoaderCircle size={16} className="spin" />
            ) : (
              <Search size={16} />
            )}
            Find audio devices
          </button>
          <label>
            Microphone
            <select
              value={input}
              onChange={(e) => changeDevice(e.target.value, output)}
            >
              <option value="">System default microphone</option>
              {devices
                .filter(
                  (d) => d.kind === "audioinput" && d.deviceId !== "default",
                )
                .map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || "Microphone"}
                  </option>
                ))}
            </select>
          </label>
          <label>
            Speakers / headphones
            <select
              value={output}
              disabled={!hasOutputSupport}
              onChange={(e) => changeDevice(input, e.target.value)}
            >
              <option value="">System default output</option>
              {devices
                .filter(
                  (d) => d.kind === "audiooutput" && d.deviceId !== "default",
                )
                .map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || "Audio output"}
                  </option>
                ))}
            </select>
          </label>
          <p className="muted">
            {!hasOutputSupport
              ? "Output selection is not supported by this browser. Choose a device in your system settings."
              : loaded
                ? "Changing microphones during a call mutes your mic. Turn it back on when ready."
                : "Your browser controls access to microphones and playback devices."}
          </p>
        </section>
        <section className="settings-card">
          <h2>
            <SlidersHorizontal size={21} />
            Levels & monitoring
          </h2>
          <div className="toggle-row">
            <div>
              <strong>Local monitor</strong>
              <small>Hear a copy of the responses you send</small>
            </div>
            <button
              className={`toggle ${monitor ? "on" : ""}`}
              role="switch"
              aria-checked={monitor}
              aria-label="Monitor sent responses"
              onClick={() => setMonitor(!monitor)}
            >
              <span />
            </button>
          </div>
          {[
            ["Local monitor volume", monitorVolume, setMonitorVolume],
            ["Incoming customer volume", callVolume, setCallVolume],
            ["Soundboard send volume", clipVolume, setClipVolume],
          ].map(([label, value, setter]) => (
            <label className="settings-range" key={label as string}>
              <span>
                {label as string}
                <b>{Math.round((value as number) * 100)}%</b>
              </span>
              <input
                type="range"
                min="0"
                max="1"
                step=".01"
                value={value as number}
                onChange={(e) =>
                  (setter as (v: number) => void)(Number(e.target.value))
                }
                aria-label={label as string}
              />
            </label>
          ))}
          <div className="setting-hint">
            <ShieldCheck size={16} />
            <span>
              Local monitoring and customer audio are separate. You can mute
              your monitor while still sending a response into the call.
            </span>
          </div>
        </section>
        <section className="settings-card wide">
          <h2>
            <Radio size={21} />
            Voice & connection
          </h2>
          <div className="settings-info-grid">
            <div>
              <strong>Sarah · Consistent female voice</strong>
              <p>
                {clips.filter(c => !c.unavailableReason).length} recorded responses in one female voice.
                {clips.some(c => c.unavailableReason) && ` ${clips.filter(c => c.unavailableReason).length} recordings unavailable.`}
              </p>
            </div>
            <div>
              <strong>Private WebRTC audio</strong>
              <p>
                Audio streams between call participants. This app does not
                record calls or create transcripts.
              </p>
            </div>
            <div>
              <strong>Optional TURN relay</strong>
              <p>
                For restricted networks, the deployer can configure Cloudflare
                TURN credentials. See the project README for setup.
              </p>
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
function Customer({ roomId }: { roomId: string }) {
  const { engine, state } = useAudio();
  const [token] = useState(() => location.hash.slice(1));
  const [ownInvitation] = useState(
    () => readOperatorSession()?.roomId === roomId,
  );
  const [label, setLabel] = useState("BaseWork website meeting");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [credential, setCredential] = useState("");
  const [left, setLeft] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(id);
  }, []);
  async function join() {
    setBusy(true);
    setError("");
    setLeft(false);
    try {
      await engine.unlock();
      let next = credential;
      if (token || !next) {
        const result = await api<{ room: Room; credential: string }>(
          "/join",
          "POST",
          { roomId, token },
        );
        setLabel(result.room.label);
        next = result.credential;
        setCredential(next);
      }
      await engine.connect(roomId, "customer", next);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not join this call.",
      );
    } finally {
      setBusy(false);
    }
  }
  const connected = state.status === "connected";
  const joined = ["waiting", "connecting", "connected"].includes(state.status);
  const elapsed = state.startedAt
    ? Math.floor((Date.now() - state.startedAt) / 1000)
    : 0;
  async function toggleMic() {
    try {
      await engine.setMic(!state.micOn);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to access your microphone.",
      );
    }
  }
  return (
    <div className="customer-page">
      <header>
        <Brand light />
        <span>
          <ShieldCheck size={14} />
          Customer view
        </span>
      </header>
      <main className="customer-main">
        <span className="guest-eyebrow">YOU’RE INVITED TO A CONVERSATION</span>
        <h1>
          {label}
          <span>.</span>
        </h1>
        <p className="customer-subtitle">
          Customer ·{" "}
          <span aria-label="Room code">
            Room {roomId.slice(0, 8).toUpperCase()}
          </span>
        </p>
        <p className="customer-subtitle" aria-label="Room connection mode">HTTPS room link</p>
        {ownInvitation && (
          <div className="role-reminder">
            <Info size={16} />
            <p>
              This is the customer view for a call you created. Keep your
              operator soundboard open, and send this invitation to the other
              device. <a href="/">Back to your operator screen</a>
            </p>
          </div>
        )}
        <section className="customer-card">
          <span className={`guest-status ${connected ? "connected" : ""}`}>
            <i />
            {connected
              ? "Connected"
              : state.status === "waiting"
                ? "Waiting for your operator"
                : state.status === "connecting"
                  ? "Connecting…"
                  : state.status === "ended"
                    ? "Call ended"
                    : state.status === "error"
                      ? "Connection needs attention"
                      : left
                        ? "You left the call"
                        : "Ready to join"}
          </span>
          <div className={`guest-orb ${connected ? "connected" : ""}`}>
            <Headphones size={43} />
            {connected && <span />}
          </div>
          {joined ? (
            <>
              <h2>
                {connected
                  ? state.remotePlayback
                    ? "Your operator is responding…"
                    : "You’re in. Make yourself heard."
                  : state.peerPresent
                    ? "Connecting your audio…"
                    : "Waiting for the operator."}
              </h2>
              <p>
                {connected
                  ? "Speak naturally. You’ll hear the operator’s responses here."
                  : state.peerPresent
                    ? "Both participants are in the room. Establishing the voice connection…"
                    : "The operator is not connected to this room yet. They can return to the soundboard and click Resume operator. Keep this page open."}
              </p>
              <div className="guest-audio">
                <div className="guest-meter-row">
                  <span>Operator audio</span>
                  <Meter
                    level={state.incomingLevel}
                    active={connected}
                    bars={24}
                  />
                </div>
                <div className="guest-meter-row">
                  <span>Your microphone {state.micOn ? "" : "(muted)"}</span>
                  <Meter
                    level={state.outgoingLevel}
                    active={state.micOn}
                    bars={24}
                  />
                </div>
                <span>{time(elapsed)}</span>
              </div>
              <div className="guest-controls">
                <button
                  className={state.micOn ? "" : "muted-mic"}
                  onClick={toggleMic}
                  aria-label={
                    state.micOn ? "Mute microphone" : "Unmute microphone"
                  }
                >
                  {state.micOn ? <Mic size={22} /> : <MicOff size={22} />}
                  <span>{state.micOn ? "Mute" : "Unmute"}</span>
                </button>
                <button
                  className="guest-leave"
                  onClick={() => {
                    engine.leave();
                    setLeft(true);
                  }}
                >
                  <PhoneOff size={22} />
                  <span>Leave call</span>
                </button>
              </div>
              <button
                className="secondary full"
                onClick={join}
                disabled={busy}
              >
                {busy ? "Reconnecting…" : "Reconnect audio"}
              </button>
            </>
          ) : (
            <>
              <h2>
                {state.status === "ended"
                  ? "Thanks for the conversation."
                  : left
                    ? "Thanks for dropping in."
                    : "Come on in."}
              </h2>
              <p>
                {state.status === "ended"
                  ? "This room is now closed. Ask your operator for a new invitation to talk again."
                  : "You don’t need an account. Just allow your microphone when your browser asks."}
              </p>
              {state.status !== "ended" && (
                <button
                  className="primary full guest-join"
                  onClick={join}
                  disabled={busy || (!token && !credential)}
                >
                  {busy ? (
                    <LoaderCircle size={18} className="spin" />
                  ) : (
                    <Phone size={18} />
                  )}{" "}
                  {busy ? "Joining…" : left ? "Rejoin call" : "Join call"}
                  <ArrowRight size={17} />
                </button>
              )}
              {state.status !== "ended" && (
                <button
                  className="speaker-check"
                  disabled={busy}
                  onClick={async () => {
                    try {
                      if (state.playing && state.preview) engine.stop();
                      else await engine.play(openingClip, true);
                    } catch (error) {
                      setError(
                        error instanceof Error
                          ? error.message
                          : "Unable to play the speaker test.",
                      );
                    }
                  }}
                >
                  {state.playing && state.preview ? (
                    <Square size={13} />
                  ) : (
                    <Volume2 size={14} />
                  )}{" "}
                  {state.playing && state.preview
                    ? "Stop speaker test"
                    : "Test speaker before joining"}
                </button>
              )}
            </>
          )}
          {(error || state.status === "error") && (
            <div className="form-error" role="alert">
              {error || state.message}
            </div>
          )}
          {state.needsAudioGesture && (
            <button
              className="secondary full"
              onClick={() =>
                engine
                  .resumeAudio()
                  .catch(() =>
                    setError(
                      "Unable to play audio. Check your browser playback permissions.",
                    ),
                  )
              }
            >
              <Volume2 size={17} />
              Enable audio
            </button>
          )}
          {!token && !credential && (
            <p className="form-error">
              This invitation is incomplete. Ask the operator to copy the full
              invitation link.
            </p>
          )}
          <div className="guest-disclosure">
            <Info size={14} />
            <span>
              This test uses AI-generated, prerecorded responses.
              <br />
              This app does not record your conversation.
            </span>
          </div>
        </section>
        <span className="customer-footer">
          <Link2 size={13} /> One conversation. A direct connection.
        </span>
      </main>
      <footer>
        Powered by <strong>relay.</strong>
        <span>Made for better conversations.</span>
      </footer>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
