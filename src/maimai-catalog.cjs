"use strict";
// 舞萌 DX 曲库缓存：落雪公共接口 GET /api/v0/maimai/song/list?notes=true，缓存在 cacheDir/maimai-songs.json。
//
// 专门服务 /maip50，跟中二主曲库（catalog.cjs）分开存，避免拖慢中二启动或在落雪临时波动时影响主功能：
//   - 按需懒加载（ensureReady）：首次查 /maip50 时才读缓存/拉取，过期后自动刷新
//   - 并发合并：同时有多个请求触发刷新时只发一次网络请求
//   - 拉取失败但有旧缓存时退回旧缓存

const fs = require("node:fs");
const path = require("node:path");

function normalizeSongType(type) {
  const raw = String(type || "").trim().toLowerCase();
  if (raw === "dx") return "dx";
  if (raw === "sd" || raw === "standard") return "standard";
  if (raw === "utage") return "utage";
  return "";
}

function sumNotes(notes) {
  if (!notes || typeof notes !== "object") return 0;
  const total = Number(notes.total);
  if (Number.isFinite(total) && total > 0) return Math.round(total);
  const parts = ["tap", "hold", "slide", "touch", "break"];
  let sum = 0;
  for (const key of parts) {
    const v = Number(notes[key]);
    if (Number.isFinite(v) && v > 0) sum += v;
  }
  return Math.round(sum);
}

function createMaimaiCatalog({ lxns, cacheDir, refreshMs = 6 * 60 * 60 * 1000, now = Date.now, log = () => {} } = {}) {
  const songsFile = path.join(cacheDir, "maimai-songs.json");
  let data = null;          // { songs, genres, versions }
  let byId = new Map();     // number -> song
  let fetchedAt = 0;
  let inflight = null;

  function build(songList, at) {
    data = songList;
    byId = new Map((songList.songs || []).map((song) => [Number(song.id), song]));
    fetchedAt = at;
  }

  function readCache() {
    try {
      const parsed = JSON.parse(fs.readFileSync(songsFile, "utf8"));
      if (!Array.isArray(parsed?.data?.songs)) return null;
      return { songs: parsed.data, at: Number(parsed.fetchedAt) || 0, withNotes: parsed.notes === true };
    } catch {
      return null;
    }
  }

  function writeCache(payload) {
    fs.mkdirSync(cacheDir, { recursive: true });
    const tmp = songsFile + "." + process.pid + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify({ fetchedAt: now(), notes: true, data: payload }));
    fs.renameSync(tmp, songsFile);
  }

  async function refresh() {
    const songs = await lxns.maimaiSongList({ notes: true });
    if (!Array.isArray(songs?.songs) || !songs.songs.length) throw new Error("落雪返回的舞萌曲目列表是空的");
    build(songs, now());
    try {
      writeCache(songs);
    } catch (error) {
      log("⚠ 舞萌曲库缓存写不进去：" + error.message);
    }
    return { songs: songs.songs.length };
  }

  async function loadOnce() {
    if (data && now() - fetchedAt < refreshMs) return { source: "memory" };
    const cached = readCache();
    if (cached && cached.withNotes && now() - cached.at < refreshMs) {
      build(cached.songs, cached.at);
      return { source: "cache" };
    }
    try {
      await refresh();
      return { source: "lxns" };
    } catch (error) {
      if (data) {
        log("⚠ 刷新落雪舞萌曲库失败，继续用内存中的旧曲库：" + error.message);
        return { source: "stale-memory" };
      }
      if (cached) {
        build(cached.songs, cached.at);
        log("⚠ 拉落雪舞萌曲库失败，先用旧缓存：" + error.message);
        return { source: "stale-cache" };
      }
      throw new Error("拉不到落雪舞萌曲库，本地也没有缓存：" + error.message);
    }
  }

  function ensureReady() {
    if (data && now() - fetchedAt < refreshMs) return Promise.resolve({ source: "memory" });
    if (!inflight) inflight = loadOnce().finally(() => { inflight = null; });
    return inflight;
  }

  function getSong(songId) {
    return byId.get(Number(songId)) || null;
  }

  // 查找指定谱面的定数和理论满 DX 分（totalNotes * 3）。
  // 落雪舞萌谱面按 difficulties.standard / difficulties.dx / difficulties.utage 分组，
  // 同一首曲目 ID 可以同时拥有 standard 和 dx 谱面，所以必须带 type。
  function getChart(songId, type, levelIndex) {
    const song = getSong(songId);
    if (!song || !song.difficulties) return null;
    const normalized = normalizeSongType(type);
    if (!normalized) return null;
    const list = song.difficulties[normalized];
    if (!Array.isArray(list)) return null;
    const idx = Number(levelIndex);
    const chart = list.find((item) => Number(item.difficulty) === idx) || null;
    if (!chart) return null;
    const totalNotes = sumNotes(chart.notes);
    return {
      song,
      chart,
      type: normalized,
      ds: Number(chart.level_value) || 0,
      level: String(chart.level || ""),
      totalNotes,
      maxDxScore: totalNotes * 3,
    };
  }

  return {
    ready: ensureReady,
    ensureReady,
    refresh,
    get loaded() { return Boolean(data); },
    get size() { return data ? data.songs.length : 0; },
    get fetchedAt() { return fetchedAt; },
    getSong,
    getChart,
    normalizeSongType,
  };
}

module.exports = { createMaimaiCatalog, normalizeSongType, sumNotes };
