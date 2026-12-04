import { describe, expect, it } from "vitest";
import { clearDisplayName, readDisplayName, writeDisplayName } from "./displayName.ts";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

describe("本机展示名", () => {
  it("读写合法名称并拒绝损坏数据", () => {
    const storage = memoryStorage();
    expect(readDisplayName(storage)).toBeNull();
    writeDisplayName(storage, "棋圣");
    expect(readDisplayName(storage)).toBe("棋圣");
    clearDisplayName(storage);
    expect(readDisplayName(storage)).toBeNull();
    storage.setItem("gomoku.displayName.v1", "<script>");
    expect(readDisplayName(storage)).toBeNull();
  });
});
