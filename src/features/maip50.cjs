"use strict";
// /maip50：舞萌 DX 白金分（P50）分表，借用音击 Re:Fresh 的 P-Rating 规则按 DX 星级 + 定数全曲统一排前 50。
//
// 查分策略：
//   - 无参数「/maip50」：复用 AnnaBot 现有的落雪 OAuth 授权，直接调 /user/maimai/player 与 /user/maimai/player/scores
//     拉全曲成绩（带 dx_score），配合 /maimai/song/list?notes=true 曲库缓存算全曲池完整 P50。
//     不走开发者 API /maimai/player/{friend_code}/scores（该接口返回 SimpleScore，不含 dx_score）。
//   - 带水鱼用户名「/maip50 <用户名>」：免绑定兜底，调用水鱼公开 POST /query/player（b50: true）与 /music_data；
//     因水鱼公开接口只返回对方 B50（50 首），图片与图注均会明确标注「仅基于 B50 曲池」。

const { buildLxnsP50Data, buildDivingFishP50Data } = require("../maimai-p50.cjs");
const { DivingFishError } = require("../diving-fish.cjs");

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
  usage: "/maip50 [水鱼用户名]",
  summary: "舞萌 DX 白金分 P50 分表（按 DX 星级与定数全曲排前 50，需落雪授权；也可带水鱼用户名免绑定查 B50 曲池）。",
  panel: "舞萌DX白金分P50成绩图",
  group: "查询",
  binding: "none",
  async run(ctx) {
    const targetUsername = String(ctx.args || "").trim();
    const { maimaiCatalog, maimaiAssets, divingFish, renderer, bindings } = ctx.services;

    let data;
    if (targetUsername) {
      if (!divingFish) return ctx.reply(ctx.voice.internalError);
      let dfPlayer;
      try {
        [dfPlayer] = await Promise.all([
          divingFish.queryPlayer(targetUsername),
          divingFish.ensureMusicData(),
        ]);
      } catch (error) {
        if (error instanceof DivingFishError && error.code === "player_not_found") {
          return ctx.reply(ctx.voice.maip50DfNotFound(targetUsername));
        }
        if (error instanceof DivingFishError && error.code === "privacy_scores") {
          return ctx.reply(ctx.voice.maip50DfPrivate(targetUsername));
        }
        throw error;
      }
      data = buildDivingFishP50Data({ player: dfPlayer, divingFish, generatedAt: ctx.now() });
      if (!data.summary.totalValidCharts) return ctx.reply(ctx.voice.maip50Empty);
      if (!data.cards.length) return ctx.reply(ctx.voice.maip50NoStars);
    } else {
      const api = bindings?.player?.(ctx.userId);
      if (!api) return ctx.reply(ctx.voice.needBinding);
      if (!api.hasFullScores) {
        return ctx.reply(api.oauthExpired ? ctx.voice.oauthExpired : ctx.voice.needOAuth("maip50"));
      }
      const [player, scores] = await Promise.all([
        api.maimaiPlayer(),
        api.maimaiScores(),
        maimaiCatalog.ensureReady(),
      ]);
      if (!Array.isArray(scores) || !scores.length) return ctx.reply(ctx.voice.maip50Empty);
      data = buildLxnsP50Data({ player, scores, maimaiCatalog, generatedAt: ctx.now() });
      if (!data.cards.length) return ctx.reply(ctx.voice.maip50NoStars);
    }

    const caption = ctx.voice.maip50Few(data.cards.length, data.b50OnlyFallback);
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
