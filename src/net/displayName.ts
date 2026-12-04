import { parsePlayerName } from "../protocol.ts";

export const DISPLAY_NAME_KEY = "gomoku.displayName.v1";

type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

export function readDisplayName(storage: StorageLike | null | undefined): string | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(DISPLAY_NAME_KEY);
    if (!raw) return null;
    return parsePlayerName(raw);
  } catch {
    return null;
  }
}

export function writeDisplayName(storage: StorageLike | null | undefined, name: string): void {
  storage?.setItem(DISPLAY_NAME_KEY, parsePlayerName(name));
}

export function clearDisplayName(storage: StorageLike | null | undefined): void {
  storage?.removeItem(DISPLAY_NAME_KEY);
}
