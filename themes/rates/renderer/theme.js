(function () {
  "use strict";
  const data = ThemeKit.data(), fmt = ThemeKit.format;
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  };

  const SIZE = {
    width: 2800,
    height: 1780,
    frame: 84,
    contentLeft: 128,
    contentWidth: 1684,
    art: [846, 1128],
    artGap: 18,
    artMargin: 54,
    artMaxScale: 1.32,
  };

  const DIFF = ["BAS", "ADV", "EXP", "MAS", "ULT", "WE"];
  const OTHER_METRICS = {
    sss: [{ key: "ssspRate", label: "鸟+" }, { key: "ajRate", label: "AJ" }],
    sssp: [{ key: "sssRate", label: "鸟" }, { key: "ajRate", label: "AJ" }],
    aj: [{ key: "sssRate", label: "鸟" }, { key: "ssspRate", label: "鸟+" }],
  };

  function pct(rate, digits = 2) {
    return (Number(rate || 0) * 100).toFixed(digits);
  }

  function layout() {
    const sibyl = $("sibyl");
    const left = SIZE.contentLeft + SIZE.contentWidth + SIZE.artGap;
    const colWidth = SIZE.width - SIZE.frame - 10 - left;
    const colHeight = SIZE.height - 2 * SIZE.frame - 2 * SIZE.artMargin;
    const scale = Math.min(colWidth / SIZE.art[0], colHeight / SIZE.art[1], SIZE.artMaxScale);
    const artW = Math.round(SIZE.art[0] * scale);
    const artH = Math.round(SIZE.art[1] * scale);
    Object.assign(sibyl.style, {
      width: artW + "px",
      height: artH + "px",
      left: Math.round(left + (colWidth - artW) / 2) + "px",
      top: Math.round((SIZE.height - artH) / 2) + "px",
    });
  }

  function renderHeader() {
    $("heading").textContent = data.heading || "日服达成率排行";
    $("subtitle").textContent = data.subtitle || "";
    const stats = $("stats");
    for (const s of data.stats || []) {
      const box = el("div", "stat");
      box.append(el("label", null, s.label), el("div", "val", s.value));
      if (s.sub) box.append(el("div", "sub", s.sub));
      stats.append(box);
    }
  }

  function rowOf(row) {
    const li = el("li", "row d" + row.levelIndex);

    const rank = el("div", "rank");
    rank.append(row.rank <= 3 ? el("span", "medal m" + row.rank, row.rank) : el("span", "no", row.rank));

    const jacket = el("figure", "jacket");
    const img = el("img");
    img.alt = "";
    if (row.jacket) img.src = row.jacket;
    else jacket.classList.add("missing");
    img.addEventListener("error", () => jacket.classList.add("missing"), { once: true });
    jacket.append(img);

    const main = el("div", "main");
    const title = el("div", "title-line", row.title);
    title.lang = /[぀-ヿ]/.test(row.title) ? "ja" : "zh-CN";
    if (/[Ͱ-Ͽἀ-῿]/.test(row.title)) title.classList.add("greek");

    const facts = el("div", "facts");
    facts.append(
      el("span", "diff", DIFF[row.levelIndex] || ""),
      el("span", "const", fmt.constant(row.constant)),
    );
    if (row.artist) {
      facts.append(el("span", "sep", "·"), el("span", "artist", row.artist));
    } else {
      facts.append(el("span", "sep", "·"), el("span", "artist", "日服先行曲目"));
    }

    const sub = el("div", "sub-rates");
    const others = OTHER_METRICS[data.metric] || OTHER_METRICS.sss;
    for (const m of others) {
      const span = el("span", null, m.label);
      span.append(el("b", null, pct(row[m.key], 1) + "%"));
      sub.append(span);
    }
    if (row.playerCount) {
      sub.append(el("span", "players", Number(row.playerCount).toLocaleString("en-US") + "人"));
    }

    main.append(title, facts, sub);

    const rateCol = el("div", "rate-col");
    const val = el("div", "rate-val", pct(row.rate, 2));
    val.append(el("span", "pct", "%"));
    const track = el("div", "bar-track");
    const fill = el("div", "bar-fill");
    fill.style.width = Math.max(2, Math.min(100, Number(row.rate || 0) * 100)).toFixed(1) + "%";
    track.append(fill);
    if (Number.isFinite(data.medianRate) && data.medianRate > 0) {
      const med = el("div", "bar-median");
      med.style.left = Math.min(99, data.medianRate * 100).toFixed(1) + "%";
      track.append(med);
    }
    rateCol.append(val, track);

    li.append(rank, jacket, main, rateCol);
    return li;
  }

  function renderBoards() {
    const root = $("boards");
    const columns = (data.columns || []).filter((c) => Array.isArray(c.rows) && c.rows.length > 0);
    if (columns.length <= 1) root.classList.add("single");
    for (const col of columns) {
      const board = el("section", "board");
      const h2 = el("h2", null, col.label);
      if (col.spanText) h2.append(el("span", "span-rate", col.spanText));
      const list = el("ol", "rows");
      for (const row of col.rows) list.append(rowOf(row));
      board.append(h2, list);
      root.append(board);
    }
  }

  function renderFooter() {
    $("credit").textContent = data.footer || "";
  }

  function fitText() {
    const fitsWidth = (node) => () => node.scrollWidth <= node.clientWidth + 1;
    for (const title of document.querySelectorAll(".title-line")) {
      const min = title.classList.contains("greek") ? 44 : 21;
      let size = parseFloat(getComputedStyle(title).fontSize);
      while (!fitsWidth(title)() && size > min) {
        size -= 0.5;
        title.style.fontSize = size + "px";
      }
    }
    const h1 = $("heading");
    const boxW = h1.parentElement.clientWidth;
    let hSize = parseFloat(getComputedStyle(h1).fontSize);
    while (h1.scrollWidth > boxW && hSize > 56) {
      hSize -= 1;
      h1.style.fontSize = hSize + "px";
    }
    const sub = $("subtitle");
    let sSize = parseFloat(getComputedStyle(sub).fontSize);
    while (sub.scrollWidth > boxW && sSize > 20) {
      sSize -= 0.5;
      sub.style.fontSize = sSize + "px";
    }
  }

  async function main() {
    layout();
    renderHeader();
    renderBoards();
    renderFooter();
    await document.fonts.ready;
    fitText();
    await ThemeKit.done({ element: $("page") });
  }
  main().catch(ThemeKit.fail);
})();
