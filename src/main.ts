import "./ui/styles.css";
import {
  addPlayer,
  createLobby,
  DEFAULT_TURN_SECONDS,
  MAX_TURN_SECONDS,
  MIN_TURN_SECONDS,
  makeSeatPlayer,
  placeStone,
  quitMatch,
  remainingMs,
  renamePlayer,
  startMatch,
  tick,
  type Capacity,
  type MatchState,
} from "./engine/index.ts";
import { connectRoom, type OnlineSession } from "./net/client.ts";
import { clearDisplayName, readDisplayName, writeDisplayName } from "./net/displayName.ts";
import { clearSeatSession, readSeatSession, writeSeatSession } from "./net/session.ts";
import {
  copyText,
  normalizeRoomId,
  roomIdFromHash,
  roomIdFromParentFrame,
  roomIdFromSearch,
  roomShareUrl,
} from "./net/share.ts";
import { resolveWsUrl } from "./net/wsUrl.ts";
import {
  asTurnSeconds,
  parsePlayerName,
  sanitizePlayerNameInput,
  SESSION_REPLACED_MESSAGE,
  type ClientMessage,
  type SeatPresence,
} from "./protocol.ts";
import { drawBoard, intersectionFromEvent } from "./ui/board.ts";
import { escapeHtml } from "./ui/escape.ts";
import { renderHud } from "./ui/hud.ts";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("#app missing");
const root = app;

type Mode =
  | { kind: "home" }
  | { kind: "hotseat"; capacity: Capacity; match: MatchState }
  | {
      kind: "online";
      match: MatchState | null;
      roomId: string | null;
      playerId: string | null;
      error: string;
      presence: SeatPresence[];
    };

let mode: Mode = { kind: "home" };
let session: OnlineSession | null = null;
let hover: { x: number; y: number } | null = null;
let joinCode = "";
let joinError = "";
let debugOpen = false;
const TURN_SECONDS_KEY = "gomoku.turnSeconds.v1";
const TURN_PRESETS = [3, 5, 10, 15, 30] as const;
let turnSeconds = loadTurnSeconds();
let displayName = readDisplayName(nameStorage()) ?? "";

let nameEditor: { playerId: string; draft: string; wantFocus: boolean; submitted?: string; error?: string } | null = null;
let composingName = false;
let nameRenderDeferred = false;

function setRoute(hash: string, roomId: string | null = null, replace = false): void {
  const url = new URL(location.href);
  url.searchParams.delete("room");
  if (roomId) url.searchParams.set("r", roomId);
  else url.searchParams.delete("r");
  url.hash = hash;
  if (url.href === location.href) return;
  if (replace) history.replaceState(null, "", url);
  else history.pushState(null, "", url);
}

function syncRoomHash(roomId: string, replace = false): void {
  setRoute(`#/r/${roomId}`, roomId, replace);
}

function storage(): Storage | null {
  try {
    return sessionStorage;
  } catch {
    return null;
  }
}

function nameStorage(): Storage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

function rememberName(name: string): void {
  displayName = name;
  try {
    if (name) writeDisplayName(nameStorage(), name);
    else clearDisplayName(nameStorage());
  } catch {
    /* ignore quota / private mode */
  }
}

function loadTurnSeconds(): number {
  try {
    const raw = nameStorage()?.getItem(TURN_SECONDS_KEY);
    return raw ? asTurnSeconds(Number(raw)) : DEFAULT_TURN_SECONDS;
  } catch {
    return DEFAULT_TURN_SECONDS;
  }
}

function saveTurnSeconds(seconds: number): void {
  turnSeconds = seconds;
  try {
    nameStorage()?.setItem(TURN_SECONDS_KEY, String(seconds));
  } catch {
    /* ignore quota / private mode */
  }
}

function currentTurnSeconds(): number {
  try {
    return asTurnSeconds(turnSeconds);
  } catch {
    return DEFAULT_TURN_SECONDS;
  }
}

function syncTurnSetting(rootEl: ParentNode, seconds: number): void {
  const input = rootEl.querySelector<HTMLInputElement>("#turn-seconds");
  if (input) input.value = String(seconds);
  rootEl.querySelectorAll<HTMLButtonElement>("[data-turn]").forEach((btn) => {
    btn.classList.toggle("is-on", Number(btn.dataset.turn) === seconds);
  });
}

function bindTurnSetting(rootEl: ParentNode): void {
  const input = rootEl.querySelector<HTMLInputElement>("#turn-seconds");
  rootEl.querySelectorAll<HTMLButtonElement>("[data-turn]").forEach((btn) => {
    btn.onclick = () => {
      saveTurnSeconds(Number(btn.dataset.turn));
      syncTurnSetting(rootEl, turnSeconds);
    };
  });
  if (!input) return;
  input.oninput = () => {
    try {
      saveTurnSeconds(asTurnSeconds(Number(input.value)));
      syncTurnSetting(rootEl, turnSeconds);
    } catch {
      /* wait until blur */
    }
  };
  input.onblur = () => {
    try {
      saveTurnSeconds(asTurnSeconds(Number(input.value)));
    } catch {
      /* keep last valid */
    }
    syncTurnSetting(rootEl, currentTurnSeconds());
  };
}

function closeNameEditor(): void {
  nameEditor = null;
  composingName = false;
  nameRenderDeferred = false;
}

function goHome(replace = false): void {
  if (mode.kind === "online" && (mode.playerId || mode.roomId)) {
    session?.send({ type: "quit" });
  }
  session?.close();
  session = null;
  clearSeatSession(storage());
  closeNameEditor();
  mode = { kind: "home" };
  joinError = "";
  setRoute("#/", null, replace);
  render();
}

function startHotseat(capacity: Capacity, replace = false): void {
  session?.close();
  session = null;
  let match = createLobby(capacity, currentTurnSeconds() * 1000);
  for (let i = 0; i < capacity; i++) {
    match = addPlayer(match, makeSeatPlayer(i, `local-${i}`));
  }
  match = startMatch(match, Date.now(), Math.random);
  closeNameEditor();
  mode = { kind: "hotseat", capacity, match };
  setRoute(`#/hotseat/${capacity}`, null, replace);
  render();
}

function emptyOnline(error = ""): Extract<Mode, { kind: "online" }> {
  return {
    kind: "online",
    match: null,
    roomId: null,
    playerId: null,
    error,
    presence: [],
  };
}

function ensureOnline(
  initialSessionToken?: string | null,
  joinOnExpiredResume?: Extract<ClientMessage, { type: "join" }>,
): void {
  const url = resolveWsUrl();
  if (!url) {
    if (mode.kind === "online") mode.error = "未配置联机地址。请设置 VITE_WS_URL，例如 ws://127.0.0.1:18765。";
    render();
    return;
  }
  session?.close();
  session = connectRoom(
    url,
    (payload) => {
      if (nameEditor?.submitted &&
          payload.match.players.some((p) => p.id === payload.playerId && p.name === nameEditor?.submitted)) {
        rememberName(nameEditor.submitted);
        closeNameEditor();
      }
      writeSeatSession(storage(), {
        roomId: payload.roomId,
        playerId: payload.playerId,
        sessionToken: payload.sessionToken,
      });
      mode = {
        kind: "online",
        match: payload.match,
        roomId: payload.roomId,
        playerId: payload.playerId,
        error: "",
        presence: payload.presence,
      };
      if (payload.roomId) syncRoomHash(payload.roomId);
      render();
    },
    (message) => {
      if (message === SESSION_REPLACED_MESSAGE && mode.kind === "online") {
        const roomId = mode.roomId;
        closeNameEditor();
        mode = { ...emptyOnline(message), roomId };
        render();
        return;
      }
      if (nameEditor?.submitted) {
        nameEditor.submitted = undefined;
        nameEditor.error = message;
        nameEditor.wantFocus = true;
        render();
        return;
      }
      if (mode.kind === "online") {
        mode = { ...mode, error: message };
      } else {
        mode = emptyOnline(message);
      }
      render();
    },
    { initialSessionToken, joinOnExpiredResume },
  );
}

function createOnline(capacity: Capacity): void {
  clearSeatSession(storage());
  closeNameEditor();
  mode = emptyOnline();
  ensureOnline();
  session?.send({ type: "create", capacity, turnSeconds: currentTurnSeconds(), name: displayName || undefined });
  render();
}

function joinOnline(id: string, replace = false): void {
  if (mode.kind === "online" && mode.roomId === id) return;
  const stored = readSeatSession(storage());
  const resume = stored?.roomId === id ? stored.sessionToken : null;
  if (!resume) clearSeatSession(storage());
  closeNameEditor();
  mode = { ...emptyOnline(), roomId: id };
  syncRoomHash(id, replace);
  const join = { type: "join", roomId: id, name: displayName || undefined } as const;
  ensureOnline(resume, resume ? join : undefined);
  if (!resume) session?.send(join);
  render();
}

function currentMatch(): MatchState | null {
  if (mode.kind === "hotseat") return tick(mode.match, Date.now());
  if (mode.kind === "online") return mode.match ? tick(mode.match, Date.now()) : null;
  return null;
}

function canPlace(match: MatchState): boolean {
  if (match.status !== "playing" || !match.currentPlayerId) return false;
  if (mode.kind === "hotseat") return true;
  if (mode.kind === "online") return mode.playerId === match.currentPlayerId;
  return false;
}

function place(x: number, y: number): void {
  const match = currentMatch();
  if (!match || !canPlace(match) || !match.currentPlayerId) return;
  if (mode.kind === "hotseat") {
    try {
      mode.match = placeStone(match, match.currentPlayerId, x, y, Date.now());
      render();
    } catch {
      /* occupied or not your turn after tick */
    }
    return;
  }
  session?.send({ type: "place", x, y });
}

function renderHome(): string {
  const ws = resolveWsUrl();
  return `
    <main class="home">
      <header class="hero">
        <div class="hero-stones" aria-hidden="true">
          <span class="stone black"></span><span class="stone white"></span><span class="stone black"></span>
        </div>
        <h1>多人五子棋</h1>
        <p class="sub">3 人或 5 人各自竞争 · 棋子黑白轮换，不绑定玩家 · 每手限时可自定</p>
      </header>
      <section class="card turn-setting">
        <span class="turn-setting-label">每手限时</span>
        <div class="turn-presets">
          ${TURN_PRESETS.map(
            (n) =>
              `<button type="button" class="chip-btn ${turnSeconds === n ? "is-on" : ""}" data-turn="${n}">${n} 秒</button>`,
          ).join("")}
        </div>
        <label class="turn-custom">
          <input id="turn-seconds" type="number" inputmode="numeric" min="${MIN_TURN_SECONDS}" max="${MAX_TURN_SECONDS}" step="1" value="${turnSeconds}" />
          <span>秒（${MIN_TURN_SECONDS}–${MAX_TURN_SECONDS}）</span>
        </label>
        <p class="hint tiny">创建房间或同机试玩时生效。超时跳过该玩家且不换色。</p>
      </section>
      <div class="mode-grid">
        <section class="card mode-card featured">
          <div class="mode-icon">⚔</div>
          <h2>联机房间</h2>
          <p class="hint">创建房间后复制链接发给好友，对方打开即可入座。进房后可随时改名。</p>
          <label class="name-field">
            <span class="muted small">你的名称</span>
            <input id="display-name" maxlength="8" placeholder="1～8 个中文、字母或数字" value="${escapeHtml(displayName)}" autocomplete="off" spellcheck="false" />
          </label>
          <div class="btn-pair">
            <button class="btn btn-primary" data-create="3">创建 3 人房</button>
            <button class="btn btn-primary" data-create="5">创建 5 人房</button>
          </div>
          <div class="divider"><span>或输入房间号</span></div>
          <div class="join">
            <input id="join-code" maxlength="6" placeholder="例如 AB23CD" value="${escapeHtml(joinCode)}" autocomplete="off" />
            <button class="btn btn-ghost" data-join>加入</button>
          </div>
          ${joinError ? `<p class="error" role="alert">${escapeHtml(joinError)}</p>` : ""}
          <p class="hint tiny">服务地址：<code>${ws ?? "未配置"}</code></p>
        </section>
        <section class="card mode-card">
          <div class="mode-icon">◎</div>
          <h2>同机试玩</h2>
          <p class="hint">一人扮演全部座位，用来熟悉规则、核对超时、换色与胜负。</p>
          <div class="btn-pair">
            <button class="btn btn-ghost" data-hotseat="3">3 人局</button>
            <button class="btn btn-ghost" data-hotseat="5">5 人局</button>
          </div>
          <ul class="rules">
            <li>落下的子与同色棋子连成五子，落子者独自获胜</li>
            <li>每落一子黑白交替，颜色不绑定玩家</li>
            <li>超时跳过该玩家且不换色，三整轮无人落子则流局</li>
          </ul>
        </section>
      </div>
    </main>
  `;
}

function renderPlayShell(): string {
  return `
    <header class="topbar">
      <a class="brand" href="#/">
        <span class="brand-mark"><span class="stone black"></span><span class="stone white"></span></span>
        多人五子棋
      </a>
      <span class="chip">${mode.kind === "hotseat" ? "同机试玩" : "联机房间"}</span>
    </header>
    ${mode.kind === "online" && mode.error ? `<p class="error">${escapeHtml(mode.error)}</p>` : ""}
    <div class="layout">
      <div class="board-wrap"><canvas id="board" width="1140" height="1140"></canvas></div>
      <aside class="side">
        <div id="hud" class="hud"></div>
        ${
          mode.kind === "hotseat"
            ? `<details class="card debug">
                <summary>调试工具</summary>
                <p class="hint">当前座位直接落子。可指定任意玩家退出，用于验证中途结束。</p>
                <div class="debug-btns" id="debug-quit"></div>
              </details>`
            : ""
        }
      </aside>
    </div>
  `;
}

function bindBoard(match: MatchState): void {
  const canvas = document.querySelector<HTMLCanvasElement>("#board");
  if (!canvas) return;
  const paint = () => drawBoard(canvas, match, hover, canPlace(match));
  paint();
  canvas.onmousemove = (ev) => {
    hover = intersectionFromEvent(canvas, ev);
    paint();
  };
  canvas.onmouseleave = () => {
    hover = null;
    paint();
  };
  canvas.onclick = (ev) => {
    const point = intersectionFromEvent(canvas, ev);
    if (point) place(point.x, point.y);
  };
}

function render(): void {
  if (composingName) {
    nameRenderDeferred = true;
    return;
  }
  nameRenderDeferred = false;
  if (mode.kind === "hotseat") {
    mode.match = tick(mode.match, Date.now());
  }

  if (mode.kind === "home") {
    root.innerHTML = renderHome();
    root.querySelectorAll<HTMLButtonElement>("[data-hotseat]").forEach((btn) => {
      btn.onclick = () => startHotseat(Number(btn.dataset.hotseat) as Capacity);
    });
    root.querySelectorAll<HTMLButtonElement>("[data-create]").forEach((btn) => {
      btn.onclick = () => createOnline(Number(btn.dataset.create) as Capacity);
    });
    const nameInput = root.querySelector<HTMLInputElement>("#display-name");
    if (nameInput) {
      const saveNameInput = () => {
        const next = sanitizePlayerNameInput(nameInput.value);
        if (nameInput.value !== next) nameInput.value = next;
        rememberName(next);
      };
      nameInput.addEventListener("compositionend", saveNameInput);
      nameInput.oninput = (ev) => {
        if (!(ev as InputEvent).isComposing) saveNameInput();
      };
    }
    const input = root.querySelector<HTMLInputElement>("#join-code");
    if (input) {
      input.oninput = () => {
        joinCode = input.value.toUpperCase();
      };
    }
    bindTurnSetting(root);
    const join = () => {
      const code = normalizeRoomId(input?.value ?? "");
      if (code) {
        joinError = "";
        joinOnline(code);
        return;
      }
      joinError = "请输入有效的 6 位房间号";
      render();
      root.querySelector<HTMLInputElement>("#join-code")?.focus();
    };
    root.querySelector<HTMLButtonElement>("[data-join]")!.onclick = join;
    input?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && !ev.isComposing) join();
    });
    return;
  }

  const focusedName = document.activeElement instanceof HTMLInputElement &&
    document.activeElement.hasAttribute("data-name-input") ? document.activeElement : null;
  const selection = focusedName ? [focusedName.selectionStart, focusedName.selectionEnd] as const : null;
  root.innerHTML = renderPlayShell();
  root.querySelector(".brand")?.addEventListener("click", (ev) => {
    ev.preventDefault();
    goHome();
  });
  const match = currentMatch();
  const hud = document.querySelector<HTMLElement>("#hud");
  if (!hud) return;

  if (!match) {
    const pendingId = mode.kind === "online" ? mode.roomId : null;
    const failed = mode.kind === "online" && Boolean(mode.error);
    const pendingShare = pendingId ? roomShareUrl(pendingId) : "";
    hud.innerHTML = `
      <section class="card">
        ${failed ? "" : `<div class="loading"><span class="spinner"></span>${pendingId ? `正在进入房间 ${escapeHtml(pendingId)}…` : "正在连接房间…"}</div>`}
        ${pendingShare ? `<div class="share"><input class="share-url" readonly value="${escapeHtml(pendingShare)}" /><button type="button" class="btn btn-ghost" data-act="copy">复制链接</button></div>` : ""}
      </section>
      <div class="actions"><button class="btn btn-ghost" data-act="home">返回首页</button></div>
    `;
    hud.querySelector('[data-act="home"]')?.addEventListener("click", () => goHome());
    hud.querySelector('[data-act="copy"]')?.addEventListener("click", () => {
      if (!pendingShare) return;
      hud.querySelector<HTMLInputElement>(".share-url")?.select();
      const btn = hud.querySelector<HTMLButtonElement>('[data-act="copy"]');
      void copyText(pendingShare).then((ok) => {
        if (btn) btn.textContent = ok ? "已复制" : "请手动复制";
      });
    });
    return;
  }

  bindBoard(match);
  const youId = mode.kind === "hotseat" ? match.currentPlayerId : mode.playerId;
  const onlineYouId = mode.kind === "online" ? mode.playerId : null;
  const shareUrl =
    mode.kind === "online" && mode.roomId ? roomShareUrl(mode.roomId) : null;
  renderHud(hud, match, Date.now(), {
    youId,
    roomId: mode.kind === "online" ? mode.roomId : null,
    shareUrl,
    renamingId: nameEditor?.playerId ?? null,
    nameDraft: nameEditor?.draft,
    nameError: nameEditor?.error,
    namePending: nameEditor?.submitted != null,
    canRename: (playerId) => onlineYouId == null || playerId === onlineYouId,
    onEditName: (playerId) => {
      const player = match.players.find((p) => p.id === playerId);
      nameEditor = { playerId, draft: player?.name ?? "", wantFocus: true };
      render();
    },
    onNameInput: (value) => {
      if (!nameEditor) return;
      const next = sanitizePlayerNameInput(value);
      nameEditor = { ...nameEditor, draft: next };
      const live = hud.querySelector<HTMLInputElement>("[data-name-input]");
      if (live && live.value !== next) live.value = next;
    },
    onSubmitName: (playerId, name) => {
      if (!nameEditor || nameEditor.submitted || composingName) return;
      let parsed: string;
      try {
        parsed = parsePlayerName(name);
      } catch (err) {
        nameEditor.error = err instanceof Error ? err.message : "名称无效";
        nameEditor.wantFocus = true;
        render();
        return;
      }
      if (mode.kind === "hotseat") {
        mode.match = renamePlayer(mode.match, playerId, parsed);
        closeNameEditor();
      } else {
        nameEditor.submitted = parsed;
        nameEditor.error = undefined;
        session?.send({ type: "rename", name: parsed });
      }
      render();
    },
    onCancelName: () => {
      closeNameEditor();
      render();
    },
    onCopyLink: () => {
      if (!shareUrl) return;
      hud.querySelector<HTMLInputElement>(".share-url")?.select();
      const btn = hud.querySelector<HTMLButtonElement>('[data-act="copy"]');
      void copyText(shareUrl).then((ok) => {
        if (btn) btn.textContent = ok ? "已复制" : "请手动复制";
      });
    },
    onHome: () => goHome(),
    presence: mode.kind === "online" ? mode.presence : undefined,
    onStart:
      mode.kind === "online"
        ? () => session?.send({ type: "start" })
        : undefined,
    onReady:
      mode.kind === "online"
        ? (ready) => session?.send({ type: "ready", ready })
        : undefined,
    onQuit: (playerId) => {
      closeNameEditor();
      if (mode.kind === "hotseat") {
        mode.match = quitMatch(mode.match, playerId);
        render();
      } else {
        goHome();
      }
    },
  });
  const nameField = hud.querySelector<HTMLInputElement>("[data-name-input]");
  nameField?.addEventListener("compositionstart", () => { composingName = true; });
  nameField?.addEventListener("compositionend", () => {
    composingName = false;
    if (!nameEditor) return;
    nameEditor.draft = sanitizePlayerNameInput(nameField.value);
    nameField.value = nameEditor.draft;
    if (nameRenderDeferred) requestAnimationFrame(() => { if (nameRenderDeferred) render(); });
  });
  if (nameField && !nameField.disabled && (focusedName || nameEditor?.wantFocus)) {
    nameField.focus();
    nameField.setSelectionRange(selection?.[0] ?? nameField.value.length, selection?.[1] ?? nameField.value.length);
    if (nameEditor) nameEditor.wantFocus = false;
  }

  if (mode.kind === "hotseat") {
    const details = document.querySelector<HTMLDetailsElement>("details.debug");
    if (details) {
      details.open = debugOpen;
      details.ontoggle = () => {
        debugOpen = details.open;
      };
    }
    const box = document.querySelector("#debug-quit");
    if (box) {
      box.innerHTML = match.players
        .map((p) => `<button class="btn btn-ghost btn-sm" data-qid="${escapeHtml(p.id)}" style="--c:${p.seatColor}"><span class="dot"></span>${escapeHtml(p.name)}退出</button>`)
        .join("");
      box.querySelectorAll<HTMLButtonElement>("[data-qid]").forEach((btn) => {
        btn.onclick = () => {
          if (mode.kind !== "hotseat") return;
          mode.match = quitMatch(mode.match, btn.dataset.qid!);
          render();
        };
      });
    }
  }
}

function applyRoute(initial = false): void {
  const roomId = roomIdFromSearch(location.search) ?? roomIdFromHash(location.hash) ??
    (initial ? roomIdFromParentFrame() : null);
  if (roomId) {
    joinOnline(roomId, true);
    return;
  }
  const hash = location.hash.replace(/^#/, "") || "/";
  const hotseat = hash.match(/^\/hotseat\/(3|5)$/);
  if (hotseat) {
    const capacity = Number(hotseat[1]) as Capacity;
    if (mode.kind !== "hotseat" || mode.capacity !== capacity) startHotseat(capacity, true);
    return;
  }
  if (mode.kind !== "home") goHome(true);
  else if (initial) render();
}

function pulse(): void {
  if (mode.kind === "hotseat") {
    const before = mode.match;
    mode.match = tick(mode.match, Date.now());
    if (
      before.currentPlayerId !== mode.match.currentPlayerId ||
      before.status !== mode.match.status ||
      before.consecutiveTimeouts !== mode.match.consecutiveTimeouts
    ) {
      render();
      return;
    }
  }
  const match = currentMatch();
  const countdown = document.querySelector(".countdown");
  const canvas = document.querySelector<HTMLCanvasElement>("#board");
  if (!match || !countdown || !canvas) return;
  if (match.status === "playing") {
    const remain = remainingClock(match);
    countdown.textContent = String(Math.ceil(remain / 1000));
    const ring = document.querySelector<HTMLElement>(".ring");
    if (ring && match.turnDurationMs > 0) {
      ring.style.setProperty("--p", String(Math.max(0, Math.min(1, remain / match.turnDurationMs))));
    }
    drawBoard(canvas, match, hover, canPlace(match));
  }
}

function remainingClock(match: MatchState): number {
  return remainingMs(match, Date.now());
}

window.addEventListener("hashchange", () => applyRoute());
window.addEventListener("popstate", () => applyRoute());
setInterval(pulse, 100);

applyRoute(true);
