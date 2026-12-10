"use strict";
// /达成率（别名 /鸟率、/鸟加率、/aj率）：查日服某定数或等级的鸟率（≥SSS）、鸟+率（≥SSS+）、AJ率（≥AJ）排行榜。
// 主题是 themes/rates/（水之精灵，艾瓦佐夫斯基《黑海》+ 大都会 1975.1.2297 蓝玻璃水波纹箱式框）。
//
//   /鸟率 14.1 正序          定数 14.1 鸟率最高 TOP 20（正序/顺序：从高到低）
//   /鸟率 14.1 逆序          定数 14.1 鸟率最低 TOP 20（逆序/倒序：从低到高，倒数 20）
//   /鸟率 14 逆序            Lv.14（14.0~14.4）鸟率最低 TOP 20
//   /鸟加率 14.5 正序        定数 14.5 鸟+率最高 TOP 20（也认 /鸟+率）
//   /aj率 14+ 正序           Lv.14+ AJ率最高 TOP 20
//   /达成率 15.1 SSS+ 逆序   统一入口可在参数里写 sss/SSS/鸟、sss+/SSS+/鸟+、aj/AJ，词序随意；必须写明正序或逆序
//
// 数据来自 ChuniSupport 静态缓存（src/chart-stats.cjs），纳入日服全曲、全难度（含红黄绿）、按日服定数归档。
// 不绑定落雪也能直接出图（binding: "none"），曲绘和曲师按 officialId 对齐落雪曲库。

const { METRICS, levelRangeText } = require("../chart-stats.cjs");

const LIMIT = 20;
const RENDER = { width: 2800, height: 1780, format: "jpeg", quality: 76, scale: 1.5, maxBytes: 5_000_000, fallbackQualities: [70, 64] };

const WORD_METRICS = new Map([
  ["达成率", "sss"], ["鳥率", "sss"], ["鸟率", "sss"], ["sss率", "sss"],
  ["鸟加率", "sssp"], ["鳥加率", "sssp"], ["鸟+率", "sssp"], ["鳥+率", "sssp"], ["sss+率", "sssp"], ["sssp率", "sssp"],
  ["aj率", "aj"],
]);

const METRIC_TOKENS = new Map([
  ...["鸟", "鳥", "鸟率", "鳥率", "sss", "sss率"].map((w) => [w, "sss"]),
  ...["鸟+", "鳥+", "鸟加", "鳥加", "鸟+率", "鳥+率", "鸟加率", "鳥加率", "sss+", "sssp", "sss+率", "sssp率"].map((w) => [w, "sssp"]),
  ...["aj", "aj率", "alljustice"].map((w) => [w, "aj"]),
]);

// 必须显式指明排序方向：「正序 / 顺序」按排行榜从高到低取前 20；「逆序 / 倒序」按从低到高取末端（倒数）20
const ORDER_TOKENS = new Map([
  ...["正序", "顺序", "順序", "降序", "高", "最高", "从高到低", "由高到低", "简单", "最简单", "水", "desc"].map((w) => [w, "desc"]),
  ...["逆序", "倒序", "倒数", "倒數", "末端", "升序", "低", "最低", "从低到高", "由低到高", "难", "最难", "asc"].map((w) => [w, "asc"]),
]);

const DIFF_LABELS = [
  [3, "紫"], [2, "红"], [4, "黑"], [1, "黄"], [0, "绿"],
];

function parseQuery(word, args) {
  const wordKey = String(word || "").normalize("NFKC").trim().toLowerCase();
  let metric = WORD_METRICS.get(wordKey) || "sss";
  let order = null;
  let filter = null;
  const unknown = [];

  let text = String(args || "").normalize("NFKC").trim().toLowerCase();
  text = text.replace(/(定数|正序|顺序|順序|逆序|倒序|倒数|倒數|末端|升序|降序|从高到低|由高到低|从低到高|由低到高|最简单|最高|最低|最难)/g, " $1 ");
  const rawTokens = text.split(/\s+/).filter(Boolean);
  const tokens = [];
  for (const tok of rawTokens) {
    const glued = tok.match(/^(\d{1,2}\.\d|\d{1,2}\+?)(sss\+率?|sssp率?|sss率?|aj率?|alljustice|鸟\+率?|鳥\+率?|鸟加率?|鳥加率?|鸟率?|鳥率?)$/);
    if (glued) tokens.push(glued[1], glued[2]);
    else tokens.push(tok);
  }

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === "lv" || token === "lv.") continue;
    if (token === "定数") {
      const next = tokens[i + 1];
      if (next && /^\d{1,2}(?:\.\d)?$/.test(next)) {
        const value = Number(next);
        const const10 = Math.round(value * 10);
        if (!filter) filter = { kind: "constant", value: const10 / 10, const10 };
        else unknown.push(token + next);
        i++;
      } else {
        unknown.push(token);
      }
      continue;
    }
    if (METRIC_TOKENS.has(token)) {
      metric = METRIC_TOKENS.get(token);
      continue;
    }
    if (ORDER_TOKENS.has(token)) {
      order = ORDER_TOKENS.get(token);
      continue;
    }
    const dec = token.match(/^(\d{1,2}\.\d)$/);
    if (dec) {
      const const10 = Math.round(Number(dec[1]) * 10);
      if (!filter) filter = { kind: "constant", value: const10 / 10, const10 };
      else unknown.push(token);
      continue;
    }
    const lvl = token.match(/^(?:lv\.?)?(\d{1,2})(\+?)$/);
    if (lvl) {
      const value = String(Number(lvl[1])) + lvl[2];
      if (!filter) filter = { kind: "level", value };
      else unknown.push(token);
      continue;
    }
    unknown.push(token);
  }

  return { filter, metric, order, unknown };
}

function targetLabel(filter) {
  if (filter.kind === "constant") return "定数" + filter.value.toFixed(1);
  const range = levelRangeText(filter.value);
  return "Lv." + filter.value + (range ? "（" + range + "）" : "");
}

function pctText(rate, digits = 2) {
  return (Number(rate || 0) * 100).toFixed(digits) + "%";
}

function formatRanking({ filter, metric, order, result }) {
  const metricLabel = (METRICS[metric] || METRICS.sss).label;
  const orderLabel = order === "desc" ? "最高" : "最低";
  const countNote = result.total > result.items.length
    ? "（TOP " + result.items.length + "，共 " + result.total + " 谱）"
    : "（共 " + result.total + " 谱）";
  const header = targetLabel(filter) + " " + metricLabel + "达成率" + orderLabel + "排行榜" + countNote + "：";

  const showConst = filter.kind === "level";
  const rows = result.items.map((item, i) => {
    const tag = showConst ? item.diffShort + " " + item.constant.toFixed(1) : item.diffShort;
    return (i + 1) + ". " + item.title + " [" + tag + "] - " + (item.rate * 100).toFixed(3) + "%";
  });

  const footer = [
    "数据来源：ChuniSupport" + (result.updatedDate ? "，数据更新时间：" + result.updatedDate : ""),
    "不代表全体玩家数据，日服数据仅供参考",
  ];

  return [header, "", ...rows, "", ...footer].join("\n");
}

function buildData({ filter, metric, order, result, catalog }) {
  const meta = METRICS[metric] || METRICS.sss;
  const shortLabel = meta.shortLabel;
  const orderLabel = order === "desc" ? "最高" : "最低";
  const scopeTitle = filter.kind === "constant" ? "定数 " + filter.value.toFixed(1) : "Lv." + filter.value;
  const heading = scopeTitle + " " + shortLabel + orderLabel + "排行";

  const subParts = [];
  if (filter.kind === "level") {
    const range = levelRangeText(filter.value);
    if (range) subParts.push("定数 " + range.replace("~", " ～ "));
  }
  subParts.push("全难度共 " + result.total + " 张谱面");
  if (result.updatedDate) subParts.push("ChuniSupport " + result.updatedDate + " 更新");
  else subParts.push("ChuniSupport 日服统计");

  const medianRate = Number.isFinite(result.medianRate)
    ? result.medianRate
    : (result.items.length ? result.items[Math.floor(result.items.length / 2)].rate : 0);

  const counts = result.diffCounts || {};
  const diffSummary = DIFF_LABELS
    .filter(([idx]) => Number(counts[idx]) > 0)
    .map(([idx, name]) => name + " " + counts[idx])
    .join(" · ");

  const rows = result.items.map((item, idx) => {
    const song = catalog && item.officialId ? catalog.getSong(item.officialId) : null;
    const jacketId = song ? catalog.jacketId(song) : (item.officialId ? Number(item.officialId) : null);
    return {
      rank: idx + 1,
      officialId: item.officialId ?? null,
      jacketId,
      jacket: null,
      title: item.title,
      artist: song?.artist || "",
      levelIndex: Number(item.difficulty),
      diffShort: item.diffShort,
      constant: Number(item.constant),
      playerCount: Number(item.playerCount) || 0,
      rate: Number(item.rate) || 0,
      sssRate: Number(item.sssRate) || 0,
      ssspRate: Number(item.ssspRate) || 0,
      ajRate: Number(item.ajRate) || 0,
    };
  });

  const makeColumn = (slice, startRank) => {
    if (!slice.length) return null;
    const endRank = startRank + slice.length - 1;
    const label = startRank === endRank ? "第 " + startRank + " 名" : "第 " + startRank + " – " + endRank + " 名";
    const spanText = slice.length > 1
      ? pctText(slice[0].rate) + " – " + pctText(slice[slice.length - 1].rate)
      : pctText(slice[0].rate);
    return { label, spanText, rows: slice };
  };

  const columns = rows.length <= 10
    ? [makeColumn(rows, 1)].filter(Boolean)
    : [makeColumn(rows.slice(0, 10), 1), makeColumn(rows.slice(10, 20), 11)].filter(Boolean);

  return {
    metric,
    order,
    heading,
    subtitle: subParts.join(" · "),
    medianRate,
    stats: [
      {
        label: scopeTitle + " 中位" + shortLabel,
        value: pctText(medianRate),
        sub: diffSummary || ("共 " + result.total + " 谱"),
      },
    ],
    columns,
    footer: "Generated by Anna Bot · 数据来源：ChuniSupport（进度条竖线为同档中位" + shortLabel + " " + pctText(medianRate) + "；日服统计仅供参考，不代表全体玩家）",
  };
}

async function attachAssets(data, assets) {
  if (!assets) return data;
  const rows = (data.columns || []).flatMap((col) => col.rows || []);
  const targets = rows.filter((row) => Number(row.jacketId) > 0);
  if (!targets.length) return data;
  const urls = await assets.fileUrls(targets.map((row) => ["jacket", row.jacketId]));
  targets.forEach((row, i) => {
    row.jacket = urls[i] || null;
  });
  return data;
}

module.exports = Object.assign({
  name: "rates",
  words: ["达成率", "鸟率", "鳥率", "鸟加率", "鳥加率", "鸟+率", "鳥+率", "sss率", "sss+率", "sssp率", "aj率"],
  usage: "/达成率 14.1 正序/逆序（另有 /鸟率、/鸟+率、/aj率）",
  summary: "查某定数或等级的日服鸟率、鸟+率、AJ率排行（须写明正序或逆序，各取 20 首）。",
  panel: "查定数或等级的鸟率/AJ率排行",
  group: "查询",
  binding: "none",
  allowOthers: false,
  async run(ctx) {
    const { filter, metric, order, unknown } = parseQuery(ctx.word, ctx.args);
    if (unknown.length) return ctx.reply(ctx.voice.ratesUnknown(unknown));
    if (!filter) return ctx.reply(ctx.voice.ratesUsage);
    if (!order) return ctx.reply(ctx.voice.ratesNeedOrder);

    const chartStats = ctx.services.chartStats;
    if (!chartStats) return ctx.reply(ctx.voice.ratesUnavailable);
    try {
      await chartStats.ensureReady();
    } catch (error) {
      ctx.log("⚠ ChuniSupport 统计拉取失败：" + error.message);
      return ctx.reply(ctx.voice.ratesUnavailable);
    }

    const result = chartStats.ranking({ filter, metric, order, limit: LIMIT });
    if (!result || !result.total) return ctx.reply(ctx.voice.ratesEmpty(targetLabel(filter)));

    await ctx.image({
      kind: "rates",
      label: targetLabel(filter) + "达成率排行",
      render: async () => {
        const catalog = ctx.services.catalog;
        if (catalog) {
          try { await catalog.ready(); } catch (error) { ctx.log("⚠ 曲库加载失败（继续出达成率图）：" + error.message); }
        }
        const data = buildData({ filter, metric, order, result, catalog });
        await attachAssets(data, ctx.services.assets);
        const out = await ctx.services.renderer.render("rates", data, RENDER);
        return out.buffer;
      },
    });
  },
}, { parseQuery, targetLabel, formatRanking, buildData, attachAssets, LIMIT, RENDER });
