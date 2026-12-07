"use strict";
// 舞萌 DX P50（白金分 Top 50）核心算法与数据组装。
//
// 计算规则（严格沿用舞萌原生 DX 星级 + 音击 Re:Fresh P-Rating 算法）：
//   1. DX 理论满分与星级阈值：
//      - maxDxScore = totalNotes * 3
//      - dxRatio = dxScore / maxDxScore
//      - 5★ >= 97%，4★ >= 95%，3★ >= 93%，2★ >= 90%，1★ >= 85%，0★ < 85%
//      - 边界比较采用整数乘法 dxScore * 100 >= maxDxScore * threshold，避免 IEEE 754 浮点误差
//   2. 单曲 P-Rating（千分整数单位）：
//      - tenths = Math.round(ds * 10)
//      - pRatingMilli = star > 0 ? Math.floor(star * tenths * tenths / 100) : 0
//      - 例：14.9 定数 5★ → Math.floor(5 * 149 * 149 / 100) = 1110 → 展示为 1.110
//      - 例：15.0 定数 5★ → Math.floor(5 * 150 * 150 / 100) = 1125 → 展示为 1.125
//   3. 排序与汇总（全曲池统一排序，不拆 B35/B15，直接取前 50）：
//      - 排序键：pRatingMilli 降序 → star 降序 → dxRatio 降序 → dxScore 降序 → ds 降序 → achievements 降序
//      - 总 P50 Rating：p50Milli = Math.floor(sum(top50.pRatingMilli) / 50)，展示为三位小数

const MAX_CARDS = 50;

const RATE_THRESHOLDS = [
  [100.5, "sssp"],
  [100.0, "sss"],
  [99.5, "ssp"],
  [99.0, "ss"],
  [98.0, "sp"],
  [97.0, "s"],
  [94.0, "aaa"],
  [90.0, "aa"],
  [80.0, "a"],
  [75.0, "bbb"],
  [70.0, "bb"],
  [60.0, "b"],
  [50.0, "c"],
];

function rateFromAchievements(achievements) {
  const val = Number(achievements) || 0;
  for (const [min, rate] of RATE_THRESHOLDS) {
    if (val >= min) return rate;
  }
  return "d";
}

function normalizeRate(rate, achievements) {
  const raw = String(rate || "").trim().toLowerCase().replace("+", "p");
  const valid = new Set(["d", "c", "b", "bb", "bbb", "a", "aa", "aaa", "s", "sp", "ss", "ssp", "sss", "sssp"]);
  return valid.has(raw) ? raw : rateFromAchievements(achievements);
}

function normalizeFc(fc) {
  const raw = String(fc || "").trim().toLowerCase().replace("+", "p");
  const valid = new Set(["fc", "fcp", "ap", "app"]);
  return valid.has(raw) ? raw : null;
}

function normalizeFs(fs) {
  const raw = String(fs || "").trim().toLowerCase().replace("+", "p");
  if (raw === "fdx") return "fsd";
  if (raw === "fdxp") return "fsdp";
  const valid = new Set(["sync", "fs", "fsp", "fsd", "fsdp"]);
  return valid.has(raw) ? raw : null;
}

function normalizeChartType(type) {
  const raw = String(type || "").trim().toLowerCase();
  if (raw === "dx") return "dx";
  if (raw === "sd" || raw === "standard") return "standard";
  if (raw === "utage") return "utage";
  return "";
}

// 舞萌原生 DX 星级（0~5）：用整数乘法做精确阈值判定。
function calcDxStar(dxScore, maxDxScore) {
  const score = Math.floor(Number(dxScore) || 0);
  const max = Math.floor(Number(maxDxScore) || 0);
  if (score <= 0 || max <= 0) return 0;
  const lhs = score * 100;
  if (lhs >= max * 97) return 5;
  if (lhs >= max * 95) return 4;
  if (lhs >= max * 93) return 3;
  if (lhs >= max * 90) return 2;
  if (lhs >= max * 85) return 1;
  return 0;
}

// 音击 Re:Fresh 单曲 P-Rating（千分整数单位）
function calcPRatingMilli(ds, star) {
  const s = Math.floor(Number(star) || 0);
  const constant = Number(ds);
  if (s <= 0 || !Number.isFinite(constant) || constant <= 0) return 0;
  const tenths = Math.round(constant * 10);
  return Math.floor((s * tenths * tenths) / 100);
}

function formatMilli(milli) {
  const value = Math.max(0, Math.floor(Number(milli) || 0));
  return (value / 1000).toFixed(3);
}

// 排序键：pRatingMilli 降序 → star 降序 → dxRatio 降序 → dxScore 降序 → ds 降序 → achievements 降序
function compareP50Items(a, b) {
  if (b.pRatingMilli !== a.pRatingMilli) return b.pRatingMilli - a.pRatingMilli;
  if (b.star !== a.star) return b.star - a.star;
  // 精确分数比较 b.dxScore / b.maxDxScore vs a.dxScore / a.maxDxScore
  const ratioDiff = b.dxScore * a.maxDxScore - a.dxScore * b.maxDxScore;
  if (ratioDiff !== 0) return ratioDiff;
  if (b.dxScore !== a.dxScore) return b.dxScore - a.dxScore;
  if (b.ds !== a.ds) return b.ds - a.ds;
  if (b.achievements !== a.achievements) return b.achievements - a.achievements;
  if (a.songId !== b.songId) return a.songId - b.songId;
  return b.levelIndex - a.levelIndex;
}

function computeP50(entries, { includeZeroStar = false, limit = MAX_CARDS } = {}) {
  const byChart = new Map();
  let totalValidCharts = 0;
  let starChartCount = 0;
  const starCounts = [0, 0, 0, 0, 0, 0]; // index 0..5

  for (const raw of entries || []) {
    const type = normalizeChartType(raw.type);
    if (type !== "standard" && type !== "dx") continue;
    const levelIndex = Number(raw.levelIndex);
    if (!Number.isInteger(levelIndex) || levelIndex < 0 || levelIndex > 4) continue;
    const ds = Number(raw.ds);
    const maxDxScore = Math.floor(Number(raw.maxDxScore) || 0);
    if (!Number.isFinite(ds) || ds <= 0 || maxDxScore <= 0) continue;

    const dxScore = Math.max(0, Math.floor(Number(raw.dxScore) || 0));
    const dxRatio = dxScore / maxDxScore;
    const star = calcDxStar(dxScore, maxDxScore);
    const pRatingMilli = calcPRatingMilli(ds, star);
    const achievements = Number(raw.achievements) || 0;

    const item = {
      songId: Number(raw.songId),
      coverId: Number(raw.coverId ?? (Number(raw.songId) % 10000)),
      songName: String(raw.songName || ""),
      type,
      typeLabel: type === "dx" ? "DX" : "SD",
      levelIndex,
      level: String(raw.level || ""),
      ds,
      dsText: ds.toFixed(1),
      achievements,
      achievementsText: achievements.toFixed(4) + "%",
      rate: normalizeRate(raw.rate, achievements),
      fc: normalizeFc(raw.fc),
      fs: normalizeFs(raw.fs),
      dxScore,
      maxDxScore,
      dxRatio,
      dxPercent: dxRatio * 100,
      star,
      pRatingMilli,
      pRatingText: formatMilli(pRatingMilli),
    };

    const key = `${item.songId}:${item.type}:${item.levelIndex}`;
    const prev = byChart.get(key);
    if (!prev || compareP50Items(item, prev) < 0) byChart.set(key, item);
  }

  const deduped = [];
  for (const item of byChart.values()) {
    totalValidCharts++;
    starCounts[item.star]++;
    if (item.star > 0) starChartCount++;
    if (includeZeroStar || item.star > 0) deduped.push(item);
  }

  deduped.sort(compareP50Items);
  const top = deduped.slice(0, limit).map((item, idx) => ({ ...item, rank: idx + 1 }));
  const sumMilli = top.reduce((acc, item) => acc + item.pRatingMilli, 0);
  const p50Milli = Math.floor(sumMilli / MAX_CARDS);

  return {
    items: top,
    sumMilli,
    sumText: formatMilli(sumMilli),
    p50Milli,
    p50Text: formatMilli(p50Milli),
    starChartCount,
    totalValidCharts,
    starCounts,
  };
}

// 从落雪全曲成绩 + 落雪舞萌曲库构建 P50 数据
function buildLxnsP50Data({ player, scores, maimaiCatalog, generatedAt = new Date() }) {
  const entries = [];
  for (const score of scores || []) {
    const type = normalizeChartType(score.type);
    if (type !== "standard" && type !== "dx") continue;
    const chartInfo = maimaiCatalog.getChart(score.id, type, score.level_index);
    if (!chartInfo || chartInfo.ds <= 0 || chartInfo.maxDxScore <= 0) continue;
    entries.push({
      songId: Number(score.id),
      coverId: Number(score.id) % 10000,
      songName: score.song_name || chartInfo.song.title || "",
      type,
      levelIndex: Number(score.level_index),
      level: score.level || chartInfo.level,
      ds: chartInfo.ds,
      achievements: Number(score.achievements) || 0,
      rate: score.rate,
      fc: score.fc,
      fs: score.fs,
      dxScore: Number(score.dx_score) || 0,
      maxDxScore: chartInfo.maxDxScore,
    });
  }

  const result = computeP50(entries);
  return {
    source: "LXNS",
    sourceLabel: "LXNS",
    b50OnlyFallback: false,
    fallbackNotice: "",
    generatedAt: generatedAt instanceof Date ? generatedAt.toISOString() : String(generatedAt),
    player: {
      name: String(player?.name || ""),
      rating: Math.max(0, Math.floor(Number(player?.rating) || 0)),
      courseRank: Math.max(0, Math.floor(Number(player?.course_rank) || 0)),
      classRank: Math.max(0, Math.floor(Number(player?.class_rank) || 0)),
      star: Math.max(0, Math.floor(Number(player?.star) || 0)),
      icon: player?.icon || null,
      namePlate: player?.name_plate || null,
      trophy: player?.trophy || null,
    },
    summary: {
      p50Milli: result.p50Milli,
      p50Text: result.p50Text,
      sumMilli: result.sumMilli,
      sumText: result.sumText,
      count: result.items.length,
      starChartCount: result.starChartCount,
      totalValidCharts: result.totalValidCharts,
      starCounts: result.starCounts,
    },
    cards: result.items,
  };
}

// 从水鱼公开 /query/player (b50=true) + 水鱼 music_data 构建 P50 数据（免绑定兜底）
function buildDivingFishP50Data({ player, divingFish, generatedAt = new Date() }) {
  const rawCharts = [
    ...(Array.isArray(player?.charts?.sd) ? player.charts.sd : []),
    ...(Array.isArray(player?.charts?.dx) ? player.charts.dx : []),
  ];
  const entries = [];
  for (const item of rawCharts) {
    const chartInfo = divingFish.getChart(item.song_id, item.level_index);
    if (!chartInfo || chartInfo.maxDxScore <= 0) continue;
    const ds = Number(item.ds) || chartInfo.ds;
    if (!Number.isFinite(ds) || ds <= 0) continue;
    entries.push({
      songId: Number(item.song_id),
      coverId: Number(item.song_id) % 10000,
      songName: item.title || chartInfo.song?.title || "",
      type: normalizeChartType(item.type) || chartInfo.type,
      levelIndex: Number(item.level_index),
      level: item.level || chartInfo.level,
      ds,
      achievements: Number(item.achievements) || 0,
      rate: item.rate,
      fc: item.fc,
      fs: item.fs,
      dxScore: Number(item.dxScore) || 0,
      maxDxScore: chartInfo.maxDxScore,
    });
  }

  const result = computeP50(entries);
  return {
    source: "Diving-Fish",
    sourceLabel: "Diving-Fish",
    b50OnlyFallback: true,
    fallbackNotice: "仅基于 B50 曲池",
    generatedAt: generatedAt instanceof Date ? generatedAt.toISOString() : String(generatedAt),
    player: {
      name: String(player?.nickname || player?.username || ""),
      rating: Math.max(0, Math.floor(Number(player?.rating) || 0)),
      // 水鱼 additional_rating 跳过了 11（普通皆传）：11=真初段…19=真九段…22=里皆传；
      // 落雪 course_rank 和游戏原生素材 UI_DNM_DaniPlate_00..23 一致（12=真初段…20=真九段…23=里皆传），
      // 这里统一归一化到原生 0..23。
      courseRank: (() => {
        const raw = Math.max(0, Math.floor(Number(player?.additional_rating) || 0));
        return raw <= 10 ? raw : raw + 1;
      })(),
      classRank: 0,
      star: 0,
      icon: null,
      namePlate: player?.plate ? String(player.plate) : null,
      trophy: null,
    },
    summary: {
      p50Milli: result.p50Milli,
      p50Text: result.p50Text,
      sumMilli: result.sumMilli,
      sumText: result.sumText,
      count: result.items.length,
      starChartCount: result.starChartCount,
      totalValidCharts: result.totalValidCharts,
      starCounts: result.starCounts,
    },
    cards: result.items,
  };
}

module.exports = {
  MAX_CARDS,
  calcDxStar,
  calcPRatingMilli,
  formatMilli,
  compareP50Items,
  computeP50,
  buildLxnsP50Data,
  buildDivingFishP50Data,
  normalizeRate,
  normalizeFc,
  normalizeFs,
  normalizeChartType,
};
