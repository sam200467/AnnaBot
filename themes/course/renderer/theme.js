(function () {
  "use strict";
  const data = ThemeKit.data(), fmt = ThemeKit.format, MARKS = ThemeKit.MARKS;
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  };

  const WIDTH = 2840;
  const MIN_HEIGHT = 1520;
  const FOOTER_RESERVE = 132;
  const ART_RAW = [724, 1135];
  const CONTENT_RIGHT = 104 + 1940;

  // F3 画框（大都会 1975.1.2298，经 design/prepare-materials.py 对称裁去内外厚金阶后，框宽 64 CSS 像素）
  const FRAME = { band: 64, corner: 96, top: 177.5, side: 98.5 };

  const DIFF = ["BAS", "ADV", "EXP", "MAS", "ULT", "WE"];
  const RANK_TEXT = { sssp: "SSS+", sss: "SSS", ssp: "SS+", ss: "SS", sp: "S+", s: "S", aaa: "AAA", aa: "AA", a: "A", bbb: "BBB", bb: "BB", b: "B", c: "C", d: "D" };
  const SEALED = new Set(["sssp", "sss", "ssp", "ss", "sp", "s"]);

  const markOf = (value, extra) => {
    const item = value && MARKS[value];
    return item ? el("span", "mark" + (extra ? " " + extra : "") + " " + item.kind, item.text) : null;
  };

  function emblemImg(kind, id) {
    const img = el("img", kind);
    img.alt = "";
    img.src = "../../shared/icons/class_emblem/" + kind + "/" + id + ".webp";
    img.addEventListener("error", () => img.remove(), { once: true });
    return img;
  }

  // 判定扣血/回血标签：damage > 0 是扣血（显示 -N），damage < 0 是回血（显示 +N，如 Wall Panic!、DISTORTED JUSTICE）
  function buildRules(course, containerCls) {
    const wrap = el("div", containerCls || "rules");
    const life = el("span", "life-pill");
    life.append(el("i", "", "LIFE"), el("b", "", course.life));
    wrap.append(life);

    if (course.recover > 0) {
      const rec = el("span", "rec-pill");
      rec.append("每曲", el("b", "", "+" + course.recover));
      wrap.append(rec);
    }

    const dmgs = el("span", "dmg-group");
    const d = course.damage || {};
    const entries = [
      ["J.CRIT", Number(d.justiceCritical) || 0],
      ["JUSTICE", Number(d.justice) || 0],
      ["ATTACK", Number(d.attack) || 0],
      ["MISS", Number(d.miss) || 0],
    ];
    for (const [label, val] of entries) {
      let cls = "dmg zero";
      let text = "0";
      if (val < 0) {
        cls = "dmg heal";
        text = "+" + Math.abs(val);
      } else if (val > 0) {
        cls = val >= 10 || (course.life > 0 && val >= course.life) ? "dmg fatal" : "dmg hurt";
        text = "-" + val;
      }
      const pill = el("span", cls);
      pill.append(el("i", "", label), el("b", "", text));
      dmgs.append(pill);
    }
    wrap.append(dmgs);
    return wrap;
  }

  function renderHeader() {
    const meta = $("meta-bar");
    if (data.view === "detail") {
      const c = data.course;
      $("kicker").textContent = "CHUNITHM 段位课题详情 · " + c.category;
      const h1 = $("title");
      h1.textContent = c.name;
      h1.classList.add("detail-title");
      meta.append(buildRules(c, "detail-rules"));
      return;
    }

    $("kicker").textContent = "CHUNITHM 段位认定 · 共 " + data.courseCount + " 组课题";
    $("title").textContent = "段位表 · " + data.category;

    if (data.emblemId) {
      const mkReward = (withBase, label, cond) => {
        const card = el("div", "reward-card");
        const icon = el("div", "reward-icon" + (withBase ? " with-base" : ""));
        if (withBase) icon.append(emblemImg("base", data.emblemId));
        icon.append(emblemImg("medal", data.emblemId));
        const txt = el("div", "reward-text");
        txt.append(el("b", "", label), el("span", "", cond));
        card.append(icon, txt);
        return card;
      };
      meta.append(
        mkReward(false, "段位勋章", "通关任意 1 组"),
        mkReward(true, "段位缎带", "通关全部 " + data.courseCount + " 组")
      );
    } else {
      meta.append(el("div", "sp-note", "特殊课题段位 · 本档不设段位勋章与缎带"));
    }
  }

  function mineBox(score) {
    if (!score) return el("div", "mine none", "未游玩");
    const box = el("div", "mine");
    if (score.score !== null && score.score !== undefined) {
      box.append(el("div", "score", fmt.score(score.score)));
    } else {
      box.append(el("div", "score simple-only", "已通关"));
    }
    const badges = el("div", "badges");
    if (score.rank) {
      const seal = el("div", "seal " + (SEALED.has(score.rank) ? score.rank : "low"));
      seal.append(el("div", "wax"), el("span", null, RANK_TEXT[score.rank] || String(score.rank).toUpperCase()));
      badges.append(seal);
    }
    for (const mark of [markOf(score.fullCombo), markOf(score.clear, "tag"), markOf(score.fullChain)]) {
      if (mark) badges.append(mark);
    }
    box.append(badges);
    return box;
  }

  function songTrackCard(track, { showTag = true, showcase = false } = {}) {
    const card = el("div", "track d" + track.levelIndex);
    const jacket = el("figure", "jacket");
    const img = el("img");
    img.alt = "";
    if (track.jacket) img.src = track.jacket;
    else jacket.classList.add("missing");
    img.addEventListener("error", () => jacket.classList.add("missing"), { once: true });
    jacket.append(img);
    if (showTag) jacket.append(el("span", "track-badge", "T" + track.trackNo));

    const main = el("div", "track-main");
    const title = el("div", "title-line", track.title);
    title.lang = /[぀-ヿ]/.test(track.title) ? "ja" : "zh-CN";
    if (/[Ͱ-Ͽἀ-῿]/.test(track.title)) title.classList.add("greek");

    const facts = el("div", "facts");
    facts.append(el("span", "diff", DIFF[track.levelIndex] || ""));
    const constText = track.levelIndex === 5
      ? ((track.kanji || "") + (track.star ? " ★" + track.star : "")).trim()
      : track.constant ? fmt.constant(track.constant) : (track.level || "");
    const constant = el("span", "const", constText);
    facts.append(constant);
    if (track.score && track.score.rating !== null && track.score.rating !== undefined) {
      constant.append(el("i", null, "›"));
      facts.append(el("span", "rating", fmt.rating(track.score.rating)));
    }
    main.append(title, facts);

    const extraParts = [];
    if (track.artist) extraParts.push(track.artist);
    if (track.notesTotal) extraParts.push("物量 " + track.notesTotal);
    if (track.noteDesigner) extraParts.push("谱师 " + track.noteDesigner);
    if (extraParts.length) main.append(el("div", "sub-line", extraParts.join(" · ")));

    if (showcase) {
      const top = el("div", "top-part");
      top.append(jacket, main);
      card.append(top);
      if (data.scored) {
        const bot = el("div", "bottom-part");
        bot.append(mineBox(track.score));
        card.append(bot);
      }
      return card;
    }

    card.append(jacket, main);
    if (data.scored) card.append(mineBox(track.score));
    return card;
  }

  function rangeTrackCard(track) {
    const card = el("div", "track range-card");
    const emblem = el("div", "range-emblem");
    emblem.append(el("b", "", "T" + track.trackNo), el("span", "", "随机"));

    const main = el("div", "track-main");
    main.append(el("div", "range-title", "定数 " + track.label));
    const meta = el("div", "range-meta");
    meta.append(el("span", "", track.levelHint));
    if (track.stats && track.stats.total > 0) meta.append(el("span", "", "曲库 " + track.stats.total + " 张"));
    main.append(meta);

    if (track.stats && track.stats.played !== null) {
      const st = el("div", "range-stats");
      st.append(
        "已打 ", el("b", "", track.stats.played), "/" + track.stats.total,
        " · SSS ", el("b", "", track.stats.sss),
        " · AJ ", el("b", "", track.stats.aj)
      );
      main.append(st);
    }
    card.append(emblem, main);
    return card;
  }

  function poolTrackCard(track) {
    const card = el("div", "track pool-card d" + track.levelIndex);
    const stack = el("div", "pool-stack");
    for (const src of (track.sampleJackets || []).filter(Boolean)) {
      const img = el("img");
      img.alt = "";
      img.src = src;
      img.addEventListener("error", () => img.remove(), { once: true });
      stack.append(img);
    }
    stack.append(el("span", "track-badge", "T" + track.trackNo));

    const main = el("div", "track-main");
    main.append(el("div", "pool-head", "指定曲池 · " + track.count + " 首抽 1"));
    const cLine = el("div", "pool-const");
    cLine.append((DIFF[track.levelIndex] || "MAS") + " 定数 ", el("b", "", track.constantText || "—"));
    main.append(cLine);

    if (track.played !== null) {
      const st = el("div", "pool-stats");
      st.append(
        "已打 ", el("b", "", track.played), "/" + track.count,
        " · SSS ", el("b", "", track.sss),
        " · AJ ", el("b", "", track.aj)
      );
      main.append(st);
    } else if (track.sampleTitles?.length) {
      main.append(el("div", "sub-line", track.sampleTitles.join(" / ") + " 等"));
    }
    card.append(stack, main);
    return card;
  }

  function renderCategoryBody() {
    const root = $("body");
    (data.courses || []).forEach((course, index) => {
      const panel = el("section", "course-panel");
      const head = el("div", "course-head");
      head.append(el("span", "course-no", "#" + (index + 1)), el("span", "course-name", course.name));
      if (course.hintCommand) {
        head.append(el("span", "course-hint", "（发「" + course.hintCommand + "」展开全部 " + course.totalPoolSongs + " 首）"));
      }
      head.append(buildRules(course, "rules"));
      panel.append(head);

      const grid = el("div", "tracks");
      for (const track of course.tracks || []) {
        if (track.kind === "range") grid.append(rangeTrackCard(track));
        else if (track.kind === "pool") grid.append(poolTrackCard(track));
        else grid.append(songTrackCard(track, { showTag: true }));
      }
      panel.append(grid);
      root.append(panel);
    });
  }

  function renderDetailBody() {
    const root = $("body");
    for (const sec of data.sections || []) {
      const panel = el("section", "detail-section");
      const head = el("div", "section-head");
      head.append(el("h2", "", sec.title));
      if (sec.subtitle) head.append(el("span", "sec-sub", sec.subtitle));
      panel.append(head);

      const threeUp = sec.kind === "songs" || sec.kind === "ranges";
      const grid = el("div", "detail-grid" + (threeUp ? " three-up" : ""));
      for (const card of sec.cards || []) {
        if (card.kind === "range") grid.append(rangeTrackCard(card));
        else grid.append(songTrackCard(card, { showTag: sec.kind !== "pool", showcase: sec.kind === "songs" }));
      }
      panel.append(grid);
      root.append(panel);
    }
  }

  function renderIdentity() {
    const player = data.player || {};
    if (!player.name) { $("identity").remove(); return; }
    const plate = $("plate");
    if (player.plate) {
      const img = $("plate-img");
      img.src = player.plate;
      img.addEventListener("error", () => { img.remove(); plate.classList.add("empty"); }, { once: true });
    } else {
      plate.classList.add("empty");
    }
    const trophy = $("trophy");
    if (player.trophy && player.trophy.name) {
      trophy.classList.add(player.trophy.color || "normal");
      trophy.append(el("span", null, player.trophy.name));
    } else {
      trophy.remove();
    }
    const level = $("level");
    if (player.reborn) level.append(el("span", "star", "★" + player.reborn));
    if (player.level !== null && player.level !== undefined) level.append(el("span", "lv", "Lv."), el("span", null, player.level));
    $("name").textContent = player.name || "";
    const overall = $("rating");
    overall.textContent = fmt.rating(player.rating);
    overall.classList.add("tier-" + ThemeKit.ratingTier(player.rating));
    const medallion = document.querySelector(".medallion");
    if (player.character) {
      const chara = $("chara");
      chara.src = player.character;
      chara.addEventListener("error", () => { chara.remove(); medallion.classList.add("empty"); }, { once: true });
    } else {
      medallion.classList.add("empty");
    }
    const emblem = $("emblem");
    const { base = 0, medal = 0 } = player.classEmblem || {};
    if (base) emblem.append(emblemImg("base", base));
    if (medal) emblem.append(emblemImg("medal", medal));
    if (!base && !medal) emblem.remove();
  }

  // 动态高度拼接裁薄后的 64px F3 画框：上下、左右均按偶数段交替镜像衔接，赤黑斑漆接缝完全对称
  function buildFrame(width, height) {
    const root = $("frame");
    const { band, corner } = FRAME;
    const img = (name, style) => {
      const n = el("img");
      n.alt = "";
      n.src = "../assets/frame-" + name + ".jpg";
      Object.assign(n.style, style);
      return n;
    };
    const px = (v) => v + "px";
    const run = (horizontal, x, y, len, seg, name, flip) => {
      let n = Math.max(2, Math.ceil(len / seg - 1e-6));
      if (n % 2) n += 1;
      const box = el("div", "frame-run");
      Object.assign(box.style, {
        left: px(x), top: px(y),
        width: px(horizontal ? len : band),
        height: px(horizontal ? band : len),
      });
      for (let i = 0; i < n; i++) {
        const a = Math.round(i * len / n), b = Math.round((i + 1) * len / n);
        const size = b - a + (i < n - 1 ? 1 : 0);
        const offset = px(-(seg - (b - a)) / 2);
        const piece = el("div", "frame-run");
        Object.assign(piece.style, horizontal
          ? { left: px(a), top: 0, width: px(size), height: px(band) }
          : { left: 0, top: px(a), width: px(band), height: px(size) });
        const turn = i % 2 ? (horizontal ? "scaleX(-1)" : "scaleY(-1)") : "";
        piece.append(img(name, {
          ...(horizontal
            ? { left: offset, top: 0, width: px(seg), height: px(band) }
            : { left: 0, top: offset, width: px(band), height: px(seg) }),
          transform: [turn, flip].join(" ").trim(),
        }));
        box.append(piece);
      }
      root.append(box);
    };
    run(true, corner - 1, 0, width - 2 * corner + 2, FRAME.top, "top", "");
    run(true, corner - 1, height - band, width - 2 * corner + 2, FRAME.top, "top", "scaleY(-1)");
    run(false, 0, corner - 1, height - 2 * corner + 2, FRAME.side, "side", "");
    run(false, width - band, corner - 1, height - 2 * corner + 2, FRAME.side, "side", "scaleX(-1)");

    const shape = "polygon(0 0, 100% 0, 100% " + px(band) + ", " + px(band) + " " + px(band) + ", " + px(band) + " 100%, 0 100%)";
    for (const [right, bottom] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      root.append(img("corner", {
        left: px(right ? width - corner : 0),
        top: px(bottom ? height - corner : 0),
        width: px(corner),
        height: px(corner),
        clipPath: shape,
        transform: [right ? "scaleX(-1)" : "", bottom ? "scaleY(-1)" : ""].join(" ").trim(),
      }));
    }
  }

  function placeVesta(height) {
    const rightStart = CONTENT_RIGHT + 20;
    const rightWidth = WIDTH - FRAME.band - 16 - rightStart;
    const availHeight = height - 2 * FRAME.band - 80;
    const scale = Math.min(rightWidth / ART_RAW[0], availHeight / ART_RAW[1], 1.36);
    const w = Math.round(ART_RAW[0] * scale);
    const h = Math.round(ART_RAW[1] * scale);
    const art = $("vesta");
    Object.assign(art.style, {
      width: w + "px",
      height: h + "px",
      left: Math.round(rightStart + (rightWidth - w) / 2) + "px",
      top: Math.round((height - h) / 2) + "px",
    });
  }

  function shrinkToFit(node, { min, step = 0.5, fits }) {
    let size = parseFloat(getComputedStyle(node).fontSize);
    while (!fits() && size > min) {
      size -= step;
      node.style.fontSize = size + "px";
    }
  }

  function fitText() {
    const fitsWidth = (node) => () => node.scrollWidth <= node.clientWidth + 1;
    for (const title of document.querySelectorAll(".title-line")) {
      shrinkToFit(title, { min: title.classList.contains("greek") ? 42 : 21, fits: fitsWidth(title) });
    }
    for (const score of document.querySelectorAll(".mine .score:not(.simple-only)")) {
      shrinkToFit(score, { min: 27, fits: fitsWidth(score) });
    }
    for (const badges of document.querySelectorAll(".badges")) {
      const marks = [...badges.querySelectorAll(".mark")];
      for (let size = 17; !fitsWidth(badges)() && size > 14.5; size -= 0.5) {
        for (const mark of marks) mark.style.fontSize = size + "px";
      }
      while (!fitsWidth(badges)() && badges.querySelectorAll(".mark").length) badges.lastChild.remove();
    }
    const trophy = document.querySelector(".trophy span");
    if (trophy) {
      const ratio = (trophy.parentElement.clientWidth - 24) / trophy.scrollWidth;
      if (ratio < 1) trophy.style.transform = "scale(" + ratio.toFixed(3) + ")";
    }
    const who = document.querySelector(".plate-name .who");
    if (who) {
      const room = who.parentElement.clientWidth - 6;
      if (room > 0 && who.scrollWidth > room) {
        who.style.transform = "scale(" + Math.max(0.3, room / who.scrollWidth).toFixed(3) + ")";
      }
    }
  }

  async function main() {
    renderHeader();
    if (data.view === "detail") renderDetailBody();
    else renderCategoryBody();
    renderIdentity();
    $("credit").textContent = "Generated by Anna Bot · 数据来自落雪查分器（仅叠画单曲最佳成绩，非段位通关记录） · " +
      (data.example ? "示例数据" : data.time);

    await Promise.all([
      document.fonts.load('26px "Anna Hand"'),
      document.fonts.load('700 36px "Anna Script Heavy"'),
      document.fonts.load('700 26px "Anna Script"'),
    ]);
    await document.fonts.ready;
    fitText();

    const content = $("content");
    const rawHeight = Math.max(MIN_HEIGHT, content.offsetTop + content.offsetHeight + FOOTER_RESERVE);
    // 取 4 的整数倍：1.5 倍出图后也是偶数整像素，底边绝不露半像素暗线
    const height = Math.ceil(rawHeight / 4) * 4;
    const page = $("page");
    page.style.width = WIDTH + "px";
    page.style.height = height + "px";
    placeVesta(height);
    buildFrame(WIDTH, height);

    await ThemeKit.done({ element: page });
  }

  main().catch(ThemeKit.fail);
})();
