import { describe, expect, it } from "vitest";
import {
  isEmbeddedHost,
  roomIdFromHash,
  roomIdFromHref,
  roomIdFromSearch,
  roomShareUrl,
} from "./share.ts";

describe("房间分享链接", () => {
  it("从 hash 解析房间号", () => {
    expect(roomIdFromHash("#/r/Ab23Cd")).toBe("AB23CD");
    expect(roomIdFromHash("/r/xyz")).toBeNull();
    expect(roomIdFromHash("#/online")).toBeNull();
    expect(roomIdFromHash("#/")).toBeNull();
  });

  it("从 query 解析房间号，兼容微信等丢掉 hash 的分享", () => {
    expect(roomIdFromSearch("?r=Ab23Cd")).toBe("AB23CD");
    expect(roomIdFromSearch("r=xyz&from_spmid=toy")).toBeNull();
    expect(roomIdFromSearch("?r=invalid&room=d5ltck")).toBe("D5LTCK");
    expect(roomIdFromSearch("?room=d5ltck")).toBe("D5LTCK");
    expect(roomIdFromSearch("?from_spmid=toy.toy-detail..0")).toBeNull();
    expect(roomIdFromSearch("")).toBeNull();
  });

  it("优先读 query，hash 作为兜底", () => {
    expect(roomIdFromHref("http://127.0.0.1:5173/?r=abc234#/")).toBe("ABC234");
    expect(roomIdFromHref("http://127.0.0.1:5173/#/r/abc234")).toBe("ABC234");
    expect(roomIdFromHref("https://gomoku.jopatk.top/?r=abc234#/r/abc234")).toBe("ABC234");
    expect(roomIdFromHref("https://gomoku.jopatk.top/")).toBeNull();
  });

  it("识别 Toy 外壳与内容 iframe 宿主", () => {
    expect(isEmbeddedHost("www.bilibili.com")).toBe(true);
    expect(isEmbeddedHost("www.bilibilitoy.com")).toBe(true);
    expect(isEmbeddedHost("s1.hdslb.com")).toBe(true);
    expect(isEmbeddedHost("gomoku.jopatk.top")).toBe(false);
    expect(isEmbeddedHost("127.0.0.1")).toBe(false);
  });

  it("本地用当前页生成带 query 和 hash 的进房链接", () => {
    const local = roomShareUrl("d5ltck", "http://127.0.0.1:5173/#/");
    expect(local).toBe("http://127.0.0.1:5173/?r=D5LTCK#/r/D5LTCK");
  });

  it("Toy 内不复制 iframe 地址，改成站点正式地址，避免外壳丢掉房间号", () => {
    expect(roomShareUrl("rppm23", "https://www.bilibili.com/toy/gomoku/index.html")).toBe(
      "https://gomoku.jopatk.top/?r=RPPM23#/r/RPPM23",
    );
    expect(
      roomShareUrl("abc234", "https://www.bilibilitoy.com/bfs/static/toy/gomoku/index.html?from_spmid=x#/"),
    ).toBe("https://gomoku.jopatk.top/?r=ABC234#/r/ABC234");
  });
});
