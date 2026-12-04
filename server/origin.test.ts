import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.ts";
import { originAllowed } from "./origin.ts";

describe("Origin 白名单", () => {
  const productionEnv = readFileSync(new URL("../deploy/.env.production.example", import.meta.url), "utf8");
  const productionConfig = loadConfig(parseEnv(productionEnv));

  it("生产模板放行 TOP、Toy 预览和配置的 B 站宿主后缀", () => {
    expect(originAllowed("https://gomoku.jopatk.top", productionConfig)).toBe(true);
    expect(originAllowed("https://www.bilibili.com", productionConfig)).toBe(true);
    expect(originAllowed("https://m.bilibili.com", productionConfig)).toBe(true);
    expect(originAllowed("https://www.bilibilitoy.com", productionConfig)).toBe(true);
    expect(originAllowed("https://preview.hdslb.com", productionConfig)).toBe(true);
  });

  it("拒绝无关站点、缺 Origin 和本地来源（生产默认）", () => {
    expect(originAllowed("https://evil.example", productionConfig)).toBe(false);
    expect(originAllowed("https://other.bilibilitoy.com", productionConfig)).toBe(false);
    expect(originAllowed(undefined, productionConfig)).toBe(false);
    expect(originAllowed("http://127.0.0.1:5173", productionConfig)).toBe(false);
  });

  it("开发配置可放行本机 Origin 与缺 Origin", () => {
    const dev = loadConfig({
      NODE_ENV: "development",
      GOMOKU_ALLOWED_ORIGINS: "",
      GOMOKU_ALLOWED_ORIGIN_HOST_SUFFIXES: "",
    });
    expect(originAllowed(undefined, dev)).toBe(true);
    expect(originAllowed("http://127.0.0.1:5173", dev)).toBe(true);
    expect(originAllowed("http://localhost:4173", dev)).toBe(true);
  });
});
