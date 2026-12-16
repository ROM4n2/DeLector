/* DeLector - Reader View, Token Inspector & Sticky Notes */
"use strict";

import { state, esc, jsAttr, normalizeCefrPct, notify } from "./core.js";
import { ShadowPlayer, playGermanAudio } from "./player.js";
import { Companion, getActiveView } from "./companion.js";
import {
  fetchArticle,
  lookupVocab, lookupGrammar,
  saveVocabCard, saveGrammarCard, fetchCardCounts, fetchVocabLedger,
  fetchArticleNotes, saveArticleNote, removeNote, fetchNoteAssist,
  saveSyntaxStats, fetchSyntaxStats
} from './rd-api.js';
import { vocabSaveOutcome, vocabSaveNotice } from './vocab-save.js';
import {
  articleStore,
  isRetryableError,
  RETRY_DELAYS_MS,
  RETRY_BUDGET_MS,
} from './article-store.js';
import {
  CEFR_LEVELS, safeCefr, safeTokens,
  renderMiniBar, renderFelderSpectrum, renderDetailedFelderGrid,
  renderClauseTreeNode, computeArticleSyntaxStats, renderRadarSvg
} from './rd-syntax.js';

export {
  renderMiniBar, renderFelderSpectrum, renderDetailedFelderGrid,
  renderClauseTreeNode, computeArticleSyntaxStats, renderRadarSvg
};

// ── XSS Sink-Side Defences ────────────────────────────────────────────────────
// crafted backup (/api/backup/restore 直灌 processed_json) 让 stats / tokens /
// clause_tree 可携带任意字符串；以下模板全部经 innerHTML 落 DOM。
// 数值位：模板期 Number() 收敛为 number literal（NaN 也安全——不会引号或尖括号），
// 比 jsAttr 更好：jsAttr 会把 number 变 string "5"，破坏 inspect() 里的 === 查找。
// CEFR 档位：白名单收敛（CSS class / 文本都由此拼出）。
// token_ids 数组：先收敛为纯数字 JSON（无双引号），再拼 onclick。
let currentArticleNotes = [];
let readerFontMode = localStorage.getItem("delector_font_mode") || "sans";
let readerFontSize =
  parseInt(localStorage.getItem("delector_font_size"), 10) || 18;

// ── Typography ───────────────────────────────────────────────────────────────
export function applyTypography() {
  const content = document.getElementById("reader-content");
  if (content) {
    if (readerFontMode === "serif") {
      content.classList.add("font-serif");
    } else {
      content.classList.remove("font-serif");
    }
    content.style.setProperty("--reader-fs", `${readerFontSize / 16}rem`);
  }

  const btnSans = document.getElementById("btn-font-sans");
  const btnSerif = document.getElementById("btn-font-serif");
  if (btnSans && btnSerif) {
    btnSans.classList.toggle("active", readerFontMode === "sans");
    btnSerif.classList.toggle("active", readerFontMode === "serif");
  }
}

export function setFontMode(mode) {
  readerFontMode = mode;
  localStorage.setItem("delector_font_mode", mode);
  applyTypography();
}

export function adjustFontSize(delta) {
  readerFontSize = Math.max(14, Math.min(24, readerFontSize + delta));
  localStorage.setItem("delector_font_size", readerFontSize);
  applyTypography();
}

// ── CEFR 词阶透视模式（ADR-0026 决策 2C） ────────────────────────────────────
// 三档：immersive（默认，基石词零铺色）/ exam（只留 B2·C1 考点）/ heatmap（全量色阶）。
// 模式只切换 `#reader-content` 上的 class，绝不重渲染正文 —— 阅读位置与已选词不丢。
export const CEFR_VISION_MODES = ["immersive", "exam", "heatmap"];
const CEFR_VISION_KEY = "delector_cefr_vision_mode";

const storedVisionMode = localStorage.getItem(CEFR_VISION_KEY);
let cefrVisionMode = CEFR_VISION_MODES.includes(storedVisionMode)
  ? storedVisionMode
  : "immersive";

export function setCefrVisionMode(mode) {
  if (!CEFR_VISION_MODES.includes(mode)) return cefrVisionMode;
  if (mode !== cefrVisionMode) {
    cefrVisionMode = mode;
    localStorage.setItem(CEFR_VISION_KEY, mode);
  }
  applyCefrVisionMode();
  return cefrVisionMode;
}

export function applyCefrVisionMode() {
  const content = document.getElementById("reader-content");
  if (content) {
    CEFR_VISION_MODES.forEach((mode) => {
      content.classList.toggle(`cefr-mode-${mode}`, mode === cefrVisionMode);
    });
  }

  document.querySelectorAll(".cefr-mode-pill .typo-btn").forEach((btn) => {
    const isActive = btn.dataset.cefrMode === cefrVisionMode;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-pressed", isActive ? "true" : "false");
  });
}

// ── CEFR Focus Mode ─────────────────────────────────────────────────────────
export function toggleCefrFocus(level) {
  if (state.currentFocusedLevel === level) {
    clearCefrFocus();
    return;
  }

  state.currentFocusedLevel = level;
  document.body.classList.add("focus-mode");

  document.querySelectorAll(".heatbar-seg").forEach((el) => {
    el.classList.toggle("focused", el.classList.contains(level));
  });

  document.querySelectorAll(".tok").forEach((el) => {
    const matches = el.classList.contains(level);
    el.classList.toggle("focus-active", matches);
  });
}

export function clearCefrFocus() {
  state.currentFocusedLevel = null;
  document.body.classList.remove("focus-mode");
  document
    .querySelectorAll(".heatbar-seg")
    .forEach((el) => el.classList.remove("focused"));
  document
    .querySelectorAll(".tok")
    .forEach((el) => el.classList.remove("focus-active"));
}

// ── Heatbars ─────────────────────────────────────────────────────────────────
export function renderReaderHeatbar(stats) {
  if (!stats || !stats.cefr_percentages) return;
  const p = normalizeCefrPct(stats.cefr_percentages);
  const counts = stats.cefr_counts || {};
  const segs = ["A1", "A2", "B1", "B2", "C1"]
    .map((lvl) => {
      if (!p[lvl] || p[lvl] <= 0) return "";
      const cnt = Number(counts[lvl]) || 0;
      return `<div class="heatbar-seg ${lvl}" style="width:${p[lvl]}%" onclick="toggleCefrFocus('${lvl}')" title="点击聚焦 ${lvl} 级别生词 (${cnt} 词)">${lvl} ${p[lvl]}%</div>`;
    })
    .join("");

  const heatEl = document.getElementById("reader-heatbar");
  if (heatEl) heatEl.innerHTML = segs;
  const timeEl = document.getElementById("heatbar-time");
  if (timeEl)
    timeEl.textContent = `预计精读 ${stats.est_reading_minutes || 1} 分钟 · 共 ${stats.word_count || 0} 词`;

  const rec = safeCefr(stats.recommended_level);
  const badge = document.getElementById("reader-meta-badge");
  if (badge) {
    badge.textContent = `词汇估级 ${rec}`;
    badge.hidden = false;
    badge.className = `mini-level-badge mini-level-${rec.startsWith("B2") ? "B2" : rec}`;
  }
}

// ── Articles ─────────────────────────────────────────────────────────────────
export async function deleteArticle(id, title) {
  const name = title || "该文章";
  if (!confirm(`确定要删除《${name}》及其所有阅读笔记吗？此操作无法撤销。`)) {
    return;
  }
  try {
    await articleStore.deleteArticle(id);
  } catch (err) {
    notify("删除文章失败: " + (err.message || err), { kind: 'error' });
  }
}

let _articleUnsub = null;

export function loadArticles() {
  if (!_articleUnsub) _articleUnsub = articleStore.subscribe(renderArticleState);
  renderArticleState(articleStore.getState());
  return articleStore.loadArticles();
}

// 用户可见的重试入口（预算耗尽 / 不可重试错误时出现）。
export function retryArticles() {
  renderArticleState(articleStore.getState());
  return articleStore.retryNow();
}

// 宿主就绪信号：只在「正在退避等待」时提前重试；已就绪/请求在途时返回 false，不产生多余请求。
export function retryArticlesIfWaiting() {
  return articleStore.retryIfWaiting();
}

// 状态痕迹：图标 + 文案 + 虚线形状，不依赖颜色（I1）。
// stale = 屏上是旧数据；retrying 时接力为「重试中」，error 时停在「未连接/同步失败」。
function renderArticleStatus(snapshot) {
  const retrying = !!snapshot.retrying;
  const failed = snapshot.status === "error";
  if (!retrying && !failed && snapshot.status !== "stale") return "";

  const icon = failed && !retrying ? "x" : "refresh-cw";
  const text = retrying
    ? "重试中…"
    : failed
      ? snapshot.retryable
        ? "未连接，显示本地快照"
        : "同步失败，显示本地快照"
      : "同步中";
  const retryBtn = failed
    ? `<button class="article-retry-btn" onclick="retryArticles()" aria-label="重新加载文章列表">
        <svg class="ui-ico" aria-hidden="true" focusable="false"><use href="#ui-ico-rotate-ccw"></use></svg>
        <span>重试</span>
      </button>`
    : "";

  return `<div class="article-sync-chip${failed ? " article-sync-chip--offline" : ""}" role="status">
    <svg class="ui-ico" aria-hidden="true" focusable="false"><use href="#ui-ico-${icon}"></use></svg>
    <span>${text}</span>${retryBtn}
  </div>`;
}

// 统一出口：加载态 / 错误态 / 空态 / 列表只在这里判一次。
// status=stale 表示屏上是旧数据（缓存或内置快照），必须带形状/图标痕迹（I1）。
function renderArticleState(snapshot) {
  const el = document.getElementById("article-list");
  if (!el) return;

  if (!snapshot.items.length) {
    if (snapshot.status === "error") {
      el.innerHTML =
        '<div class="empty-state">文章列表加载失败' +
        `<div class="empty-state-extra"><button class="article-retry-btn" onclick="retryArticles()">` +
        '<svg class="ui-ico" aria-hidden="true" focusable="false"><use href="#ui-ico-rotate-ccw"></use></svg>' +
        "<span>重试</span></button></div></div>";
    } else if (snapshot.empty) {
      el.innerHTML =
        '<div class="empty-state">暂无文稿，点击上方按钮导入德语文章' +
        '<div class="empty-state-extra"><button class="btn btn-ghost" onclick="openSatzLab()">还没有文章？先用示例句拆一句 →</button></div>' +
        "</div>";
    } else {
      el.innerHTML = '<div class="empty-state">加载中…</div>';
    }
    return;
  }

  el.innerHTML =
    renderArticleStatus(snapshot) +
    snapshot.items
      .map((a) => {
        if (snapshot.builtin) {
          return `
      <div class="article-row article-row--seed" aria-disabled="true">
        <div>
          <div class="article-row-title">${esc(a.title)}</div>
          <div class="article-row-meta">${esc(a.created_at)} · ${a.char_count} 字符</div>
          ${renderMiniBar(a.stats)}
        </div>
        <div style="display:flex;align-items:center;gap:0.5rem;flex-shrink:0;">
          <span class="article-row-arrow">→</span>
        </div>
      </div>`;
        }
        return `
      <div class="article-row">
        <button type="button" class="article-open" onclick="openReader(${Number(a.id)})">
          <span class="article-open-copy">
            <span class="article-row-title">${esc(a.title)}</span>
            <span class="article-row-meta">${esc(a.created_at)} · ${Number(a.char_count) || 0} 字符</span>
            ${renderMiniBar(a.stats)}
          </span>
          <span class="article-row-arrow" aria-hidden="true">→</span>
        </button>
        <button type="button" class="article-row-del" onclick="deleteArticle(${Number(a.id)}, ${jsAttr(a.title)})" title="删除文章" aria-label="删除文章"><svg class="ui-ico" aria-hidden="true" focusable="false"><use href="#ui-ico-trash-2"></use></svg></button>
      </div>`;
      })
      .join("");
  reportFirstArticleVisible(el);
  markArticleMilestone(snapshot);
}

// 双账度量：缓存首帧与真实数据就绪分开打点，禁止互相替代（ADR-0032 §5）。
const _articleMarks = new Set();
function markArticleMilestone(snapshot) {
  if (typeof performance === "undefined" || typeof performance.mark !== "function") return;
  const name =
    snapshot.status === "ready"
      ? "articles-data-ready"
      : snapshot.fromCache
        ? "articles-cache-first-paint"
        : "";
  if (!name || _articleMarks.has(name)) return;
  _articleMarks.add(name);
  performance.mark(name, {
    detail: {
      builtin: !!snapshot.builtin,
      fromCache: !!snapshot.fromCache,
      rows: snapshot.items.length,
    },
  });
}

// ── 冷启动 TTFD 探针 ─────────────────────────────────────────────────────
// TTFD = 首条 .article-row 完成首次绘制的时刻。Android 壳经 DeLectorStartup 桥
// 交给原生层（logcat + reportFullyDrawn）；桌面浏览器没有该桥，整个函数是空操作。
// 双 rAF：第一次回调时列表刚插入、布局尚未提交；第二次回调时上一帧已提交。
// 注意：当前首页布局的文章列表在首屏折叠线以下（实测 top≈1169 > innerHeight≈866），
// 所以「可见」按「已渲染出非零盒子」判定，不能用与视口相交（否则永不触发）。
let _ttfdReported = false;
function reportFirstArticleVisible(listEl) {
  if (_ttfdReported) return;
  const bridge = window.DeLectorStartup;
  if (!bridge || typeof bridge.onFirstArticleVisible !== "function") return;
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (_ttfdReported) return;
      const row = listEl.querySelector(".article-row");
      if (!row) return;
      const rect = row.getBoundingClientRect();
      if (!(rect.width > 0 && rect.height > 0)) return;
      _ttfdReported = true;
      try {
        bridge.onFirstArticleVisible(
          String(performance.timeOrigin + performance.now()),
        );
      } catch (_) {
        // 探针失败不能影响列表渲染
      }
    }),
  );
}

// 陈旧响应守卫：用户在文章间快速切换时，较早的慢响应不得覆盖后打开的文章。
let _readerOpenToken = 0;

// 503 退避定时器：切文章 / pagehide 时必须撤销，否则旧回调醒来继续循环写 DOM。
let _readerRetryTimer = null;
function _cancelReaderRetryTimer() {
  const pending = _readerRetryTimer;
  if (!pending) return;
  _readerRetryTimer = null;
  clearTimeout(pending.id);
  pending.resolve(false);
}

// P0-3：本函数曾全程静默失败（无 try/catch、无加载态）——首次打开恰逢 spaCy 惰性迁移
// 时 25s 超时 ⇒ 页面停在列表零提示。拆成两层：本壳负责"加载占位 + 失败 notify +
// finally 恢复标题"；正文原样搬进 _openReaderBody（逐行零改动，降低搬运风险）。
// ── 文章详情的就绪等待与降级（2026-11-10 真机点验）────────────────────────────
// Android 首屏在服务 listening 后立刻可进入，但文章详情首次 GET 会触发 processed_json
// 惰性迁移，需要等 spaCy 模型加载完成（数十秒）。旧实现直接 await fetchArticle，超时后
// catch 只弹一条「打开文章失败」的红色 toast —— 用户看到的是「加载错误」。
//
// 现在：详情与文章列表共用同一套「未就绪可重试」判定与退避策略（isRetryableError +
// RETRY_DELAYS_MS / RETRY_BUDGET_MS，来自 article-store.js，不写第二份）；未就绪时正文区
// 显示加载态（不是错误），预算耗尽或不可重试才降级为带「重试」按钮的友好错误态。
const READER_LOADING_HINT = "首次打开可能需要十几秒，请稍候。";
const READER_NLP_LOADING_HINT = "正在准备德语分词模型（首次启动较慢），请稍候。";
const READER_LOADING_TITLE = "⏳ 载入中…";
const READER_STALE_HINT = "分词正在升级，当前显示上一版分析结果，稍后重新打开可查看新版。";

function _readerStateHtml(kind, title, hint, opts) {
  const options = opts || {};
  const retry = options.retry
    ? `<button type="button" class="reader-state-retry">重试</button>`
    : "";
  const tip = options.tip ? `<div class="reader-state-tip">${esc(options.tip)}</div>` : "";
  const role = kind === "loading" ? 'role="status" aria-live="polite"' : 'role="alert"';
  return `
    <div class="reader-state reader-state-${kind}" ${role}>
      <div class="reader-state-title">${esc(title)}</div>
      <div class="reader-state-hint">${esc(hint)}</div>
      ${retry}
      ${tip}
    </div>`;
}

function _renderReaderLoading(hint) {
  const badge = document.getElementById("reader-meta-badge");
  if (badge) badge.hidden = true;
  const content = document.getElementById("reader-content");
  if (!content) return;
  content.innerHTML = _readerStateHtml("loading", "正在加载文章…", hint || READER_LOADING_HINT);
}

function _renderReaderError(message, canRetry, onRetry) {
  const content = document.getElementById("reader-content");
  if (!content) return;
  content.innerHTML = _readerStateHtml("error", "这篇暂时打不开", message, {
    retry: !!canRetry,
    tip: "如果持续失败，可以返回文章列表稍后再试。",
  });
  if (canRetry && onRetry) {
    const btn = content.querySelector(".reader-state-retry");
    if (btn) btn.addEventListener("click", onRetry, { once: true });
  }
}

function _isNlpLoadingError(err) {
  if (!err || Number(err.status) !== 503) return false;
  return /nlp_loading|nlp_unavailable/i.test(String(err.message || err.detail || ""));
}

function _humanizeReaderError(err) {
  const status = err && Number.isFinite(Number(err.status)) ? Number(err.status) : null;
  if (status === 503) return "本地服务正在准备中，请稍后重试。";
  if (status === 404) return "这篇文章可能已被删除。";
  if (status === 401 || status === 403) return "没有权限打开这篇文章。";
  if (status && status >= 500) return "本地服务暂时不可用，请稍后重试。";
  const msg = String((err && err.message) || err || "");
  if (/Failed to fetch|NetworkError|Load failed|ECONNREFUSED/i.test(msg)) {
    return "无法连接到本地服务，请确认应用已完全启动。";
  }
  return msg || "未知错误";
}

export async function openReader(id) {
  _cancelReaderRetryTimer(); // T13: 切换文章先撤掉上一篇挂着的退避定时器
  const token = ++_readerOpenToken;
  const titleEl = document.getElementById("reader-title");
  const rawPrevTitle = titleEl ? titleEl.textContent : "";
  // 上一篇若也是失败残留的占位串，它不是「真实标题」：归一化为空，
  // 否则 finally 会把它原样写回，失败态永久停在「载入中」。
  const prevTitle = rawPrevTitle === READER_LOADING_TITLE ? "" : rawPrevTitle;
  if (titleEl) titleEl.textContent = READER_LOADING_TITLE;
  _renderReaderLoading(READER_LOADING_HINT);

  const startedAt = Date.now();
  try {
    for (let attempt = 1; ; attempt += 1) {
      try {
        const result = await _openReaderBody(id, token);
        if (result === "superseded" || result === "rendered") return;
        throw new Error("文章数据为空");
      } catch (err) {
        if (token !== _readerOpenToken) return; // 期间用户已打开另一篇，丢弃本次
        console.warn("[reader] 打开文章失败，第 %d 次：", attempt, err);
        const canRetry = isRetryableError(err);
        const delay = RETRY_DELAYS_MS[attempt - 1];
        const withinBudget =
          canRetry &&
          Number.isFinite(delay) &&
          Date.now() - startedAt + delay <= RETRY_BUDGET_MS;
        if (!withinBudget) {
          // 预算耗尽 / 不可重试：降级为带「重试」按钮的友好错误态（不再是一条会消失的 toast）。
          _renderReaderError(_humanizeReaderError(err), canRetry, () => {
            void openReader(id);
          });
          return;
        }
        _renderReaderLoading(
          _isNlpLoadingError(err) ? READER_NLP_LOADING_HINT : READER_LOADING_HINT,
        );
        const delayDone = await new Promise((resolve) => {
          const id = setTimeout(() => {
            _readerRetryTimer = null;
            resolve(true);
          }, delay);
          _readerRetryTimer = { id, resolve };
        });
        if (!delayDone || token !== _readerOpenToken) return;
      }
    }
  } finally {
    // 占位标题必须在所有退出路径复原，否则会永久停在「载入中」。
    // 只复原仍属于本次打开、且没人接手写标题的情形（后继 openReader 已写入自己的标题）。
    if (titleEl && token === _readerOpenToken && titleEl.textContent === READER_LOADING_TITLE) {
      titleEl.textContent = prevTitle;
    }
  }
}

async function _openReaderBody(id, token) {
  const a = await fetchArticle(id);
  if (token !== _readerOpenToken) return "superseded"; // 期间用户已打开另一篇，丢弃本次
  if (!a || a.id !== Number(id)) throw new Error("文章数据为空或已被删除");
  state.currentArticle = a;
  document.getElementById("reader-title").textContent = a.title;
  renderReaderHeatbar(a.stats);
  const content = document.getElementById("reader-content");

  let paraElements = [];
  let currentSentences = [];

  state.currentArticle.sentences.forEach((sent) => {
    let hasParaBreak = false;
    const sentTokens = sent.tokens
      .map((t) => {
        if (t.is_space) {
          if (t.text.includes("\n\n")) {
            hasParaBreak = true;
            return "";
          }
          if (t.text.includes("\n")) return "<br>";
          return " ";
        }
        if (t.is_punct) return `<span class="punct">${esc(t.text)}</span>`;
        const lvl = t.cefr_level || "A1";
        let sepPartnerId = null;
        if (t.separable) {
          sepPartnerId =
            "sep_prefix_id" in t.separable
              ? t.separable.sep_prefix_id
              : t.separable.sep_verb_id;
        }
        const sepAttr =
          sepPartnerId !== null && sepPartnerId !== undefined
            ? ` data-sep-partner="tok-${Number(sepPartnerId)}"`
            : "";
        const sepClass = t.separable ? " is-separable" : "";
        return `<span id="tok-${Number(t.id)}" class="tok ${lvl}${sepClass}"${sepAttr} onclick="inspect(${Number(t.id)},${Number(sent.id)})">${esc(t.text)}</span>`;
      })
      .join("");

    // ADR-0026 决策 1A：正文 `<p>` 只允许 Phrasing Content。
    // 任何块级节点（例如旧版的行内五场域 topology strip）都会被 HTML5 解析器
    // 强制闭合前置 `<p>`，把整段德语长文肢解成单句碎行。
    // 拓扑五场域分析统一收敛到右侧抽屉（openSyntaxDrawerForSentence）。
    const sentWrapper = `
      <span class="reader-sent-unit" id="sent-unit-${Number(sent.id)}" data-sent-id="${Number(sent.id)}">
        <span class="sent-text-wrap">${sentTokens}</span>
        <button class="sent-syntax-btn" onclick="event.stopPropagation(); openSyntaxDrawerForSentence(${Number(sent.id)})" title="展开德语拓扑五场域、从句树与句法雷达">句法</button>
      </span>
    `;

    currentSentences.push(sentWrapper);
    if (hasParaBreak) {
      paraElements.push(
        `<p class="reader-p">${currentSentences.join(" ")}</p>`,
      );
      currentSentences = [];
    }
  });

  if (currentSentences.length > 0) {
    paraElements.push(`<p class="reader-p">${currentSentences.join(" ")}</p>`);
  }

  // 后端分词升级时返回上一版结果并打 processed_stale（快退是刻意设计）：
  // 只做可见告知，不后台自动重拉，避免把阅读页变成隐式轮询。
  const staleTip = a.processed_stale
    ? `<div class="reader-state-tip" role="status">${esc(READER_STALE_HINT)}</div>`
    : "";
  const failedTip = a.processed_upgrade_failed === true
    ? `<div class="reader-state-tip" lang="zh-CN">
        <span role="status">重算失败，当前显示旧解析；原文没有改动。</span>
        <button type="button" class="reader-state-retry" onclick="openReader(${Number(id)})">重试解析</button>
      </div>`
    : "";
  content.innerHTML = (failedTip || staleTip) + paraElements.join("");

  ShadowPlayer.reset();
  applyTypography();
  applyCefrVisionMode();
  await loadArticleNotes(id);

  // Setup separable verb hover linking
  content.querySelectorAll(".tok.is-separable").forEach((tokEl) => {
    const partnerId = tokEl.getAttribute("data-sep-partner");
    if (!partnerId) return;
    tokEl.addEventListener("mouseenter", () => {
      document.getElementById(partnerId)?.classList.add("linked-separable");
    });
    tokEl.addEventListener("mouseleave", () => {
      const isSel =
        tokEl.classList.contains("sel") ||
        document.querySelector(".tok.sel")?.getAttribute("data-sep-partner") ===
          tokEl.id;
      if (!isSel) {
        document
          .getElementById(partnerId)
          ?.classList.remove("linked-separable");
      }
    });
  });

  // Dispatch view change
  if (window.show) window.show("reader");
  return "rendered";
}

// ── 复习台账（方案 B：单行等宽，只排版既有列） ──────────────────────────────
// 取数规则在后端 SQL（/api/cards/vocab/ledger）：同一 lemma 多卡按
// 「最近一次用户动作 → 创建时间 → id」定序取一张。前端只负责排版，不复制判据，
// 因此这里不 import cards.js 的 isWorkbenchSourced（会形成模块环），改用响应里的
// is_workbench（后端与 known-lemmas 同为 fsrs_s > 0 口径）。
function clearVocabLedger() {
  const el = document.getElementById("d-ledger");
  if (!el) return;
  el.textContent = "";
  el.hidden = true;
}

function ledgerSegments(card, cardCount) {
  const segs = [];
  const dueRaw = card.due_date ? String(card.due_date).slice(0, 10) : "";
  segs.push(card.mastered ? "已掌握" : dueRaw ? "待复习" : "未排期");
  if (dueRaw) {
    // 同年只给 MM-DD（读词时瞥一眼，年份是噪音）；跨年补全，否则日期会歧义。
    const sameYear = dueRaw.slice(0, 4) === String(new Date().getFullYear());
    segs.push("到期" + (sameYear ? dueRaw.slice(5) : dueRaw));
  }
  const interval = Number(card.interval_days);
  if (dueRaw && Number.isFinite(interval) && interval > 0) {
    segs.push("间隔" + interval + "d");
  }
  if (card.is_workbench) {
    // s = FSRS 稳定性（天），与卡盒 repetition_count（次）量纲不同，故不写「次」。
    const s = Number(card.fsrs_s);
    if (Number.isFinite(s)) segs.push("工作台 s=" + s.toFixed(1) + "d");
  } else {
    const correct = Number(card.correct_count) || 0;
    const wrong = Number(card.wrong_count) || 0;
    // 0 正 / 0 误 不显示：没复习过就没有统计可报。
    if (correct + wrong > 0) segs.push(correct + "正/" + wrong + "误");
  }
  const total = Number(cardCount) || 0;
  if (total > 1) segs.push("共" + total + "张");
  return segs;
}

function renderVocabLedger(data) {
  const el = document.getElementById("d-ledger");
  if (!el) return;
  if (!data || !data.card) {
    el.textContent = "";
    el.hidden = true;
    return;
  }
  el.textContent = ledgerSegments(data.card, data.card_count).join("·");
  el.hidden = false;
}

// ── Token Inspection ────────────────────────────────────────────────────────
export function inspect(tokenId, sentId) {
  document
    .querySelectorAll(".tok.sel")
    .forEach((el) => el.classList.remove("sel"));
  document
    .querySelectorAll(".tok.linked-separable")
    .forEach((el) => el.classList.remove("linked-separable"));

  const el = document.getElementById("tok-" + tokenId);
  if (el) el.classList.add("sel");

  const sent = state.currentArticle.sentences.find((s) => s.id === sentId);
  const token = sent.tokens.find((t) => t.id === tokenId);
  state.selectedToken = token;
  state.selectedSent = sent;
  state.activeSelectedSentId = sent.id;
  state.activeSelectedRangeText = sent.text;
  state.grammarData = null;

  // 联动更新当前句的句法拓扑与从句树 (AST)，保证点击单词或切换下一句时句法保持同步
  renderSyntaxViewForSentence(sentId);

  // Highlight separable partner and self if linked
  if (token.separable) {
    el?.classList.add("linked-separable");
    const partnerId =
      "sep_prefix_id" in token.separable
        ? token.separable.sep_prefix_id
        : token.separable.sep_verb_id;
    if (partnerId !== undefined && partnerId !== null) {
      document
        .getElementById("tok-" + partnerId)
        ?.classList.add("linked-separable");
    }
  }

  const sentIdx = state.currentArticle.sentences.findIndex(
    (s) => s.id === sentId,
  );
  if (sentIdx >= 0) {
    ShadowPlayer.seekSentence(sentIdx);
  }

  const lvl = token.cefr_level || "A1";
  document.getElementById("d-word").textContent = token.text;
  document.getElementById("d-cefr").textContent = "CEFR " + lvl;
  document.getElementById("d-cefr").className = "cefr-badge badge-" + lvl;

  let genderHtml = "";
  if (token.gender === "Masc")
    genderHtml = '<span class="gender-tag gender-der">der 阳性</span>';
  else if (token.gender === "Fem")
    genderHtml = '<span class="gender-tag gender-die">die 阴性</span>';
  else if (token.gender === "Neut")
    genderHtml = '<span class="gender-tag gender-das">das 中性</span>';

  let separableHtml = "";
  if (token.separable && token.separable.sep_lemma) {
    separableHtml = ` · 可分原形: <strong style="color:var(--accent);">${esc(token.separable.sep_lemma)}</strong>`;
  }

  document.getElementById("d-meta").innerHTML =
    `原型: <strong>${esc(token.lemma)}</strong> · 词性: ${esc(token.pos)} ${genderHtml}${separableHtml}` +
    (token.case ? ` · ${esc(token.case)}` : "");

  // 复习台账：先清上一个词的残留，再按 lemma 取（后端 SQL 已做确定性去重）。
  // 与查词同款竞态守卫：只有当前选中词仍是本次点击的词时才落地。
  clearVocabLedger();
  fetchVocabLedger(token.lemma || token.text)
    .then((data) => {
      if (state.selectedToken?.text === token.text) renderVocabLedger(data);
    })
    .catch(clearVocabLedger);

  // Clear previous dynamic morphology sections
  const oldSep = document.getElementById("d-separable-box");
  if (oldSep) oldSep.remove();
  const oldStamm = document.getElementById("d-stammformen-box");
  if (oldStamm) oldStamm.remove();
  const oldKomposita = document.getElementById("d-komposita-box");
  if (oldKomposita) oldKomposita.remove();
  const oldPraep = document.getElementById("d-praep-box");
  if (oldPraep) oldPraep.remove();

  // Render Separable Banner if applicable
  if (token.separable && token.separable.sep_lemma) {
    const metaEl = document.getElementById("d-meta");
    const sepDiv = document.createElement("div");
    sepDiv.id = "d-separable-box";
    sepDiv.className = "separable-banner";
    sepDiv.innerHTML = `
      <span class="sep-tag">框形可分动词 (Satzklammer)</span>
      <span class="sep-formula">合成原形: <strong>${esc(token.separable.sep_lemma)}</strong></span>
    `;
    metaEl.parentNode.insertBefore(sepDiv, metaEl.nextSibling);
  }

  document.getElementById("d-def").value = "";
  document.getElementById("d-def-status").textContent = "词库查询中…";
  document.getElementById("d-sent").textContent = sent.text;
  const saveBtn = document.getElementById("save-vocab-btn");
  saveBtn.textContent = "＋ 加入复习卡";
  saveBtn.classList.remove("is-saved");
  document.getElementById("grammar-result").classList.add("hidden");

  const drawer = document.getElementById("drawer");
  const isDrawerOpen = drawer?.classList.contains("open");
  if (isDrawerOpen && state.activeDrawerTab && state.activeDrawerTab !== "vocab") {
    // 保持用户当前已选的抽屉 Tab（如句法、便签、伴学），不强行跳回词汇
    openDrawer(state.activeDrawerTab);
  } else {
    openDrawer("vocab");
  }

  lookupVocab({
    sentence: sent.text,
    target_word: token.text,
    lemma: token.lemma || token.text,
  })
    .then((res) => {
      if (res && state.selectedToken?.text === token.text) {
        // 诚实显示释义来源：空释义不再谎称 "AI 已预填"
        const SRC_LABEL = {
          local_dict: "歌德核心词库 (0ms)",
          linguistics_ext: "本地词库 · 形态学",
          linguistics: "本地词库 · 形态学",
          ai: "AI 在线释义",
          ai_error: "AI 接口异常，暂无释义",
          ai_exception: "AI 接口异常，暂无释义",
          none: "暂无离线释义",
        };
        const dDefEl = document.getElementById("d-def");
        if (res.definition_zh && !dDefEl.value) {
          dDefEl.value = res.definition_zh;
        }
        const statusEl = document.getElementById("d-def-status");
        statusEl.textContent =
          SRC_LABEL[res.source] ||
          (res.definition_zh ? "本地词库" : "暂无离线释义");
        if (!res.definition_zh) {
          dDefEl.placeholder = "该词暂无释义，可手动填写笔记…";
        }
        if (res.plural) state.selectedToken.plural = res.plural;
        if (res.gender && !genderHtml) {
          const gTag =
            res.gender === "Masc"
              ? '<span class="gender-tag gender-der">der 阳性</span>'
              : res.gender === "Fem"
                ? '<span class="gender-tag gender-die">die 阴性</span>'
                : '<span class="gender-tag gender-das">das 中性</span>';
          document.getElementById("d-meta").innerHTML += ` ${gTag}`;
        }

        // Render Stammformen if irregular verb
        if (res.stammformen) {
          state.selectedToken.stammformen = res.stammformen;
          const sf = res.stammformen;
          const metaEl = document.getElementById("d-meta");
          const stammDiv = document.createElement("div");
          stammDiv.id = "d-stammformen-box";
          stammDiv.className = "stammformen-banner";
          stammDiv.innerHTML = `
          <span class="stamm-tag">强变化三态</span>
          <span class="stamm-formula"><strong>${esc(sf.infinitiv)}</strong> — ${esc(sf.praeteritum)} — <em>${esc(sf.hilfsverb)}</em> <strong>${esc(sf.partizip2)}</strong></span>
        `;
          metaEl.parentNode.insertBefore(stammDiv, metaEl.nextSibling);
        }

        // Render Komposita if compound noun
        if (res.komposita && res.komposita.length >= 2) {
          const metaEl =
            document.getElementById("d-stammformen-box") ||
            document.getElementById("d-meta");
          const kompDiv = document.createElement("div");
          kompDiv.id = "d-komposita-box";
          kompDiv.className = "komposita-banner";
          kompDiv.innerHTML = `
          <div class="komposita-title">复合词结构拆解:</div>
          <div class="komposita-pills-row">
            ${res.komposita
              .map(
                (k) => `
              <span class="komposita-pill" title="点击查看子词" onclick="window.inspectSubWord(${jsAttr(k.word)}, ${jsAttr(k.def_zh || "")}, ${jsAttr(k.gender || "")})">
                <span class="k-word">${esc(k.word)}</span>
                ${k.gender ? `<span class="k-gender">${esc(k.gender)}</span>` : ""}
                <span class="k-def">${esc(k.def_zh || "")}</span>
              </span>
            `,
              )
              .join('<span class="komposita-plus">+</span>')}
          </div>
        `;
          metaEl.parentNode.insertBefore(kompDiv, metaEl.nextSibling);
        }

        // Render Präpositionen-Kollokationen（固定介词搭配 + 支配的格）
        if (res.praepositionen && res.praepositionen.length) {
          // 存进 state：每条后面的「+」按钮按下标取数据，避免把例句里的引号
          // 拼进 onclick 属性（komposita 那种传参方式碰上 "…" 就会拼坏）。
          state.selectedToken.praepositionen = res.praepositionen;
          const anchor =
            document.getElementById("d-komposita-box") ||
            document.getElementById("d-stammformen-box") ||
            document.getElementById("d-meta");
          const praepDiv = document.createElement("div");
          praepDiv.id = "d-praep-box";
          praepDiv.className = "praep-banner";
          praepDiv.innerHTML = `
          <div class="praep-title">固定介词搭配 (Präposition + Kasus):</div>
          ${res.praepositionen
            .map(
              (p, i) => `
            <div class="praep-row">
              <span class="praep-prep">${esc(p.praeposition)}</span>
              <span class="praep-kasus">+ ${esc(p.kasus)}</span>
              <span class="praep-def">${esc(p.bedeutung_zh)}</span>
              <span class="praep-example">${esc(p.beispiel)}</span>
              <button class="praep-save" title="把这一条存成词汇卡" aria-label="把这一条存成词汇卡"
                      onclick="window.savePrepCollocation(${i}, this)">+</button>
            </div>
          `,
            )
            .join("")}
        `;
          anchor.parentNode.insertBefore(praepDiv, anchor.nextSibling);
        }
      } else {
        document.getElementById("d-def-status").textContent = "";
      }
    })
    .catch(() => {
      document.getElementById("d-def-status").textContent = "";
    });
}

export function inspectSubWord(word, defZh, gender) {
  document.getElementById("d-def").value =
    `${word} (${gender ? gender + ", " : ""}${defZh})`;
  document.getElementById("d-def-status").textContent = "已选用复合子词释义";
}

// ── Drawer & Tabs ────────────────────────────────────────────────────────────
export function switchDrawerTab(tab) {
  // 统一入口准入：german 工作台禁止进入伴学页签。
  if (tab === "companion" && getActiveView() === "german") return;
  state.activeDrawerTab = tab;
  const tabVocab = document.getElementById("d-tab-vocab");
  const tabSyntax = document.getElementById("d-tab-syntax");
  const tabNote = document.getElementById("d-tab-note");
  const tabCompanion = document.getElementById("d-tab-companion");
  const tabAll = document.getElementById("d-tab-all");
  if (tabVocab) tabVocab.classList.toggle("active", tab === "vocab");
  if (tabSyntax) tabSyntax.classList.toggle("active", tab === "syntax");
  if (tabNote) tabNote.classList.toggle("active", tab === "note");
  if (tabCompanion) tabCompanion.classList.toggle("active", tab === "companion");
  if (tabAll) tabAll.classList.toggle("active", tab === "all");

  const vocabWrap = document.getElementById("drawer-vocab-wrap");
  const syntaxSec = document.getElementById("drawer-syntax-section");
  const noteSec = document.getElementById("drawer-note-section");
  const companionSec = document.getElementById("drawer-companion-section");

  if (vocabWrap)
    vocabWrap.classList.toggle("hidden", tab !== "vocab" && tab !== "all");
  if (syntaxSec)
    syntaxSec.classList.toggle("hidden", tab !== "syntax" && tab !== "all");
  if (noteSec)
    noteSec.classList.toggle("hidden", tab !== "note" && tab !== "all");
  if (companionSec)
    companionSec.classList.toggle("hidden", tab !== "companion");

  const bodyEl = document.querySelector(".drawer-body");
  if (bodyEl) {
    bodyEl.classList.toggle("drawer-companion-active", tab === "companion");
    if (tab !== "companion") {
      bodyEl.scrollTop = 0;
    }
  }

  if (tab === "syntax") {
    const sentId = state.activeSelectedSentId || state.selectedSent?.id;
    if (sentId) {
      renderSyntaxViewForSentence(sentId);
    }
  } else if (tab === "note" && noteSec) {
    document.getElementById("note-text-input")?.focus();
  } else if (tab === "companion" && companionSec) {
    document.getElementById("companion-input")?.focus();
    if (window.CompanionDrawer?.renderContextBar) {
      window.CompanionDrawer.renderContextBar();
    }
  }
}

export function openDrawer(preferredTab = null) {
  document.getElementById("drawer")?.classList.add("open");
  document.body.classList.add("drawer-open");
  if (preferredTab) switchDrawerTab(preferredTab);
}

export function closeDrawer() {
  document.getElementById("drawer")?.classList.remove("open");
  document.body.classList.remove("drawer-open");
  document
    .querySelectorAll(".tok.sel")
    .forEach((el) => el.classList.remove("sel"));
}

export function cycleDrawerMobileSize() {
  const drawer = document.getElementById("drawer");
  if (!drawer) return;
  const currentH = drawer.getBoundingClientRect().height;
  const winH = window.innerHeight;
  const ratio = currentH / winH;
  let target = "65vh";
  let icon = "⤢";
  if (ratio < 0.50) {
    target = "65vh";
    icon = "⤢";
  } else if (ratio < 0.80) {
    target = "92vh";
    icon = "⤓";
  } else {
    target = "38vh";
    icon = "⤒";
  }
  document.documentElement.style.setProperty("--drawer-mobile-height", target);
  const btn = document.getElementById("drawer-size-btn");
  if (btn) btn.textContent = icon;
  try {
    localStorage.setItem("delector_drawer_mobile_height", target);
  } catch (_) {}
}

export function updateDrawerSizeToggleIcon() {
  const btn = document.getElementById("drawer-size-btn");
  const drawer = document.getElementById("drawer");
  if (!btn || !drawer) return;
  const ratio = drawer.getBoundingClientRect().height / window.innerHeight;
  if (ratio >= 0.80) {
    btn.textContent = "⤓";
    btn.title = "精简抽屉 (38vh)";
  } else if (ratio <= 0.45) {
    btn.textContent = "⤒";
    btn.title = "展开抽屉 (65vh)";
  } else {
    btn.textContent = "⤢";
    btn.title = "全屏抽屉 (92vh)";
  }
}

export function setupDrawerResize() {
  const handle = document.getElementById("drawer-resize-handle");
  const mobileHandle = document.getElementById("drawer-mobile-handle");
  const drawer = document.getElementById("drawer");
  if (!drawer) return;

  // 1. 初始化读取本地持久化偏好 (宽与高)
  try {
    const savedWidth = localStorage.getItem("delector_drawer_width");
    if (savedWidth) {
      document.documentElement.style.setProperty("--drawer-width", savedWidth);
    }
    const savedMobileHeight = localStorage.getItem("delector_drawer_mobile_height");
    if (savedMobileHeight) {
      document.documentElement.style.setProperty("--drawer-mobile-height", savedMobileHeight);
    }
  } catch (_) {
    // 忽略 localStorage 权限限制
  }

  // 桌面端横向拖拽调节宽度
  if (handle) {
    let isDragging = false;
    let startX = 0;
    let startWidth = 0;

    const onPointerDown = (e) => {
      isDragging = true;
      startX = e.clientX;
      startWidth = drawer.getBoundingClientRect().width;
      document.body.classList.add("drawer-resizing");
      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
      e.preventDefault();
    };

    const onPointerMove = (e) => {
      if (!isDragging) return;
      const delta = startX - e.clientX;
      const minW = 340;
      const maxW = Math.min(window.innerWidth * 0.75, 1200);
      const newWidth = Math.min(Math.max(minW, startWidth + delta), maxW);
      const pxVal = `${Math.round(newWidth)}px`;
      document.documentElement.style.setProperty("--drawer-width", pxVal);
    };

    const onPointerUp = () => {
      if (!isDragging) return;
      isDragging = false;
      document.body.classList.remove("drawer-resizing");
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      try {
        const currentVal = document.documentElement.style.getPropertyValue("--drawer-width");
        if (currentVal) {
          localStorage.setItem("delector_drawer_width", currentVal);
        }
      } catch (_) {}
    };

    // 双击快捷预设宽度轮转 (420px -> 600px -> 50vw -> 420px)
    handle.addEventListener("dblclick", () => {
      const currentW = drawer.getBoundingClientRect().width;
      let target = "420px";
      if (currentW < 500) {
        target = "600px";
      } else if (currentW < 750) {
        target = "50vw";
      } else {
        target = "420px";
      }
      document.documentElement.style.setProperty("--drawer-width", target);
      try {
        localStorage.setItem("delector_drawer_width", target);
      } catch (_) {}
    });

    handle.addEventListener("pointerdown", onPointerDown);
  }

  // 手机端 / 安卓端顶部手柄纵向拖拽调节高度
  if (mobileHandle) {
    let isMobileDragging = false;
    let startY = 0;
    let startHeight = 0;

    const onMobilePointerDown = (e) => {
      isMobileDragging = true;
      startY = e.clientY;
      startHeight = drawer.getBoundingClientRect().height;
      document.body.classList.add("drawer-resizing");
      window.addEventListener("pointermove", onMobilePointerMove, { passive: false });
      window.addEventListener("pointerup", onMobilePointerUp);
      window.addEventListener("pointercancel", onMobilePointerUp);
      e.preventDefault();
    };

    const onMobilePointerMove = (e) => {
      if (!isMobileDragging) return;
      const delta = startY - e.clientY;
      const minH = window.innerHeight * 0.28;
      const maxH = window.innerHeight * 0.94;
      const newHeight = Math.min(Math.max(minH, startHeight + delta), maxH);
      const vhVal = `${Math.round((newHeight / window.innerHeight) * 100)}vh`;
      document.documentElement.style.setProperty("--drawer-mobile-height", vhVal);
      updateDrawerSizeToggleIcon();
    };

    const onMobilePointerUp = () => {
      if (!isMobileDragging) return;
      isMobileDragging = false;
      document.body.classList.remove("drawer-resizing");
      window.removeEventListener("pointermove", onMobilePointerMove);
      window.removeEventListener("pointerup", onMobilePointerUp);
      window.removeEventListener("pointercancel", onMobilePointerUp);
      try {
        const currentH = document.documentElement.style.getPropertyValue("--drawer-mobile-height");
        if (currentH) {
          localStorage.setItem("delector_drawer_mobile_height", currentH);
        }
      } catch (_) {}
    };

    mobileHandle.addEventListener("pointerdown", onMobilePointerDown);
    mobileHandle.addEventListener("dblclick", cycleDrawerMobileSize);
  }

  // 挂载全局方法
  window.cycleDrawerMobileSize = cycleDrawerMobileSize;
}

// ── Grammar AI ───────────────────────────────────────────────────────────────
export async function analyzeGrammar() {
  const btn = document.getElementById("analyze-btn");
  btn.textContent = "分析中…";
  btn.disabled = true;
  try {
    state.grammarData = await lookupGrammar({
      sentence: state.selectedSent.text,
      target_phrase: state.selectedToken.text,
    });
    const lvl = state.grammarData.cefr_level || "B1";
    document.getElementById("g-name").textContent =
      state.grammarData.grammar_name;
    document.getElementById("g-formula").textContent =
      state.grammarData.rule_formula || "";
    document
      .getElementById("g-formula")
      .classList.toggle("hidden", !state.grammarData.rule_formula);
    document.getElementById("g-exp").textContent =
      state.grammarData.explanation_zh;
    document.getElementById("g-badge").textContent = "Goethe " + lvl;
    document.getElementById("g-badge").className =
      "cefr-badge grammar-cefr-badge badge-" + lvl;
    document.getElementById("grammar-result").classList.remove("hidden");
  } catch {
    notify("语法解析失败，请检查 API Key", { kind: 'error' });
  } finally {
    btn.textContent = "AI 深度剖析";
    btn.disabled = false;
  }
}

export async function saveVocab() {
  if (!state.selectedToken || !state.currentArticle) return;
  const savedToken = state.selectedToken;
  const btn = document.getElementById("save-vocab-btn");
  const originalText = btn ? btn.textContent : "＋ 加入复习卡";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "保存中…";
    btn.classList.remove("is-saved");
  }
  const def =
    document.getElementById("d-def")?.value.trim() ||
    state.selectedToken.lemma ||
    state.selectedToken.text;
  try {
    const res = await saveVocabCard({
      article_id: state.currentArticle.id,
      word: state.selectedToken.text,
      lemma: state.selectedToken.lemma,
      pos: state.selectedToken.pos,
      gender: state.selectedToken.gender,
      cefr_level: state.selectedToken.cefr_level || "A1",
      definition_zh: def,
      sentence_context: state.selectedSent ? state.selectedSent.text : "",
      plural: state.selectedToken.plural || "",
    });
    const outcome = vocabSaveOutcome(res);
    if (btn) {
      btn.textContent = outcome.created ? "已保存" : "已在词卡中";
      btn.disabled = false;
      btn.classList.add("is-saved");
    }
    refreshCardCounters();
    // 命中既有卡也要重取台账：card_count / 代表卡可能因这次提交而变化。
    fetchVocabLedger(savedToken.lemma || savedToken.text)
      .then((data) => {
        if (state.selectedToken === savedToken) renderVocabLedger(data);
      })
      .catch(clearVocabLedger);
    if (outcome.created) {
      Companion.celebrate("card_vocab");
    } else {
      notify(vocabSaveNotice(outcome));
    }
  } catch (e) {
    if (btn) {
      btn.textContent = originalText;
      btn.disabled = false;
    }
    alert(`保存生词卡失败: ${e.message}`);
  }
}

/** 把抽屉里某一条介词搭配单独存成词汇卡。
 *
 * 为什么每条一个按钮：抽屉的 #save-vocab-btn 存的是「被点击的那个词」，
 * 而 bestehen 有 auf/aus/in 三条意思完全不同的搭配，用户得能只存想背的那条。
 * 不做「一键全存」——灌进不想背的条目会污染 FSRS 队列，而队列的价值
 * 恰恰建立在每张卡都是用户主动选的。
 *
 * 复用 vocab 卡而不新增 card_type：VocabCardReq 的字段刚好够用，
 * FSRS 排程与 Anki 导出立刻可用，零 schema 改动。
 */
export async function savePrepCollocation(index, btn) {
  const rows = state.selectedToken && state.selectedToken.praepositionen;
  if (!rows || !rows[index] || !state.currentArticle) return;
  const p = rows[index];
  const lemma = state.selectedToken.lemma || state.selectedToken.text;
  // 中文义里的「(sich)」是反身标记（数据集的键不带 sich，为了匹配 spaCy lemma），
  // 存卡时把它还原到词头，卡面才是德语里真正的形态：sich freuen auf
  const reflexive = p.bedeutung_zh.includes("(sich)");
  const head = `${reflexive ? "sich " : ""}${lemma} ${p.praeposition}`;
  const def = `${p.bedeutung_zh.replace("(sich)", "").trim()} (+${p.kasus})`;
  if (btn) btn.disabled = true;
  try {
    const res = await saveVocabCard({
      article_id: state.currentArticle.id,
      word: head,
      lemma: lemma,
      pos: state.selectedToken.pos,
      cefr_level: state.selectedToken.cefr_level || "B1",
      definition_zh: def,
      sentence_context: p.beispiel,
    });
    const outcome = vocabSaveOutcome(res);
    if (btn) btn.textContent = outcome.created ? "已保存" : "已在词卡中";
    refreshCardCounters();
    if (outcome.created) {
      Companion.celebrate("card_vocab");
    } else {
      notify(vocabSaveNotice(outcome));
    }
  } catch {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "+";
    }
    alert("保存搭配卡失败");
  }
}

export async function saveGrammar() {
  if (!state.grammarData || !state.currentArticle) return;
  const btn = document.getElementById("save-grammar-btn");
  const originalText = btn ? btn.textContent : "+ 加入 Anki 语法卡";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "保存中…";
  }
  try {
    await saveGrammarCard({
      article_id: state.currentArticle.id,
      sentence_context: state.selectedSent ? state.selectedSent.text : "",
      grammar_name: state.grammarData.grammar_name,
      cefr_level: state.grammarData.cefr_level || "B1",
      explanation_zh: state.grammarData.explanation_zh,
      rule_formula: state.grammarData.rule_formula,
    });
    if (btn) {
      btn.textContent = "已加入语法卡";
      btn.disabled = false;
    }
    refreshCardCounters();
    Companion.celebrate("card_grammar");
  } catch (e) {
    if (btn) {
      btn.textContent = originalText;
      btn.disabled = false;
    }
    alert(`保存语法卡失败: ${e.message}`);
  }
}

export async function refreshCardCounters() {
  try {
    // 只要「有多少张卡」⇒ 打轻量计数端点，MUST NOT 拉 /api/cards 全量再取 length
    // （那是 SELECT * + 逐卡 FSRS 递推，挂在 7 个存卡后调用点上 = O(N²) 写放大）。
    const data = await fetchCardCounts();
    // total 缺失（代理截断等）时抛错走下方 catch 保留旧值，MUST NOT 显示 undefined。
    const total = data && data.total;
    if (!Number.isFinite(total)) throw new Error("cards/counts 缺少 total");
    const badge = document.getElementById("card-count");
    const mobBadge = document.getElementById("mob-card-count");
    if (badge) badge.textContent = total;
    if (mobBadge) mobBadge.textContent = total;
  } catch (e) {}
}

// ── Notes & Selections ───────────────────────────────────────────────────────
export async function loadArticleNotes(articleId) {
  try {
    currentArticleNotes = await fetchArticleNotes(articleId);
  } catch {
    currentArticleNotes = [];
  }

  document.querySelectorAll(".margin-note-badge").forEach((el) => el.remove());

  currentArticleNotes.forEach((note) => {
    if (note.note_content && note.sentence_id) {
      const sent = state.currentArticle?.sentences?.find(
        (s) => s.id === note.sentence_id,
      );
      if (sent && sent.tokens?.length) {
        const lastTok = sent.tokens[sent.tokens.length - 1];
        const lastTokEl = document.getElementById("tok-" + lastTok.id);
        if (
          lastTokEl &&
          !lastTokEl.parentNode.querySelector(`[data-note-id="${note.id}"]`)
        ) {
          const badge = document.createElement("span");
          badge.className = "margin-note-badge";
          badge.dataset.noteId = note.id;
          badge.innerHTML = `随笔`;
          badge.title = note.note_content;
          badge.onclick = (e) => {
            e.stopPropagation();
            openNoteDrawerForExisting(note.id);
          };
          lastTokEl.insertAdjacentElement("afterend", badge);
        }
      }
    }
  });
}

/** 针对跨 span 选区缺失空格的问题，借助原句文本恢复德语单词间真实空格 */
export function restoreSentenceSpaces(selectedText, fullSentenceText) {
  if (!selectedText || !fullSentenceText) return selectedText;
  if (selectedText.includes(" ")) return selectedText;
  const sClean = selectedText.replace(/\s+/g, "");
  const fClean = fullSentenceText.replace(/\s+/g, "");
  if (sClean === fClean || sClean === fClean.replace(/[.?!;:]+$/, "")) {
    return fullSentenceText;
  }
  let fIdx = 0;
  while (fIdx < fullSentenceText.length) {
    if (fullSentenceText[fIdx] === sClean[0]) {
      let tempF = fIdx;
      let tempS = 0;
      while (tempF < fullSentenceText.length && tempS < sClean.length) {
        if (/\s/.test(fullSentenceText[tempF])) {
          tempF++;
          continue;
        }
        if (fullSentenceText[tempF] === sClean[tempS]) {
          tempF++;
          tempS++;
        } else {
          break;
        }
      }
      if (tempS === sClean.length) {
        return fullSentenceText.slice(fIdx, tempF);
      }
    }
    fIdx++;
  }
  return selectedText;
}

export function setupSelectionTooltip() {
  const content = document.getElementById("reader-content");
  const tooltip = document.getElementById("selection-tooltip");
  if (!content || !tooltip) return;

  const updateTooltipPos = () => {
    setTimeout(() => {
      const sel = window.getSelection();
      const text = sel ? sel.toString().trim() : "";
      if (text.length > 0 && content.contains(sel.anchorNode)) {
        state.activeSelectedRangeText = text;
        const range = sel.getRangeAt(0);
        const rect = range.getBoundingClientRect();

        let node = sel.anchorNode;
        while (node && node !== content) {
          if (node.id && node.id.startsWith("tok-")) {
            const tokId = parseInt(node.id.replace("tok-", ""), 10);
            const foundSent = state.currentArticle?.sentences?.find((s) =>
              s.tokens.some((t) => t.id === tokId),
            );
            if (foundSent) {
              state.activeSelectedSentId = foundSent.id;
              if (foundSent.text) {
                state.activeSelectedRangeText = restoreSentenceSpaces(text, foundSent.text);
              }
            }
            break;
          }
          node = node.parentNode;
        }

        const safeLeft = Math.max(120, Math.min(window.innerWidth - 120, rect.left + rect.width / 2));
        const safeTop = rect.top < 60 ? rect.bottom + 12 : rect.top - 8;
        tooltip.style.left = `${safeLeft}px`;
        tooltip.style.top = `${safeTop}px`;
        tooltip.classList.remove("hidden");
      } else {
        tooltip.classList.add("hidden");
      }
    }, 60);
  };

  content.addEventListener("mouseup", updateTooltipPos);
  content.addEventListener("touchend", updateTooltipPos);

  document.addEventListener("mousedown", (e) => {
    if (!tooltip.contains(e.target) && !content.contains(e.target)) {
      tooltip.classList.add("hidden");
    }
  });

  document.addEventListener("touchstart", (e) => {
    if (!tooltip.contains(e.target) && !content.contains(e.target)) {
      tooltip.classList.add("hidden");
    }
  }, { passive: true });
}

export function openSyntaxDrawerFromSelection() {
  const tooltip = document.getElementById("selection-tooltip");
  if (tooltip) tooltip.classList.add("hidden");

  let sentId = state.activeSelectedSentId;
  if (!sentId && state.selectedSent) {
    sentId = state.selectedSent.id;
  }
  if (!sentId && state.currentArticle?.sentences?.length) {
    sentId = state.currentArticle.sentences[0].id;
  }
  if (sentId) {
    openSyntaxDrawerForSentence(sentId);
  } else {
    openDrawer("syntax");
  }
}

export async function applyHighlight(color) {
  if (!state.activeSelectedRangeText || !state.currentArticle) return;
  const tooltip = document.getElementById("selection-tooltip");
  if (tooltip) tooltip.classList.add("hidden");

  await saveArticleNote(state.currentArticle.id, {
    sentence_id: state.activeSelectedSentId || 1,
    selected_text: state.activeSelectedRangeText,
    color: color,
    note_content: "",
  });

  await loadArticleNotes(state.currentArticle.id);
  window.getSelection()?.removeAllRanges();
}

export function openNoteDrawerFromSelection() {
  if (!state.activeSelectedRangeText || !state.currentArticle) return;
  const tooltip = document.getElementById("selection-tooltip");
  if (tooltip) tooltip.classList.add("hidden");

  state.activeEditingNoteId = null;
  document.getElementById("note-badge-status").textContent = "随笔草稿";
  document.getElementById("note-quote").textContent =
    `"${state.activeSelectedRangeText}"`;
  document.getElementById("note-text-input").value = "";
  document.getElementById("save-note-btn").textContent = "保存便签";
  document.getElementById("del-note-btn").classList.add("hidden");

  openDrawer("note");
}

export function askCompanionFromSelection() {
  const tooltip = document.getElementById("selection-tooltip");
  if (tooltip) tooltip.classList.add("hidden");

  let text = state.activeSelectedRangeText;
  if (!text) {
    const sel = window.getSelection();
    text = sel ? sel.toString().trim() : "";
  }
  if (!text && state.selectedSent) {
    text = state.selectedSent.text;
  }
  if (!text && state.activeSelectedSentId && state.currentArticle?.sentences) {
    const s = state.currentArticle.sentences.find((s) => s.id === state.activeSelectedSentId);
    if (s) text = s.text;
  }
  if (!text && state.currentArticle?.sentences?.length) {
    text = state.currentArticle.sentences[0].text;
  }

  if (window.CompanionDrawer) {
    window.CompanionDrawer.open({
      selectedText: text || "",
      articleTitle: state.currentArticle ? state.currentArticle.title : "",
      cefrLevel: state.currentArticle?.cefr_level || "B1",
    });
  } else {
    openDrawer("companion");
  }
}

export function openNoteDrawerForExisting(noteId) {
  const note = currentArticleNotes.find((n) => n.id === noteId);
  if (!note) return;

  state.activeEditingNoteId = note.id;
  state.activeSelectedRangeText = note.selected_text;
  state.activeSelectedSentId = note.sentence_id;

  document.getElementById("note-badge-status").textContent = "已保存便签";
  document.getElementById("note-quote").textContent = `"${note.selected_text}"`;
  document.getElementById("note-text-input").value = note.note_content || "";
  document.getElementById("save-note-btn").textContent = "更新便签";
  document.getElementById("del-note-btn").classList.remove("hidden");

  openDrawer("note");
}

export async function aiNoteAssist() {
  if (!state.activeSelectedRangeText || !state.currentArticle) return;
  const btn = document.getElementById("note-ai-btn");
  btn.textContent = "解析中…";
  btn.disabled = true;

  const sent = state.currentArticle.sentences?.find(
    (s) => s.id === state.activeSelectedSentId,
  );
  const sentText = sent ? sent.text : state.activeSelectedRangeText;

  try {
    const res = await fetchNoteAssist({
      sentence: sentText,
      selected_text: state.activeSelectedRangeText,
    });

    if (res._stub) {
      const statusEl =
        document.getElementById("d-def-status") ||
        document.getElementById("note-ai-status");
      if (statusEl)
        statusEl.textContent = "未配置 DEEPSEEK_API_KEY，AI 解析不可用";
      return;
    }

    let summary = res.summary_zh || "";
    if (res.key_points && res.key_points.length) {
      summary += "\n• " + res.key_points.join("\n• ");
    }
    document.getElementById("note-text-input").value = summary;
  } catch {
    notify("AI 速记解析失败，请检查网络配置", { kind: 'error' });
  } finally {
    btn.textContent = "AI 速记辅助";
    btn.disabled = false;
  }
}

export async function saveCurrentNote() {
  if (!state.activeSelectedRangeText || !state.currentArticle) return;
  const noteText = document.getElementById("note-text-input").value.trim();

  if (state.activeEditingNoteId) {
    await removeNote(state.activeEditingNoteId);
  }

  await saveArticleNote(state.currentArticle.id, {
    sentence_id: state.activeSelectedSentId || 1,
    selected_text: state.activeSelectedRangeText,
    color: "yellow",
    note_content: noteText,
  });

  document.getElementById("save-note-btn").textContent = "已保存";
  await loadArticleNotes(state.currentArticle.id);
  window.getSelection()?.removeAllRanges();
}

export async function deleteCurrentNote() {
  if (!state.activeEditingNoteId || !state.currentArticle) return;
  if (!confirm("确定删除此条随笔便签吗？")) return;
  await removeNote(state.activeEditingNoteId);
  closeDrawer();
  await loadArticleNotes(state.currentArticle.id);
}

export function playSelectedAudio() {
  if (!state.activeSelectedRangeText) return;
  playGermanAudio(state.activeSelectedRangeText);
  document.getElementById("selection-tooltip")?.classList.add("hidden");
}

export function downloadStudyGuide() {
  if (!state.currentArticle) return;
  window.location.href = `/api/articles/${state.currentArticle.id}/export-guide`;
}

// ── Satzbau & Felder-Modell Engine ──────────────────────────────────────────

export function renderSyntaxViewForSentence(sentId) {
  const sent = state.currentArticle?.sentences?.find((s) => s.id === sentId);
  if (!sent) return;
  state.selectedSent = sent;
  state.activeSelectedSentId = sent.id;
  state.activeSelectedRangeText = sent.text;

  const quoteEl = document.getElementById("syntax-sent-quote");
  if (quoteEl) quoteEl.textContent = sent.text;

  const typeBadge = document.getElementById("syntax-sent-type-badge");
  const tree = sent.clause_tree || {};
  if (typeBadge) {
    typeBadge.textContent = tree.label || "V2 主句";
  }

  const felderGrid = document.getElementById("syntax-felder-grid");
  if (felderGrid) {
    felderGrid.innerHTML = renderDetailedFelderGrid(sent.topology);
  }

  const treeContainer = document.getElementById("syntax-tree-container");
  if (treeContainer) {
    treeContainer.innerHTML = renderClauseTreeNode(sent.clause_tree, 0, sentId);
  }
}

export function openSyntaxDrawerForSentence(sentId) {
  renderSyntaxViewForSentence(sentId);

  // Grammatik-Radar (路线 C): 计算文章句法统计并联动异步持久化与渲染
  if (state.currentArticle?.sentences && state.currentArticle?.id) {
    const stats = computeArticleSyntaxStats(state.currentArticle.sentences);
    saveAndRenderSyntaxRadar(state.currentArticle.id, stats);
  }

  openDrawer("syntax");
}

export function openCompanionForSentence(sentId) {
  const sent = state.currentArticle?.sentences?.find((s) => s.id === sentId);
  if (!sent) return;
  state.selectedSent = sent;
  state.activeSelectedSentId = sent.id;
  state.activeSelectedRangeText = sent.text;

  if (window.CompanionDrawer) {
    window.CompanionDrawer.open({
      selectedText: sent.text,
      articleTitle: state.currentArticle?.title || "",
      cefrLevel: state.currentArticle?.cefr_level || "B1",
    });
  } else {
    openDrawer("companion");
  }
}

export function highlightClauseTokens(tokenIds) {
  document
    .querySelectorAll(".tok.clause-highlight")
    .forEach((el) => el.classList.remove("clause-highlight"));
  if (!tokenIds || !tokenIds.length) return;
  tokenIds.forEach((id) => {
    const el = document.getElementById("tok-" + id);
    if (el) el.classList.add("clause-highlight");
  });
}

export async function saveClauseAsGrammarCard(
  label,
  formula,
  textSnippet,
  sentId,
) {
  const sent = state.currentArticle?.sentences?.find((s) => s.id === sentId);
  if (!sent || !state.currentArticle) return;
  try {
    await saveGrammarCard({
      article_id: state.currentArticle.id,
      sentence_context: sent.text,
      grammar_name: label || "德语从句句法",
      cefr_level: "B1",
      explanation_zh: `【${label}】\n句式公式：${formula || "德语经典拓扑结构"}\n例句分析：${textSnippet}`,
      rule_formula: formula || "Satzbau",
    });
    refreshCardCounters();
    notify(`已将「${label}」沉淀至 Anki 语法卡盒！`, { kind: 'success' });
  } catch (err) {
    alert("保存语法卡失败");
  }
}

export async function saveAndRenderSyntaxRadar(articleId, stats) {
  if (!articleId || !stats) return;
  const svgEl = document.getElementById("grammar-radar-svg");
  const legendEl = document.getElementById("grammar-radar-stats");
  if (!svgEl) return;

  // 1. Fire-and-forget background save
  saveSyntaxStats({ article_id: Number(articleId), stats }).catch(() => {});

  // 2. Fetch corpus historical stats
  let hist = null;
  try {
    hist = await fetchSyntaxStats();
  } catch (e) {
    hist = null;
  }

  // 3. Render SVG
  svgEl.innerHTML = renderRadarSvg(stats, hist);

  // 4. Update legend
  if (legendEl) {
    const artCount = hist?.total_articles || 0;
    legendEl.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;padding:2px 0;">
        <span><span style="display:inline-block;width:10px;height:10px;background:var(--accent);margin-right:4px;border-radius:2px;opacity:0.6;"></span>当前文献 (句数: ${Number(stats.sent_count || 0)})</span>
        <span>${artCount > 0 ? `<span style="display:inline-block;width:10px;border-top:2px dashed var(--muted);margin-right:4px;vertical-align:middle;"></span>语料均值 (${Number(artCount)}篇)` : ''}</span>
      </div>
    `;
  }
}

if (typeof window !== "undefined") {
  window.deleteArticle = deleteArticle;
  if (typeof window.addEventListener === "function") {
    window.addEventListener("pagehide", _cancelReaderRetryTimer);
  }
}

