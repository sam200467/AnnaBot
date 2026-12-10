"use strict";
// 日服谱面统计（ChuniSupport）：从 https://static.chunisupport.net/v1 拉取各难度达成率统计和曲目索引，
// 缓存在 cacheDir 下（默认每 12 小时自动刷新，ChuniSupport 每天更新两次）。
//
// 为什么拉 5 份 chart-stats/*.json 外加 1 份 songs.json：
//   - chart-stats/{BASIC,ADVANCED,EXPERT,MASTER,ULTIMA}.json 带每个谱面的日服定数、游玩人数、各评级/连击人数；
//     统计按日服全曲、全难度（含红黄绿）、日服定数归档（WORLD'S END 没有定数，不拉）。
//   - songs.json 里的 official_idx 就是落雪曲库的曲目数字 ID（2026-12-10 实测 1403/1414 精确命中、0 重名冲突），
//     供 /谱面分析 按 song.id + level_index 精确对上对应谱面的日服统计；对不上时再按曲名兜底。
//
// 静态接口无需鉴权；ChuniSupport 使用条款第 5 条规定仅限免费、非商业用途。

const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_BASE_URL = "https://static.chunisupport.net/v1";
const DEFAULT_REFRESH_MS = 12 * 60 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 30000;

const DIFFICULTIES = [
  { index: 0, name: "BASIC", short: "BAS" },
  { index: 1, name: "ADVANCED", short: "ADV" },
  { index: 2, name: "EXPERT", short: "EXP" },
  { index: 3, name: "MASTER", short: "MAS" },
  { index: 4, name: "ULTIMA", short: "ULT" },
];

const METRICS = Object.freeze({
  sss: { key: "sssRate", label: "鸟(SSS)", shortLabel: "鸟率" },
  sssp: { key: "ssspRate", label: "鸟+(SSS+)", shortLabel: "鸟+率" },
  aj: { key: "ajRate", label: "AJ", shortLabel: "AJ率" },
});

// 按定数算等级：7 以上 .0~.4 是整数档（14.0~14.4 → "14"），.5~.9 是 + 档（14.5~14.9 → "14+"）；
// 6 及以下没有 + 档，全归整数档。用十分位整数算，避开浮点误差。
function levelOfConstant(constant) {
  const c10 = Math.round(Number(constant) * 10);
  if (!(c10 > 0)) return "";
  const major = Math.floor(c10 / 10);
  const minor = c10 % 10;
  return major >= 7 && minor >= 5 ? major + "+" : String(major);
}

// 展示给玩家看的一档定数区间，比如 "14" → "14.0~14.4"，"14+" → "14.5~14.9"；6 以下只有整数定数就不补小数区间
function levelRangeText(level) {
  const match = String(level || "").match(/^(\d{1,2})(\+?)$/);
  if (!match) return "";
  const major = Number(match[1]);
  if (major < 7) return "";
  return match[2] ? major + ".5~" + major + ".9" : major + ".0~" + major + ".4";
}

function normalizeTitle(text) {
  return String(text || "").normalize("NFKC").trim().toLowerCase();
}

function safeRate(numerator, total) {
  if (!(total > 0)) return 0;
  const value = numerator / total;
  return Math.max(0, Math.min(1, value));
}

// ISO 时间转成北京时间（或日服时间）日期「2026.12.10」，给文字排行榜落款用
function formatDate(isoOrMs) {
  const date = typeof isoOrMs === "number" ? new Date(isoOrMs) : new Date(isoOrMs || 0);
  if (Number.isNaN(date.getTime()) || date.getTime() <= 0) return "";
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date).map((part) => [part.type, part.value]),
  );
  return parts.year + "." + parts.month + "." + parts.day;
}

// 把各难度原始 JSON + songs.json 整理成扁平谱面表
function normalizeDataset(difficultyPayloads, songsPayload) {
  const officialBySongId = new Map();
  for (const song of songsPayload?.songs || []) {
    const idx = Number(song?.official_idx);
    if (song?.id && Number.isFinite(idx) && idx > 0) officialBySongId.set(String(song.id), idx);
  }

  let updatedAt = "";
  const charts = [];
  for (const diff of DIFFICULTIES) {
    const payload = difficultyPayloads[diff.name];
    if (!payload || !Array.isArray(payload.charts)) continue;
    if (payload.generated_at && (!updatedAt || String(payload.generated_at) > updatedAt)) {
      updatedAt = String(payload.generated_at);
    }
    for (const row of payload.charts) {
      const constant = Number(row?.const);
      const playerCount = Number(row?.player_count);
      if (!(constant > 0) || !(playerCount > 0)) continue;
      const const10 = Math.round(constant * 10);
      const rank = row.rank || {};
      const combo = row.combo || {};
      const max = Number(rank.max) || 0;
      const sssp = Number(rank.sssp) || 0;
      const sss = Number(rank.sss) || 0;
      const ajc = Number(combo.ajc) || 0;
      const aj = Number(combo.aj) || 0;
      const songId = String(row.song_id || "");
      charts.push({
        songId,
        officialId: officialBySongId.get(songId) ?? null,
        title: String(row.title || ""),
        difficulty: diff.index,
        diffShort: diff.short,
        constant: const10 / 10,
        const10,
        level: levelOfConstant(const10 / 10),
        playerCount,
        sssRate: safeRate(max + sssp + sss, playerCount),
        ssspRate: safeRate(max + sssp, playerCount),
        ajRate: safeRate(ajc + aj, playerCount),
      });
    }
  }
  return { updatedAt, charts };
}

// 排名口径：按达成率从高到低的标准竞赛排名（第 1 名 = 达成率最高，同率同名次）
function rankInGroup(group, rateKey, value) {
  let higher = 0;
  for (const item of group) {
    if (item[rateKey] > value) higher++;
  }
  return { rank: higher + 1, total: group.length };
}

function createChartStats({
  cacheDir,
  baseUrl = DEFAULT_BASE_URL,
  refreshMs = DEFAULT_REFRESH_MS,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = globalThis.fetch,
  now = Date.now,
  log = () => {},
} = {}) {
  const cacheFile = cacheDir ? path.join(cacheDir, "chunisupport-stats.json") : null;
  let dataset = null;       // { updatedAt, charts }
  let fetchedAt = 0;
  let byOfficial = new Map(); // `${officialId}:${difficulty}` -> chart
  let byTitle = new Map();    // `${normalizedTitle}:${difficulty}` -> chart[]
  let byConst10 = new Map();  // const10 -> chart[]
  let byLevel = new Map();    // level -> chart[]
  let inflight = null;
  let timer = null;

  function buildIndex(next, at) {
    dataset = next;
    fetchedAt = at;
    byOfficial = new Map();
    byTitle = new Map();
    byConst10 = new Map();
    byLevel = new Map();
    for (const item of next.charts) {
      if (item.officialId !== null) byOfficial.set(item.officialId + ":" + item.difficulty, item);
      const tKey = normalizeTitle(item.title) + ":" + item.difficulty;
      const tList = byTitle.get(tKey);
      if (tList) tList.push(item);
      else byTitle.set(tKey, [item]);

      const cList = byConst10.get(item.const10);
      if (cList) cList.push(item);
      else byConst10.set(item.const10, [item]);

      const lList = byLevel.get(item.level);
      if (lList) lList.push(item);
      else byLevel.set(item.level, [item]);
    }
  }

  function readCache() {
    if (!cacheFile) return null;
    try {
      const raw = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
      if (!Array.isArray(raw?.data?.charts) || !raw.data.charts.length) return null;
      return { data: raw.data, at: Number(raw.fetchedAt) || 0 };
    } catch {
      return null;
    }
  }

  function writeCache(next, at) {
    if (!cacheFile) return;
    fs.mkdirSync(cacheDir, { recursive: true });
    const tmp = cacheFile + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify({ fetchedAt: at, data: next }));
    fs.renameSync(tmp, cacheFile);
  }

  async function fetchJson(pathname) {
    const url = baseUrl.replace(/\/+$/, "") + pathname;
    const response = await fetchImpl(url, {
      headers: { "User-Agent": "AnnaBot/chart-stats" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error("ChuniSupport " + pathname + " 返回 HTTP " + response.status);
    return response.json();
  }

  async function refresh() {
    if (inflight) return inflight;
    inflight = (async () => {
      const [songsPayload, ...diffResults] = await Promise.all([
        fetchJson("/songs.json"),
        ...DIFFICULTIES.map((diff) => fetchJson("/chart-stats/" + diff.name + ".json")),
      ]);
      const payloads = {};
      DIFFICULTIES.forEach((diff, i) => { payloads[diff.name] = diffResults[i]; });
      const next = normalizeDataset(payloads, songsPayload);
      if (!next.charts.length) throw new Error("ChuniSupport 返回的谱面统计是空的");
      const at = now();
      buildIndex(next, at);
      try {
        writeCache(next, at);
      } catch (error) {
        log("⚠ ChuniSupport 统计缓存写不进去：" + error.message);
      }
      return { charts: next.charts.length, updatedAt: next.updatedAt };
    })();
    try {
      return await inflight;
    } finally {
      inflight = null;
    }
  }

  async function ensureReady() {
    if (dataset && now() - fetchedAt < refreshMs) return { source: "memory" };
    const cached = dataset ? { data: dataset, at: fetchedAt } : readCache();
    if (cached && now() - cached.at < refreshMs) {
      if (!dataset) buildIndex(cached.data, cached.at);
      return { source: "cache" };
    }
    try {
      await refresh();
      return { source: "remote" };
    } catch (error) {
      if (cached) {
        if (!dataset) buildIndex(cached.data, cached.at);
        log("⚠ 拉 ChuniSupport 统计失败，先用旧缓存：" + error.message);
        return { source: "stale-cache" };
      }
      throw error;
    }
  }

  function start() {
    if (timer) return;
    timer = setInterval(() => {
      refresh()
        .then((r) => log("ChuniSupport 统计已刷新：" + r.charts + " 张谱面"))
        .catch((error) => log("⚠ ChuniSupport 统计刷新失败（继续用旧的）：" + error.message));
    }, refreshMs);
    timer.unref?.();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  // 查询某定数或某等级的达成率排行（order: "asc" 从低到高 / "desc" 从高到低）
  function ranking({ filter, metric = "sss", order = "asc", limit = 20 }) {
    if (!dataset) return null;
    const meta = METRICS[metric] || METRICS.sss;
    const key = meta.key;
    let pool = [];
    if (filter.kind === "constant") {
      pool = (byConst10.get(filter.const10) || []).slice();
    } else if (filter.kind === "level") {
      pool = (byLevel.get(filter.value) || []).slice();
    }
    const sortedRates = pool.map((item) => item[key]).sort((a, b) => a - b);
    const mid = Math.floor(sortedRates.length / 2);
    const medianRate = !sortedRates.length
      ? 0
      : sortedRates.length % 2
        ? sortedRates[mid]
        : (sortedRates[mid - 1] + sortedRates[mid]) / 2;
    const diffCounts = { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0 };
    for (const item of pool) {
      if (diffCounts[item.difficulty] !== undefined) diffCounts[item.difficulty]++;
    }

    const dir = order === "desc" ? -1 : 1;
    pool.sort((a, b) =>
      (a[key] - b[key]) * dir ||
      (b.playerCount - a.playerCount) ||
      a.title.localeCompare(b.title, "ja") ||
      (a.difficulty - b.difficulty),
    );
    return {
      items: pool.slice(0, limit).map((item) => ({
        officialId: item.officialId,
        title: item.title,
        difficulty: item.difficulty,
        diffShort: item.diffShort,
        constant: item.constant,
        level: item.level,
        playerCount: item.playerCount,
        rate: item[key],
        sssRate: item.sssRate,
        ssspRate: item.ssspRate,
        ajRate: item.ajRate,
      })),
      total: pool.length,
      medianRate,
      diffCounts,
      updatedAt: dataset.updatedAt,
      updatedDate: formatDate(dataset.updatedAt || fetchedAt),
    };
  }

  // 给 /谱面分析 用：查单张谱面的日服鸟率 / 鸟+率 / AJ率，以及它在同定数、同等级中的排名（由高到低）
  function lookupChart(officialSongId, levelIndex, { title } = {}) {
    if (!dataset) return null;
    const diff = Number(levelIndex);
    if (!(diff >= 0 && diff <= 4)) return null;
    let entry = byOfficial.get(Number(officialSongId) + ":" + diff) || null;
    if (!entry && title) {
      const candidates = byTitle.get(normalizeTitle(title) + ":" + diff) || [];
      if (candidates.length === 1) entry = candidates[0];
    }
    if (!entry) return null;

    const sameConst = byConst10.get(entry.const10) || [entry];
    const sameLevel = byLevel.get(entry.level) || [entry];
    const pack = (metricKey) => {
      const inConst = rankInGroup(sameConst, metricKey, entry[metricKey]);
      const inLevel = rankInGroup(sameLevel, metricKey, entry[metricKey]);
      return {
        rate: entry[metricKey],
        constRank: inConst.rank,
        constTotal: inConst.total,
        levelRank: inLevel.rank,
        levelTotal: inLevel.total,
      };
    };

    return {
      constant: entry.constant,
      level: entry.level,
      playerCount: entry.playerCount,
      updatedAt: dataset.updatedAt,
      updatedDate: formatDate(dataset.updatedAt || fetchedAt),
      sss: pack("sssRate"),
      sssp: pack("ssspRate"),
      aj: pack("ajRate"),
    };
  }

  return {
    ready: ensureReady,
    ensureReady,
    refresh,
    start,
    stop,
    ranking,
    lookupChart,
    get size() { return dataset?.charts.length || 0; },
    get updatedAt() { return dataset?.updatedAt || ""; },
  };
}

module.exports = {
  createChartStats,
  normalizeDataset,
  levelOfConstant,
  levelRangeText,
  formatDate,
  DIFFICULTIES,
  METRICS,
  DEFAULT_BASE_URL,
  DEFAULT_REFRESH_MS,
};
