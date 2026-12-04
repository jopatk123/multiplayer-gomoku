const DEFAULT_PUBLIC_ORIGIN = "https://gomoku.jopatk.top";
const EMBEDDED_HOST_RE = /(^|\.)(bilibili\.com|bilibilitoy\.com|hdslb\.com)$/i;
const ROOM_CODE_RE = /^[A-Za-z0-9]+$/;

function canonicalOrigin(): string {
  const injected = import.meta.env.VITE_PUBLIC_URL?.trim();
  return (injected || DEFAULT_PUBLIC_ORIGIN).replace(/\/$/, "");
}

export function isEmbeddedHost(hostname: string): boolean {
  return EMBEDDED_HOST_RE.test(hostname);
}

export function roomIdFromHash(hash: string): string | null {
  const path = hash.replace(/^#/, "") || "/";
  const match = path.match(/^\/r\/([A-Za-z0-9]+)$/i);
  return match?.[1] ? match[1].toUpperCase() : null;
}

export function roomIdFromSearch(search: string): string | null {
  const raw = search.startsWith("?") ? search.slice(1) : search;
  if (!raw) return null;
  const params = new URLSearchParams(raw);
  const value = (params.get("r") ?? params.get("room") ?? "").trim().toUpperCase();
  return ROOM_CODE_RE.test(value) ? value : null;
}

export function roomIdFromHref(href: string): string | null {
  try {
    const url = new URL(href, "https://gomoku.invalid");
    return roomIdFromSearch(url.search) ?? roomIdFromHash(url.hash);
  } catch {
    return roomIdFromHash(href);
  }
}

export function roomIdFromParentFrame(): string | null {
  try {
    if (typeof window === "undefined" || window.parent === window) return null;
    return roomIdFromSearch(window.parent.location.search) ?? roomIdFromHash(window.parent.location.hash);
  } catch {
    return null;
  }
}

export function roomShareUrl(roomId: string, pageUrl = location.href): string {
  const id = roomId.toUpperCase();
  const source = new URL(pageUrl);
  const url = isEmbeddedHost(source.hostname) ? new URL(`${canonicalOrigin()}/`) : new URL(source.href);
  url.search = "";
  url.searchParams.set("r", id);
  url.hash = `/r/${id}`;
  return url.toString();
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  const input = document.createElement("textarea");
  input.value = text;
  input.setAttribute("readonly", "");
  input.style.position = "fixed";
  input.style.left = "-9999px";
  document.body.append(input);
  input.select();
  const ok = document.execCommand("copy");
  input.remove();
  return ok;
}
