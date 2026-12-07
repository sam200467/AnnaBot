"use strict";
// 水鱼查分器（diving-fish.com）公开接口兜底客户端：仅在 /maip50 <水鱼用户名> 免绑定查指定水鱼用户名时按需使用。
//
// 注意：公开 POST /api/maimaidxprober/query/player 只返回对方的 B50（最多 50 首），不是全曲成绩；
// 因此出图时必须明确标注「仅基于 B50 曲池」。曲目定数和总物量来自 GET /api/maimaidxprober/music_data（本地缓存）。

const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_BASE = "https://www.diving-fish.com/api/maimaidxprober";

class DivingFishError extends Error {
  constructor(message, { status = 0, code = "unknown" } = {}) {
    super(message);
    this.name = "DivingFishError";
    this.status = status;
    this.code = code;
  }
}

function createDivingFishClient({
  baseUrl = DEFAULT_BASE,
  cacheDir,
  refreshMs = 6 * 60 * 60 * 1000,
  fetchImpl = fetch,
  timeoutMs = 20000,
  now = Date.now,
  log = () => {},
} = {}) {
  const base = String(baseUrl || DEFAULT_BASE).replace(/\/+$/, "");
  const musicFile = cacheDir ? path.join(cacheDir, "df-music-data.json") : null;
  let musicMap = null;      // string(id) -> music item
  let fetchedAt = 0;
  let inflight = null;

  function buildMusic(list, at) {
    musicMap = new Map(list.map((item) => [String(item.id), item]));
    fetchedAt = at;
  }

  function readCache() {
    if (!musicFile) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(musicFile, "utf8"));
      if (!Array.isArray(parsed?.data)) return null;
      return { data: parsed.data, at: Number(parsed.fetchedAt) || 0 };
    } catch {
      return null;
    }
  }

  function writeCache(list) {
    if (!musicFile) return;
    fs.mkdirSync(cacheDir, { recursive: true });
    const tmp = musicFile + "." + process.pid + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify({ fetchedAt: now(), data: list }));
    fs.renameSync(tmp, musicFile);
  }

  async function fetchJson(subPath, init = {}) {
    let res;
    try {
      res = await fetchImpl(base + subPath, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      const isTimeout = error?.name === "TimeoutError" || error?.name === "AbortError";
      throw new DivingFishError(
        isTimeout ? "请求水鱼查分器超时" : "连不上水鱼查分器：" + (error?.cause?.code || error?.message || error),
        { code: isTimeout ? "timeout" : "network" },
      );
    }
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON 原样处理 */ }
    if (!res.ok) {
      const message = json?.message || json?.msg || text.slice(0, 200) || "HTTP " + res.status;
      let code = "unknown";
      if (res.status === 400) code = "player_not_found";
      else if (res.status === 403) code = "privacy_scores";
      else if (res.status === 429) code = "rate_limited";
      else if (res.status >= 500) code = "server";
      throw new DivingFishError(message, { status: res.status, code });
    }
    return json;
  }

  async function loadMusicOnce() {
    if (musicMap && now() - fetchedAt < refreshMs) return musicMap;
    const cached = readCache();
    if (cached && now() - cached.at < refreshMs) {
      buildMusic(cached.data, cached.at);
      return musicMap;
    }
    try {
      const list = await fetchJson("/music_data");
      if (!Array.isArray(list) || !list.length) throw new DivingFishError("水鱼返回的曲目列表为空", { code: "server" });
      buildMusic(list, now());
      try { writeCache(list); } catch (error) { log("⚠ 水鱼曲库缓存写不进去：" + error.message); }
      return musicMap;
    } catch (error) {
      if (musicMap) return musicMap;
      if (cached) {
        buildMusic(cached.data, cached.at);
        log("⚠ 拉水鱼曲库失败，先用旧缓存：" + error.message);
        return musicMap;
      }
      throw error;
    }
  }

  function ensureMusicData() {
    if (musicMap && now() - fetchedAt < refreshMs) return Promise.resolve(musicMap);
    if (!inflight) inflight = loadMusicOnce().finally(() => { inflight = null; });
    return inflight;
  }

  async function queryPlayer(username) {
    const name = String(username || "").trim();
    if (!name) throw new DivingFishError("缺少水鱼用户名", { status: 400, code: "player_not_found" });
    return fetchJson("/query/player", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: name, b50: true }),
    });
  }

  // 水鱼曲目总物量：charts[level_index].notes 数组求和 × 3
  function getChart(songId, levelIndex) {
    if (!musicMap) return null;
    const item = musicMap.get(String(songId));
    if (!item) return null;
    const idx = Number(levelIndex);
    const chart = Array.isArray(item.charts) ? item.charts[idx] : null;
    const notesArr = Array.isArray(chart?.notes) ? chart.notes : null;
    const totalNotes = notesArr ? notesArr.reduce((sum, n) => sum + (Number(n) || 0), 0) : 0;
    const ds = Array.isArray(item.ds) ? Number(item.ds[idx]) || 0 : 0;
    const level = Array.isArray(item.level) ? String(item.level[idx] || "") : "";
    return {
      song: item,
      ds,
      level,
      totalNotes,
      maxDxScore: totalNotes * 3,
      type: String(item.type || "").toUpperCase() === "DX" ? "dx" : "standard",
    };
  }

  return {
    queryPlayer,
    ensureMusicData,
    getChart,
  };
}

module.exports = { createDivingFishClient, DivingFishError, DEFAULT_BASE };
