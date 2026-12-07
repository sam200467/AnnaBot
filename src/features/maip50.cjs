"use strict";
// /maip50：舞萌 DX 白金分（P50）分表，借用音击 Re:Fresh 的 P-Rating 规则按 DX 星级 + 定数全曲统一排前 50。
//
// 复用 AnnaBot 现有的落雪 OAuth 授权，直接调 /user/maimai/player 与 /user/maimai/player/scores
// 拉取全曲成绩（带 dx_score），配合 /maimai/song/list?notes=true 曲库缓存算全曲池完整 P50。
// 不走开发者 API /maimai/player/{friend_code}/scores（该接口返回 SimpleScore，不含 dx_score），
// 因此固定 binding: "oauth"、只看自己。

const { buildLxnsP50Data } = require("../maimai-p50.cjs");

const THEME = "maip50";
const RENDER_OPTIONS = {
  format: "jpeg",
  quality: 84,
  scale: 1.5,
  maxBytes: 4_800_000,
  fallbackQualities: [76, 68, 60],
};

async function renderMaiP50(renderer, data) {
  return renderer.render(THEME, data, RENDER_OPTIONS);
}

module.exports = {
  name: "maip50",
  words: ["maip50", "舞萌p50"],
  usage: "/maip50",
  summary: "舞萌 DX 白金分 P50 分表（按 DX 星级与定数全曲排前 50）。要授权。",
  panel: "舞萌DX白金分P50成绩图",
  group: "查询",
  binding: "oauth",
  async run(ctx) {
    if (String(ctx.args || "").trim()) return ctx.reply(ctx.voice.maip50Usage);
    const { maimaiCatalog, maimaiAssets, renderer } = ctx.services;

    const [player, scores] = await Promise.all([
      ctx.player.maimaiPlayer(),
      ctx.player.maimaiScores(),
      maimaiCatalog.ensureReady(),
    ]);
    if (!Array.isArray(scores) || !scores.length) return ctx.reply(ctx.voice.maip50Empty);

    const data = buildLxnsP50Data({ player, scores, maimaiCatalog, generatedAt: ctx.now() });
    if (!data.cards.length) return ctx.reply(ctx.voice.maip50NoStars);

    const caption = ctx.voice.maip50Few(data.cards.length);
    await ctx.image({
      kind: "maip50",
      label: "舞萌 DX P50 成绩图",
      render: async () => {
        if (maimaiAssets) await maimaiAssets.attachAssets(data);
        const image = await renderMaiP50(renderer, data);
        return { buffer: image.buffer, caption };
      },
    });
  },
  renderMaiP50,
  RENDER_OPTIONS,
};
