/* ================================================================
 * 教学工作台 · 客户端面板（Harness Web UI 插件，无 JSX）
 *
 * 页签：今日 / 备课 / 命题 / 学情（+ 页头刷新）
 * 结构：请求层 → 设计 token 与 CSS → 通用组件 → 各视图 → 注册
 * 兼容：宿主未就绪时显示「工作台未就绪」页，绝不白屏。
 * 主题：只用 --dsw-alias-* token（带浅色回退），明暗主题均可读。
 * 身份：包名 / client-modules 模块 id = dsh-edu-workbench。
 * ================================================================ */
window.__ModuleLoader__.load({
  /* 模块 id 必须等于完整包名：client-modules 按 graph row id（包名）校验注册 */
  id: 'dsh-edu-workbench',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useCallback } = React;
    /* 宿主服务句柄：apply 时填充，组件内惰性使用（缺失则降级） */
    const hosts = { uiWorkspace: undefined, remote: undefined };

    /* ---------------- 请求层 ---------------- */
    function appUrl(rel) {
      const path = String(rel || '').replace(/^\/+/, '');
      try {
        const base = typeof document !== 'undefined' ? String(document.baseURI || '') : '';
        if (/^https?:/.test(base) || base.indexOf('dsh-app://app/') === 0) return new URL(path, base).href;
      } catch (e) { /* ignore */ }
      return '/' + path;
    }
    const API = appUrl('edu-workbench/api');
    const errText = (e) => String((e && (e.message || e.code)) || e || '原因不明');

    async function getJSON(url) {
      const r = await fetch(url, { headers: { Accept: 'application/json' } });
      const v = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(v.reason || ('HTTP ' + r.status));
      return v;
    }
    async function postJSON(url, body) {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body || {}),
      });
      const v = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(v.reason || ('HTTP ' + r.status));
      return v;
    }

    /* ---------------- 设计 token 与 CSS ---------------- */
    const CSS = `
.edu-wb { --wb-gap: 12px; padding: 16px 20px; height: 100%; overflow-y: auto;
  color: var(--dsw-alias-text-primary, #1f2329);
  background: var(--dsw-alias-bg-page, #f7f8fa); box-sizing: border-box; }
.edu-wb * { box-sizing: border-box; }
.edu-wb-header { display: flex; align-items: center; gap: 10px; margin-bottom: var(--wb-gap); }
.edu-wb-header h1 { font-size: 16px; font-weight: 600; margin: 0; }
.edu-wb-classpick { font-size: 12px; padding: 4px 8px; border-radius: 8px; max-width: 210px;
  border: 1px solid var(--dsw-alias-border-secondary, rgba(31,35,41,.15));
  background: var(--dsw-alias-bg-primary, #fff); color: var(--dsw-alias-text-primary, #1f2329); }
.edu-wb-header .sub { font-size: 12px; color: var(--dsw-alias-text-tertiary, #8f959e); }
.edu-wb-tabs { display: flex; gap: 4px; margin-bottom: var(--wb-gap); }
.edu-wb-tabs button { border: none; background: transparent; padding: 6px 14px; border-radius: 8px;
  font-size: 13px; cursor: pointer; color: var(--dsw-alias-text-secondary, #4e5969); }
.edu-wb-tabs button.active { background: var(--dsw-alias-bg-brand, rgba(0,98,255,.1));
  color: var(--dsw-alias-text-brand, #0062ff); font-weight: 600; }
.edu-wb-card { background: var(--dsw-alias-bg-primary, #fff); border-radius: 12px;
  padding: 16px; margin-bottom: var(--wb-gap);
  border: 1px solid var(--dsw-alias-border-secondary, rgba(31,35,41,.08)); }
.edu-wb-card h2 { font-size: 14px; font-weight: 600; margin: 0 0 10px; }
.edu-wb-row { display: flex; gap: 10px; margin-bottom: 10px; }
.edu-wb-field { flex: 1; display: flex; flex-direction: column; gap: 4px; }
.edu-wb-field label { font-size: 12px; color: var(--dsw-alias-text-secondary, #4e5969); }
.edu-wb-field input, .edu-wb-field select, .edu-wb-field textarea {
  border: 1px solid var(--dsw-alias-border-secondary, rgba(31,35,41,.15)); border-radius: 8px;
  padding: 7px 10px; font-size: 13px; background: var(--dsw-alias-bg-primary, #fff);
  color: var(--dsw-alias-text-primary, #1f2329); outline: none; font-family: inherit; }
.edu-wb-field textarea { min-height: 110px; resize: vertical; }
.edu-wb-field input:focus, .edu-wb-field select:focus, .edu-wb-field textarea:focus {
  border-color: var(--dsw-alias-border-brand, #0062ff); }
.edu-wb-btn { border: none; border-radius: 8px; padding: 8px 18px; font-size: 13px; cursor: pointer;
  background: var(--dsw-alias-bg-brand-solid, #0062ff); color: #fff; font-weight: 500; }
.edu-wb-btn:disabled { opacity: .5; cursor: default; }
.edu-wb-btn.ghost { background: transparent; color: var(--dsw-alias-text-brand, #0062ff);
  border: 1px solid var(--dsw-alias-border-brand, rgba(0,98,255,.4)); }
.edu-wb-stat { display: flex; gap: 16px; }
.edu-wb-stat .item { flex: 1; background: var(--dsw-alias-bg-secondary, rgba(31,35,41,.03));
  border-radius: 10px; padding: 12px; }
.edu-wb-stat .num { font-size: 22px; font-weight: 700; }
.edu-wb-stat .lbl { font-size: 12px; color: var(--dsw-alias-text-tertiary, #8f959e); margin-top: 2px; }
.edu-wb-note { font-size: 12px; color: var(--dsw-alias-text-tertiary, #8f959e); line-height: 1.6; }
.edu-wb-toast { position: fixed; top: 16px; left: 50%; transform: translateX(-50%);
  background: var(--dsw-alias-bg-inverse, #1f2329); color: var(--dsw-alias-text-inverse, #fff);
  padding: 8px 16px; border-radius: 8px; font-size: 13px; z-index: 9999; max-width: 60%; }
.edu-wb-toast.err { background: #d93026; }
.edu-wb-empty { text-align: center; padding: 60px 20px; color: var(--dsw-alias-text-tertiary, #8f959e); }
.edu-wb-empty h2 { font-size: 15px; margin: 0 0 8px; color: var(--dsw-alias-text-secondary, #4e5969); }
.edu-wb-toolbar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 12px; }
.edu-wb-btn.sm { padding: 4px 12px; font-size: 12px; }
.edu-wb-btn.danger { background: transparent; color: #d93026; border: 1px solid rgba(217,48,38,.35); }
.edu-wb-btn.plain { background: var(--dsw-alias-bg-secondary, rgba(31,35,41,.05)); color: var(--dsw-alias-text-secondary, #4e5969); }
.edu-wb-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px; }
.edu-wb-cls { border: 1px solid var(--dsw-alias-border-secondary, rgba(31,35,41,.08)); border-radius: 10px;
  padding: 12px; cursor: pointer; background: var(--dsw-alias-bg-primary, #fff); }
.edu-wb-cls:hover { border-color: var(--dsw-alias-border-brand, rgba(0,98,255,.45)); }
.edu-wb-cls .name { font-size: 14px; font-weight: 600; margin-bottom: 4px; }
.edu-wb-cls .meta { font-size: 12px; color: var(--dsw-alias-text-tertiary, #8f959e); }
.edu-wb-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.edu-wb-table th { text-align: left; font-weight: 500; font-size: 12px; color: var(--dsw-alias-text-tertiary, #8f959e);
  padding: 6px 8px; border-bottom: 1px solid var(--dsw-alias-border-secondary, rgba(31,35,41,.08)); }
.edu-wb-table td { padding: 6px 8px; border-bottom: 1px solid var(--dsw-alias-border-secondary, rgba(31,35,41,.05)); }
.edu-wb-table input { width: 100%; border: 1px solid var(--dsw-alias-border-secondary, rgba(31,35,41,.15));
  border-radius: 6px; padding: 4px 6px; font-size: 12px; background: var(--dsw-alias-bg-primary, #fff);
  color: var(--dsw-alias-text-primary, #1f2329); }
.edu-wb-muted { font-size: 12px; color: var(--dsw-alias-text-tertiary, #8f959e); }
.edu-wb-tag { display: inline-block; font-size: 11px; padding: 1px 8px; border-radius: 999px;
  background: var(--dsw-alias-bg-brand, rgba(0,98,255,.1)); color: var(--dsw-alias-text-brand, #0062ff); }
.edu-quiz-date { font-size: 12px; padding: 3px 6px; border-radius: 6px; width: 124px;
  border: 1px solid var(--dsw-alias-border-secondary, rgba(31,35,41,.15));
  background: var(--dsw-alias-bg-primary, #fff); color: var(--dsw-alias-text-primary, #1f2329); }
/* 今日看板 */
.edu-today { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.edu-today-card { background: var(--dsw-alias-bg-primary, #fff); border: 1px solid var(--dsw-alias-border-secondary, rgba(31,35,41,.08));
  border-radius: 12px; padding: 14px 16px; }
.edu-today-card.wide { grid-column: 1 / -1; }
@media (max-width: 900px) { .edu-today { grid-template-columns: 1fr; } }
.edu-today-head { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; flex-wrap: wrap; }
.edu-today-head h2 { font-size: 14px; margin: 0; }
.edu-today-select { font-size: 12px; padding: 2px 6px; border-radius: 6px; max-width: 160px;
  border: 1px solid var(--dsw-alias-border-secondary, rgba(31,35,41,.15));
  background: var(--dsw-alias-bg-primary, #fff); color: var(--dsw-alias-text-primary, #1f2329); }
.edu-today-stats { display: flex; gap: 10px; flex-wrap: wrap; }
.edu-today-stat { flex: 1 1 88px; min-width: 88px; padding: 8px 10px; border-radius: 10px; background: rgba(31,35,41,.035); }
.edu-today-stat .num { font-size: 20px; font-weight: 600; line-height: 1.2; }
.edu-today-stat .lbl { font-size: 11px; color: var(--dsw-alias-text-tertiary, #8f959e); }
.edu-today-list { display: flex; flex-direction: column; gap: 6px; }
.edu-today-item { display: flex; align-items: center; gap: 8px; font-size: 13px; padding: 5px 8px; border-radius: 8px;
  background: rgba(31,35,41,.025); }
.edu-today-item.overdue { background: rgba(217,48,38,.07); }
.edu-today-item .t { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.edu-today-item .m { font-size: 11px; color: var(--dsw-alias-text-tertiary, #8f959e); flex: none; }
.edu-today-dist { display: flex; height: 8px; border-radius: 999px; overflow: hidden; background: rgba(143,149,158,.18); }
.edu-today-dist i { display: block; height: 100%; }
.edu-today-dist i.ok { background: #22a06b; }
.edu-today-dist i.warn { background: #f0a020; }
.edu-today-dist i.bad { background: #d93026; }
.edu-today-legend { display: flex; gap: 12px; font-size: 11px; margin-top: 6px; color: var(--dsw-alias-text-tertiary, #8f959e); }
.edu-today-empty { font-size: 12px; color: var(--dsw-alias-text-tertiary, #8f959e); padding: 6px 0; margin: 0; }
.edu-today-foot { margin-top: 10px; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
/* 任务 */
.edu-wb-field.edu-task-filter { flex: 0 0 auto; }
.edu-wb-field.edu-task-filter select { width: 148px; }
.edu-task-table td.edu-task-title-cell, .edu-task-table td.edu-task-desc { max-width: 260px; overflow: hidden;
  text-overflow: ellipsis; white-space: nowrap; }
.edu-task-flag { display: inline-block; font-size: 11px; line-height: 1.6; padding: 1px 7px; border-radius: 999px; margin-left: 6px; }
.edu-task-flag.overdue { background: rgba(217,48,38,.12); color: #c0261c; }
.edu-task-flag.soon { background: rgba(255,166,0,.16); color: #b06000; }
.edu-task-pri, .edu-task-status { display: inline-block; font-size: 11px; line-height: 1.6; padding: 1px 8px; border-radius: 999px; }
.edu-task-pri.high { background: rgba(217,48,38,.12); color: #c0261c; }
.edu-task-pri.medium { background: rgba(255,166,0,.16); color: #b06000; }
.edu-task-pri.low { background: rgba(143,149,158,.16); color: #5c636e; }
.edu-task-status.pending { background: rgba(143,149,158,.16); color: #5c636e; }
.edu-task-status.in_progress { background: rgba(255,166,0,.16); color: #b06000; }
.edu-task-status.completed { background: rgba(0,170,90,.14); color: #0a7a46; }
.edu-task-table tr.completed-row td { opacity: .6; }
.edu-task-table tr.completed-row .edu-task-title { text-decoration: line-through; }
.edu-task-table tr.overdue-row td:first-child { box-shadow: inset 3px 0 0 #d93026; }
.edu-task-table td.edu-task-due.overdue { color: #c0261c; font-weight: 600; }
.edu-task-table td.edu-task-due.soon { color: #b06000; font-weight: 600; }
/* 对话模板 */
.edu-tpl-list { display: flex; flex-direction: column; gap: 10px; margin-top: 6px; max-height: 52vh; overflow: auto; }
.edu-tpl-item { border: 1px solid var(--dsw-alias-border-secondary, rgba(31,35,41,.12)); border-radius: 8px; padding: 8px 10px; }
.edu-tpl-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.edu-tpl-head strong { font-size: 13px; }
.edu-tpl-body { margin: 6px 0 0; padding: 8px 10px; border-radius: 6px; font-size: 12px; line-height: 1.6;
  white-space: pre-wrap; word-break: break-all; background: rgba(31,35,41,.04);
  font-family: ui-monospace, Menlo, Consolas, monospace;
  color: var(--dsw-alias-text-primary, #1f2329); }
/* 列表筛选条（离堂条 / 请假共用） */
.edu-wb-field.edu-filter-field { flex: 0 0 auto; }
.edu-filter-bar { display: flex; align-items: center; gap: 6px; flex-wrap: nowrap; }
.edu-filter-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
.edu-filter-bar input.edu-filter-date { font-size: 12px; padding: 3px 6px; border-radius: 6px; width: 128px; flex: 0 0 auto;
  border: 1px solid var(--dsw-alias-border-secondary, rgba(31,35,41,.15));
  background: var(--dsw-alias-bg-primary, #fff); color: var(--dsw-alias-text-primary, #1f2329); }
.edu-filter-bar input.edu-filter-name { font-size: 12px; padding: 3px 8px; border-radius: 6px; width: 110px; flex: 0 0 auto;
  border: 1px solid var(--dsw-alias-border-secondary, rgba(31,35,41,.15));
  background: var(--dsw-alias-bg-primary, #fff); color: var(--dsw-alias-text-primary, #1f2329); }
.edu-filter-clear { border: none; background: none; padding: 0 2px; cursor: pointer; font-size: 12px; line-height: 1;
  color: var(--dsw-alias-text-tertiary, #8f959e); }
.edu-filter-chip { font-size: 11px; line-height: 1.6; padding: 2px 9px; border-radius: 999px; cursor: pointer;
  flex: 0 0 auto; white-space: nowrap;
  border: 1px solid var(--dsw-alias-border-secondary, rgba(31,35,41,.15)); background: transparent;
  color: var(--dsw-alias-text-primary, #1f2329); }
.edu-filter-chip.on { border-color: var(--dsw-alias-border-brand, #0062ff); color: var(--dsw-alias-text-brand, #0062ff);
  background: rgba(0,98,255,.08); font-weight: 600; }
@media (max-width: 720px) { .edu-filter-bar { flex-wrap: wrap; } }
.edu-exit-table td.edu-exit-cell { max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.edu-exit-tag { display: inline-block; font-size: 11px; padding: 1px 8px; border-radius: 999px; }
.edu-exit-tag.ok { background: rgba(0,170,90,.14); color: #0a7a46; }
.edu-exit-tag.warn { background: rgba(255,166,0,.16); color: #b06000; }
.edu-exit-tag.bad { background: rgba(217,48,38,.12); color: #c0261c; }
.edu-exit-levels { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 4px; }
.edu-exit-level { display: flex; align-items: center; gap: 6px; font-size: 13px; padding: 6px 12px;
  border-radius: 8px; cursor: pointer; border: 1px solid var(--dsw-alias-border-secondary, rgba(31,35,41,.14)); }
.edu-exit-level.on { border-color: var(--dsw-alias-border-brand, #0062ff); background: rgba(0,98,255,.08);
  color: var(--dsw-alias-text-brand, #0062ff); font-weight: 600; }
/* 提问器 */
.edu-quiz { display: grid; grid-template-columns: 3fr 2fr; gap: 12px; align-items: start; }
@media (max-width: 820px) { .edu-quiz { grid-template-columns: 1fr; } }
.edu-quiz-stage { display: flex; flex-direction: column; align-items: center; gap: 20px; padding: 30px 12px 16px; }
.edu-quiz-name { font-size: 46px; font-weight: 700; letter-spacing: 3px; text-align: center; line-height: 1.2;
  color: var(--dsw-alias-text-brand, #0062ff); }
.edu-quiz-sub { font-size: 12px; font-weight: 400; letter-spacing: 0; margin-top: 10px;
  color: var(--dsw-alias-text-tertiary, #8f959e); }
.edu-quiz-hint { color: var(--dsw-alias-text-tertiary, #8f959e); font-size: 13px; padding: 26px 0 6px; text-align: center; }
.edu-quiz-btn { font-size: 16px; padding: 12px 36px; border-radius: 10px; border: none; cursor: pointer;
  background: var(--dsw-alias-bg-brand, #0062ff); color: #fff; font-weight: 600; }
.edu-quiz-btn:disabled { opacity: .5; cursor: not-allowed; }
.edu-quiz-list { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; }
.edu-quiz-item { border: 1px solid var(--dsw-alias-border-secondary, rgba(31,35,41,.1)); border-radius: 8px; padding: 8px 10px; }
.edu-quiz-row { display: flex; justify-content: space-between; align-items: baseline; gap: 6px; font-size: 13px; }
.edu-quiz-remark { display: flex; align-items: center; gap: 8px; margin-top: 4px; font-size: 12px; }
.edu-quiz-remark > span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.edu-quiz-link { border: none; background: none; padding: 0; font-size: 12px; cursor: pointer;
  color: var(--dsw-alias-text-brand, #0062ff); }
.edu-quiz-link.danger { color: #d93026; }
.edu-quiz-edit { display: flex; gap: 6px; margin-top: 6px; }
.edu-quiz-edit input { flex: 1; min-width: 0; }
/* 功能入口配置 */
.edu-entry-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; margin-top: 10px; }
.edu-entry-item { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: 8px; cursor: pointer;
  border: 1px solid var(--dsw-alias-border-secondary, rgba(31,35,41,.12)); font-size: 13px; }
.edu-entry-item.off { opacity: .6; border-style: dashed; }
.edu-entry-item .edu-entry-name { flex: 1; }
.edu-entry-item .edu-entry-state { font-size: 11px; color: var(--dsw-alias-text-tertiary, #8f959e); }
/* 班级卡片：已归档 */
.edu-wb-cls.archived { opacity: .78; border-style: dashed; border-left: 3px solid rgba(143,149,158,.75);
  background: linear-gradient(180deg, rgba(143,149,158,.06), transparent 60%); position: relative; }
.edu-arch-badge { position: absolute; top: 8px; right: 8px; font-size: 11px; line-height: 1;
  padding: 3px 8px; border-radius: 999px; background: rgba(143,149,158,.18); color: #5c636e; font-weight: 600; }
/* 发起记录分页 */
.edu-rec-pager { display: flex; flex-wrap: wrap; gap: 8px; row-gap: 6px; align-items: center;
  justify-content: flex-end; margin-top: 10px; font-size: 12px; }
/* 材料数据字段 */
.edu-mat-row { display: flex; gap: 8px; align-items: center; }
.edu-mat-row input { flex: 1; min-width: 0; }
.edu-mat-ok { color: #0a7a46; }
.edu-mat-bad { color: #d93026; }
/* 请假 */
.edu-leave-thumb { width: 40px; height: 40px; object-fit: cover; border-radius: 4px; cursor: zoom-in;
  border: 1px solid var(--dsw-alias-border-secondary, rgba(31,35,41,.12)); vertical-align: middle; }
.edu-leave-photo { max-width: 80vw; max-height: 66vh; border-radius: 8px; margin-top: 8px; }
.edu-leave-tag { display: inline-block; font-size: 11px; padding: 1px 8px; border-radius: 999px; }
.edu-leave-tag.pending { background: rgba(255,166,0,.16); color: #b06000; }
.edu-leave-tag.done { background: rgba(0,170,90,.14); color: #0a7a46; }
/* 发起记录 */
.edu-wb-table.edu-rec td { vertical-align: top; }
.edu-rec-time { font-size: 12px; color: var(--dsw-alias-text-tertiary, #8f959e); white-space: nowrap;
  font-variant-numeric: tabular-nums; }
.edu-rec-sub { font-size: 12px; color: var(--dsw-alias-text-secondary, #4e5969); margin-top: 2px; }
.edu-rec-path { font-size: 11px; color: var(--dsw-alias-text-tertiary, #8f959e); margin-top: 2px; word-break: break-all; }
.edu-rec-ops { display: flex; gap: 6px; flex-wrap: wrap; }
.edu-rec-mats { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 4px; }
.edu-rec-mats-label { font-size: 11px; color: var(--dsw-alias-text-tertiary, #8f959e); }
.edu-rec-mat { font-size: 11px; line-height: 1.6; padding: 1px 8px; border-radius: 999px; cursor: pointer;
  border: 1px solid rgba(0,98,255,.45); background: rgba(0,98,255,.06); color: #0062ff;
  max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.edu-rec-mat:hover { background: rgba(0,98,255,.12); }
/* 备课·课堂素材多选 */
.edu-mat-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
@media (max-width: 720px) { .edu-mat-list { grid-template-columns: 1fr; } }
.edu-mat-item { display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-secondary, rgba(31,35,41,.12)); cursor: pointer; }
.edu-mat-item:has(input:checked) { border-color: rgba(0,98,255,.5); background: rgba(0,98,255,.05); }
.edu-mat-name { font-size: 13px; font-weight: 500; }
.edu-mat-tip { font-size: 11px; color: var(--dsw-alias-text-tertiary, #8f959e); line-height: 1.5; }
.edu-rec-empty { font-size: 12.5px; color: var(--dsw-alias-text-tertiary, #8f959e); padding: 10px 0 2px; }
/* 座位表 */
.edu-seat-board { display: flex; flex-direction: column; gap: 6px; padding: 12px 4px; align-items: center; }
.edu-podium { width: 180px; text-align: center; padding: 6px 0; border-radius: 6px; font-size: 12px; letter-spacing: 6px;
  background: var(--dsw-alias-bg-secondary, rgba(31,35,41,.06)); color: var(--dsw-alias-text-secondary, #4e5969); }
.edu-legend { display: flex; gap: 14px; font-size: 12px; color: var(--dsw-alias-text-tertiary, #8f959e); margin: 4px 0 2px; }
.edu-legend .dot { display: inline-block; width: 9px; height: 9px; border-radius: 3px; margin-right: 4px; vertical-align: -1px; }
.edu-legend .dot.male { background: #4c8bf5; }
.edu-legend .dot.female { background: #f06292; }
.edu-legend .dot.empty { background: transparent; border: 1px dashed var(--dsw-alias-border-secondary, rgba(31,35,41,.3)); }
.edu-seat-rows { display: flex; flex-direction: column; gap: 6px; }
.edu-seat-row { display: flex; align-items: center; gap: 6px; }
.edu-row-label { width: 48px; font-size: 12px; color: var(--dsw-alias-text-tertiary, #8f959e); text-align: right; flex: none; }
.edu-seat { width: 86px; height: 46px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-secondary, rgba(31,35,41,.12));
  background: var(--dsw-alias-bg-primary, #fff); display: flex; flex-direction: column; align-items: center; justify-content: center;
  font-size: 13px; cursor: pointer; user-select: none; flex: none; transition: border-color .12s, box-shadow .12s; }
.edu-seat .sid { font-size: 10px; color: var(--dsw-alias-text-tertiary, #8f959e); }
.edu-seat.female { background: rgba(240,98,146,.10); border-color: rgba(240,98,146,.35); }
.edu-seat.male { background: rgba(76,139,245,.08); border-color: rgba(76,139,245,.30); }
.edu-seat.empty { color: var(--dsw-alias-text-tertiary, #8f959e); border-style: dashed; background: transparent; }
.edu-seat.selected { border-color: var(--dsw-alias-border-brand, #0062ff); box-shadow: 0 0 0 2px rgba(0,98,255,.18); }
.edu-seat.aisle { margin-right: 24px; }
.edu-seat-hint { font-size: 12px; color: var(--dsw-alias-text-brand, #0062ff); text-align: center; }
/* 课程表 */
.edu-sch { border: 1px solid var(--dsw-alias-border-secondary, rgba(31,35,41,.1)); border-radius: 10px; overflow: hidden; }
.edu-sch-row { display: grid; grid-template-columns: 78px repeat(7, minmax(86px, 1fr)); }
.edu-sch-head { background: var(--dsw-alias-bg-secondary, rgba(31,35,41,.04)); font-size: 12px; color: var(--dsw-alias-text-secondary, #4e5969); }
.edu-sch-head div { padding: 6px 4px; text-align: center; border-left: 1px solid var(--dsw-alias-border-secondary, rgba(31,35,41,.08)); }
.edu-sch-head div:first-child { border-left: none; }
.edu-sch-cell { border-top: 1px solid var(--dsw-alias-border-secondary, rgba(31,35,41,.08)); border-left: 1px solid var(--dsw-alias-border-secondary, rgba(31,35,41,.08)); padding: 4px; min-height: 54px; font-size: 12px; cursor: pointer; }
.edu-sch-cell:first-child { border-left: none; }
.edu-sch-cell.today { background: var(--dsw-alias-bg-brand, rgba(0,98,255,.06)); }
.edu-sch-time { display: flex; flex-direction: column; justify-content: center; align-items: center; gap: 2px;
  color: var(--dsw-alias-text-tertiary, #8f959e); font-size: 11px; cursor: default; }
.edu-sch-time b { font-size: 12px; color: var(--dsw-alias-text-secondary, #4e5969); font-weight: 500; }
.edu-sch-item { border-radius: 6px; padding: 4px 6px; color: #fff; line-height: 1.45; }
.edu-sch-item .meta { opacity: .92; font-size: 11px; }
.edu-sch-item .rmk { opacity: .85; font-size: 11px; font-style: italic; }
.edu-sch-empty { color: var(--dsw-alias-text-tertiary, #8f959e); text-align: center; padding-top: 14px; }
.edu-backdrop { position: fixed; inset: 0; background: rgba(0,0,0,.38); display: flex; align-items: center; justify-content: center; z-index: 9998; }
.edu-modal { background: var(--dsw-alias-bg-primary, #fff); border-radius: 12px; padding: 16px 18px; width: 460px; max-width: 92vw;
  max-height: 82vh; overflow: auto; box-shadow: 0 12px 40px rgba(0,0,0,.22); }
.edu-modal h3 { font-size: 14px; margin: 0 0 12px; }
.edu-modal-foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; }
`;

    /* ---------------- 通用组件 ---------------- */
    function Toast({ msg, onDone }) {
      useEffect(() => { const t = setTimeout(onDone, 3200); return () => clearTimeout(t); }, [msg.key, onDone]);
      return h('div', { className: 'edu-wb-toast' + (msg.err ? ' err' : ''), key: msg.key }, msg.text);
    }

    function Field({ label, children, className }) {
      return h('div', { className: 'edu-wb-field' + (className ? ' ' + className : '') }, h('label', null, label), children);
    }

    /* 筛选快捷按钮（离堂条 / 请假共用） */
    function filterChip(label, on, onClick) {
      return h('button', {
        key: 'chip-' + label,
        className: 'edu-filter-chip' + (on ? ' on' : ''),
        onClick,
      }, label);
    }

    /* ---------------- 对话模板（任务 / 离堂条 / 请假共用） ---------------- */

    /** 复制到剪贴板：clipboard API 失败时退回 execCommand（需 focus + 选中） */
    async function copyToClipboard(text) {
      try {
        window.focus();
        if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch (e) { /* 落到降级方案 */ }
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '0';
        ta.style.left = '0';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        ta.setSelectionRange(0, text.length);
        const ok = !!(document.execCommand && document.execCommand('copy'));
        document.body.removeChild(ta);
        return ok;
      } catch (e) { return false; }
    }

    /** 复制失败兜底：选中模板正文，用户按 Ctrl+C 即可 */
    function selectTemplateText(key) {
      try {
        const pre = document.querySelector('.edu-tpl-body[data-tpl-key="' + key + '"]');
        if (!pre) return;
        const range = document.createRange();
        range.selectNodeContents(pre);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      } catch (e) { /* 忽略 */ }
    }

    /** 对话模板弹窗：items = [{ key, title, text }] */
    function TemplateModal({ items, note, onClose, onToast }) {
      const copy = async (t) => {
        const ok = await copyToClipboard(t.text);
        if (ok) onToast('已复制「' + t.title + '」模板，去对话框粘贴即可');
        else {
          selectTemplateText(t.key);
          onToast('复制没成功：模板正文已选中，按 Ctrl+C 复制', true);
        }
      };
      return h('div', { className: 'edu-backdrop', onClick: onClose },
        h('div', {
          className: 'edu-modal',
          style: { width: '620px', maxWidth: '92vw' },
          onClick: (e) => e.stopPropagation(),
        },
        h('h3', null, '对话模板'),
        h('p', { className: 'edu-wb-note' }, note),
        h('div', { className: 'edu-tpl-list' },
          items.map((t) => h('div', { className: 'edu-tpl-item', key: t.key },
            h('div', { className: 'edu-tpl-head' },
              h('strong', null, t.title),
              h('button', { className: 'edu-wb-btn sm plain', onClick: () => copy(t) }, '复制')),
            h('pre', { className: 'edu-tpl-body', 'data-tpl-key': t.key }, t.text)))),
        h('div', { className: 'edu-modal-foot' },
          h('button', { className: 'edu-wb-btn sm plain', onClick: onClose }, '关闭')),
        ));
    }

    /* 材料数据：备课 / 命题 / 学情三处共用的参考文档文件夹输入（变更后自动校验） */
    function MaterialField({ value, onChange }) {
      const [state, setState] = useState({ kind: 'idle' });
      const [pickerHint, setPickerHint] = useState('');

      useEffect(() => {
        const p = String(value || '').trim();
        if (!p) { setState({ kind: 'empty' }); return undefined; }
        let alive = true;
        const timer = setTimeout(async () => {
          setState({ kind: 'checking' });
          try {
            const r = await postJSON(API + '/materials/check', { path: p });
            if (!alive) return;
            setState(r.ok
              ? { kind: 'ok', count: r.fileCount || 0 }
              : { kind: 'bad', why: r.reason || '路径不可用' });
          } catch (e) { if (alive) setState({ kind: 'bad', why: errText(e) }); }
        }, 450);
        return () => { alive = false; clearTimeout(timer); };
      }, [value]);

      const pick = async () => {
        const w = hosts.uiWorkspace;
        if (!w || typeof w.pickDirectory !== 'function') {
          setPickerHint('当前环境不支持文件夹选择，请直接粘贴路径');
          return;
        }
        try {
          const p = await w.pickDirectory();
          if (p) { onChange(p); setPickerHint(''); }
        } catch (e) {
          setPickerHint('打开文件夹选择器失败：' + errText(e));
        }
      };

      let hint = null;
      if (state.kind === 'checking') hint = h('span', { className: 'edu-wb-muted' }, '正在校验目录…');
      else if (state.kind === 'ok') hint = h('span', { className: 'edu-mat-ok' }, '✓ 已找到 ' + state.count + ' 个可读文档');
      else if (state.kind === 'bad') hint = h('span', { className: 'edu-mat-bad' }, '✗ ' + state.why);
      else if (pickerHint) hint = h('span', { className: 'edu-wb-muted' }, pickerHint);

      return h('div', { className: 'edu-wb-field' },
        h('label', null, '材料数据（参考文档文件夹）'),
        h('div', { className: 'edu-mat-row' },
          h('input', {
            value: value || '',
            onChange: (e) => onChange(e.target.value),
            placeholder: '选择或粘贴文件夹路径，如 D:/教学资料/七年级语文',
          }),
          h('button', { className: 'edu-wb-btn sm plain', type: 'button', onClick: pick }, '选择文件夹…'),
        ),
        h('p', { className: 'edu-wb-note', style: { marginTop: '4px' } },
          '你存放参考文档的文件夹（课件、教材扫描、学情表等）。AI 只读取作为依据，不会往里写；产物仍输出到本记录目录。可留空。'),
        hint ? h('p', { className: 'edu-wb-note', style: { marginTop: '2px' } }, hint) : null,
      );
    }

    function useSubmit() {
      const [busy, setBusy] = useState(false);
      const [msg, setMsg] = useState(null);
      const run = useCallback(async (fn) => {
        setBusy(true);
        try { const r = await fn(); setMsg({ key: Date.now(), text: r }); }
        catch (e) { setMsg({ key: Date.now(), text: errText(e), err: true }); }
        finally { setBusy(false); }
      }, []);
      return { busy, msg, run, clear: () => setMsg(null) };
    }

    /* ---------------- 今日看板 ---------------- */
    /* 看板块按「设置 → 功能入口」的 hiddenTabs 显示：对应页签被隐藏，这里对应的看板也不出现 */
    const TODAY_PRI_LABELS = { high: '高', medium: '中', low: '低' };

    function TodayView({ status, ui, onGoTab, onRefresh, classId, classes }) {
      const [data, setData] = useState(null);
      const [err, setErr] = useState('');
      const [loading, setLoading] = useState(false);

      const hidden = (ui && ui.hiddenTabs) || [];
      const show = (id) => !hidden.includes(id);

      const load = useCallback(async (cid) => {
        setLoading(true);
        try {
          const r = await getJSON(API + '/today' + (cid ? '?classId=' + encodeURIComponent(cid) : ''));
          setData(r.today || null);
          setErr('');
        } catch (e) { setErr(errText(e)); }
        finally { setLoading(false); }
      }, []);
      useEffect(() => { load(classId); }, [classId, load]);

      if (!data) {
        return h('div', { className: 'edu-wb-empty' },
          h('p', null, err ? '今日看板加载失败：' + err : '正在汇总今日数据…'),
          h('button', { className: 'edu-wb-btn ghost', onClick: () => load(classId) }, '重试'));
      }

      const d = data;
      const stat = (num, label) => h('div', { className: 'edu-today-stat', key: 'st-' + label },
        h('div', { className: 'num' }, String(num ?? 0)),
        h('div', { className: 'lbl' }, label));
      const goBtn = (target, label) => h('button', {
        className: 'edu-wb-btn sm plain',
        onClick: () => { if (typeof onGoTab === 'function') onGoTab(target); },
      }, label);

      /* 顶部概览：日期 + 与当前可见模块对应的数字 */
      const overviewStats = [];
      if (show('tasks')) overviewStats.push(stat(d.tasks.open, '未完成待办'));
      if (show('leaves')) overviewStats.push(stat(d.leaves.today, '今日在假'));
      if (show('exit')) overviewStats.push(stat(d.exits.count, '今日离堂条'));
      if (show('quiz')) overviewStats.push(stat(d.quiz.count, '今日提问'));
      overviewStats.push(stat(d.classes.total, '班级'));
      overviewStats.push(stat(d.classes.students, d.scope && d.scope.className ? '本班学生' : '学生'));

      const overview = h('div', { className: 'edu-today-card wide', key: 'ov' },
        h('div', { className: 'edu-today-head' },
          h('h2', null, '今日'),
          h('span', { className: 'edu-wb-muted' }, d.date + ' ' + d.weekdayName),
          h('div', { style: { flex: 1 } }),
          h('button', {
            className: 'edu-wb-btn sm plain',
            onClick: () => { load(classId); if (typeof onRefresh === 'function') onRefresh(); },
          }, loading ? '刷新中…' : '刷新')),
        h('div', { className: 'edu-today-stats' }, overviewStats),
        h('p', { className: 'edu-wb-note', style: { marginTop: '10px' } },
          '工作区：' + (d.root || '—') + '｜教学目录：' + (d.teaching.courses ?? 0) + ' 个课次文件夹 / '
          + (d.teaching.files ?? 0) + ' 个散置文件'),
      );

      /* 待办任务 */
      const taskCard = !show('tasks') ? null : h('div', { className: 'edu-today-card', key: 'task' },
        h('div', { className: 'edu-today-head' },
          h('h2', null, '待办任务'),
          h('span', { className: 'edu-wb-muted' },
            '未完成 ' + d.tasks.open + (d.tasks.overdue ? ' · 逾期 ' + d.tasks.overdue : '')
            + (d.tasks.dueToday ? ' · 今天到期 ' + d.tasks.dueToday : '')),
          h('div', { style: { flex: 1 } }),
          goBtn('tasks', '去任务')),
        !d.tasks.top.length
          ? h('p', { className: 'edu-today-empty' }, '没有待办任务，今天可以专注备课。')
          : h('div', { className: 'edu-today-list' },
            d.tasks.top.map((t) => h('div', {
              className: 'edu-today-item' + (t.overdue ? ' overdue' : ''),
              key: t.id,
            },
            h('span', { className: 't', title: t.title }, t.title),
            h('span', { className: 'm' }, (TODAY_PRI_LABELS[t.priority] || '中')),
            h('span', { className: 'm' }, t.dueDate ? (t.overdue ? '逾期 ' + t.dueDate : t.dueDate) : '无截止')))),
        h('div', { className: 'edu-today-foot' },
          h('span', { className: 'edu-wb-muted' },
            d.tasks.dueSoon ? '3 天内到期 ' + d.tasks.dueSoon + ' 条' : '暂无临近截止'),
          h('span', { className: 'edu-wb-muted' }, d.tasks.doneToday ? '今天已完成 ' + d.tasks.doneToday + ' 条' : '')),
      );

      /* 今日课程 */
      const scheduleCard = !show('schedule') ? null : h('div', { className: 'edu-today-card', key: 'sch' },
        h('div', { className: 'edu-today-head' },
          h('h2', null, '今日课程'),
          d.schedule ? h('span', { className: 'edu-wb-muted' }, d.schedule.className) : null,
          h('div', { style: { flex: 1 } }),
          goBtn('schedule', '去课程表')),
        !d.schedule
          ? h('p', { className: 'edu-today-empty' }, '还没有班级，先到「班级」页建班。')
          : (!d.schedule.items.length
            ? h('p', { className: 'edu-today-empty' }, d.weekdayName + ' 没有课，可以安排批改或备课。')
            : h('div', { className: 'edu-today-list' },
              d.schedule.items.map((it) => h('div', { className: 'edu-today-item', key: it.period + '-' + it.subject },
                h('span', { className: 'm', style: { width: '54px', flex: 'none' } }, '第 ' + it.period + ' 节'),
                h('span', { className: 'm', style: { width: '78px', flex: 'none' } }, (it.start || '') + (it.end ? '-' + it.end : '')),
                h('span', { className: 't' }, it.subject || '—'),
                it.room ? h('span', { className: 'm' }, it.room) : null)))),
        d.schedule && d.schedule.remark ? h('p', { className: 'edu-wb-note', style: { marginTop: '8px' } }, d.schedule.remark) : null,
      );

      /* 请假 */
      const leaveCard = !show('leaves') ? null : h('div', { className: 'edu-today-card', key: 'lv' },
        h('div', { className: 'edu-today-head' },
          h('h2', null, '请假'),
          d.scope && d.scope.className ? h('span', { className: 'edu-wb-muted' }, d.scope.className) : null,
          h('span', { className: 'edu-wb-muted' },
            '今天在假 ' + d.leaves.today + ' 人' + (d.leaves.pendingReturn ? ' · 超期未销假 ' + d.leaves.pendingReturn : '')),
          h('div', { style: { flex: 1 } }),
          goBtn('leaves', '去请假')),
        !d.leaves.items.length
          ? h('p', { className: 'edu-today-empty' },
            d.leaves.pendingReturn
              ? '今天没有在假的学生，但有 ' + d.leaves.pendingReturn + ' 条请假已过结束日期还没销假，记得让学生回来后点「销假」。'
              : '今天没人请假，全员到齐。')
          : h('div', { className: 'edu-today-list' },
            d.leaves.items.map((r) => h('div', { className: 'edu-today-item', key: r.className + r.studentName },
              h('span', { className: 't' }, r.studentName),
              h('span', { className: 'm' }, r.className),
              h('span', { className: 'm' }, r.startDate === r.endDate ? r.startDate : r.startDate + '~' + r.endDate),
              h('span', { className: 'm' }, r.status)))),
        d.leaves.items.length ? null : h('div', { className: 'edu-today-foot' },
          h('button', { className: 'edu-wb-btn sm plain', onClick: () => { if (typeof onGoTab === 'function') onGoTab('leaves'); } }, '登记请假')),
      );

      /* 离堂条 */
      const totalExit = d.exits.count || 1;
      const seg = (n, cls) => (n ? h('i', { style: { width: (n / totalExit * 100) + '%' }, className: cls }) : null);
      const exitCard = !show('exit') ? null : h('div', { className: 'edu-today-card', key: 'ex' },
        h('div', { className: 'edu-today-head' },
          h('h2', null, '离堂条'),
          d.scope && d.scope.className ? h('span', { className: 'edu-wb-muted' }, d.scope.className) : null,
          h('span', { className: 'edu-wb-muted' }, '今天 ' + d.exits.count + ' 条'),
          h('div', { style: { flex: 1 } }),
          goBtn('exit', '去离堂条')),
        !d.exits.count
          ? h('p', { className: 'edu-today-empty' }, '今天还没有离堂条，下课前可以收一轮。')
          : [
            h('div', { className: 'edu-today-dist', key: 'dist' },
              seg(d.exits.levels['懂了'], 'ok'),
              seg(d.exits.levels['有一点模糊'], 'warn'),
              seg(d.exits.levels['需要帮助'], 'bad')),
            h('div', { className: 'edu-today-legend', key: 'lg' },
              h('span', null, '懂了 ' + d.exits.levels['懂了']),
              h('span', null, '有一点模糊 ' + d.exits.levels['有一点模糊']),
              h('span', null, '需要帮助 ' + d.exits.levels['需要帮助'])),
            d.exits.help.length
              ? h('div', { className: 'edu-today-list', style: { marginTop: '8px' }, key: 'help' },
                d.exits.help.map((h2) => h('div', { className: 'edu-today-item overdue', key: h2.className + h2.studentName },
                  h('span', { className: 't' }, h2.studentName + (h2.unclearText ? '：' + h2.unclearText : '（未写具体困惑）')))))
              : h('p', { className: 'edu-wb-note', style: { marginTop: '8px' }, key: 'allgood' }, '没有需要帮助的学生，节奏不错。'),
          ],
      );

      /* 提问器 */
      const quizCard = !show('quiz') ? null : h('div', { className: 'edu-today-card', key: 'qz' },
        h('div', { className: 'edu-today-head' },
          h('h2', null, '提问器'),
          d.scope && d.scope.className ? h('span', { className: 'edu-wb-muted' }, d.scope.className) : null,
          h('span', { className: 'edu-wb-muted' }, '今天已抽 ' + d.quiz.count + ' 次'),
          h('div', { style: { flex: 1 } }),
          goBtn('quiz', '去提问')),
        d.quiz.last
          ? h('div', { className: 'edu-today-list' },
            h('div', { className: 'edu-today-item' },
              h('span', { className: 't' }, '最近抽中：' + d.quiz.last.studentName),
              h('span', { className: 'm' }, d.quiz.last.className)))
          : h('p', { className: 'edu-today-empty' }, '今天还没抽人，可以在课上随机点一位。'),
      );

      /* 教学推进：按模块逐项受 hiddenTabs 控制 */
      const HANDOFF_META = { lesson: ['备课', 'lesson'], exam: ['命题', 'exam'], analysis: ['学情', 'analysis'] };
      const visibleHandoffs = (d.handoff || []).filter((x) => show(x.module));
      const handoffCard = !visibleHandoffs.length ? null : h('div', { className: 'edu-today-card', key: 'hf' },
        h('div', { className: 'edu-today-head' },
          h('h2', null, '教学推进'),
          h('span', { className: 'edu-wb-muted' }, '近 7 天发起记录'),
          h('div', { style: { flex: 1 } })),
        h('div', { className: 'edu-today-list' },
          visibleHandoffs.map((x) => {
            const meta = HANDOFF_META[x.module] || [x.module, 'today'];
            return h('div', { className: 'edu-today-item', key: x.module },
              h('span', { className: 'm', style: { width: '42px', flex: 'none' } }, meta[0]),
              h('span', { className: 't', title: x.latest ? x.latest.title : '' },
                x.latest ? x.latest.title : '还没有发起过'),
              h('span', { className: 'm' }, '近 7 天 ' + x.week + ' 次'),
              h('button', { className: 'edu-wb-btn sm plain', onClick: () => { if (typeof onGoTab === 'function') onGoTab(meta[1]); } }, '去发起'));
          })),
      );

      const cards = [overview, taskCard, scheduleCard, leaveCard, exitCard, quizCard, handoffCard].filter(Boolean);

      return [
        h('div', { className: 'edu-today', key: 'grid' }, cards),
        err ? h('p', { key: 'err', className: 'edu-wb-note', style: { color: '#d93026' } }, err) : null,
      ];
    }

    /* ---------------- 任务 ---------------- */
    const TASK_PRIORITIES = [['high', '高'], ['medium', '中'], ['low', '低']];
    const TASK_STATUS_LABELS = [['pending', '待处理'], ['in_progress', '进行中'], ['completed', '已完成']];
    const taskLabel = (pairs, key) => ((pairs.find((p) => p[0] === key) || pairs[0])[1]);

    /* 对话模板：复制到对话框即由 edu_tasks 自动执行 */
    const TASK_TEMPLATES = [
      {
        key: 'create',
        title: '新建任务',
        text: '【新建任务】\n标题：整理下周集体备课资料\n优先级：高\n截止：2026-12-05\n描述：汇总各组教案与课件，统一放到教研组共享盘',
      },
      {
        key: 'update',
        title: '修改任务',
        text: '【修改任务】\n标题：整理下周集体备课资料\n优先级：中\n状态：进行中\n截止：2026-12-08',
      },
      {
        key: 'complete',
        title: '完成任务',
        text: '【完成任务】\n标题：整理下周集体备课资料',
      },
      {
        key: 'delete',
        title: '删除任务',
        text: '【删除任务】\n标题：整理下周集体备课资料',
      },
      {
        key: 'list',
        title: '查询任务',
        text: '【查询任务】\n范围：未完成',
      },
    ];

    /** 已逾期：有截止日期、未完成，且截止日早于今天。 */
    function taskOverdue(t) {
      if (!t.dueDate || t.status === 'completed') return false;
      return t.dueDate < localToday();
    }

    /** 即将到期：未完成、未逾期，且距截止 0~3 天。 */
    function taskDueSoon(t) {
      if (!t.dueDate || t.status === 'completed' || taskOverdue(t)) return false;
      const day = 24 * 60 * 60 * 1000;
      const diff = Math.round((new Date(t.dueDate + 'T00:00:00') - new Date(localToday() + 'T00:00:00')) / day);
      return diff >= 0 && diff <= 3;
    }

    function TasksView() {
      const [tasks, setTasks] = useState(null);
      const [statusFilter, setStatusFilter] = useState('');
      const [priorityFilter, setPriorityFilter] = useState('');
      const [draft, setDraft] = useState(null);
      const [saving, setSaving] = useState(false);
      const [err, setErr] = useState('');
      const [toast, setToast] = useState(null);
      const [tplOpen, setTplOpen] = useState(false);

      const say = (text, isErr) => setToast({ key: Date.now(), text, err: !!isErr });

      const load = useCallback(async () => {
        try {
          const r = await getJSON(API + '/tasks');
          setTasks(r.tasks || []);
          setErr('');
        } catch (e) { setTasks([]); setErr(errText(e)); }
      }, []);
      useEffect(() => { load(); }, [load]);

      const list = (tasks || []).filter((t) =>
        (!statusFilter || t.status === statusFilter)
        && (!priorityFilter || t.priority === priorityFilter));
      const total = list.length;
      const openCount = (tasks || []).filter((t) => t.status !== 'completed').length;

      const openCreate = () => setDraft({
        id: '', title: '', priority: 'medium', status: 'pending', dueDate: '', description: '',
      });
      const openEdit = (t) => setDraft({
        id: t.id, title: t.title, priority: t.priority, status: t.status,
        dueDate: t.dueDate || '', description: t.description || '',
      });

      const save = async () => {
        if (!draft) return;
        if (!String(draft.title || '').trim()) { say('请输入任务标题', true); return; }
        setSaving(true);
        try {
          const isEdit = !!draft.id;
          const r = await postJSON(API + '/tasks/save', {
            id: draft.id || undefined,
            title: draft.title,
            priority: draft.priority,
            status: draft.status,
            dueDate: draft.dueDate,
            description: draft.description,
          });
          setTasks(r.tasks || []);
          setDraft(null);
          say(isEdit ? '更新成功' : '添加成功');
        } catch (e) { say(errText(e), true); }
        finally { setSaving(false); }
      };

      const complete = async (t) => {
        try {
          const r = await postJSON(API + '/tasks/complete', { id: t.id });
          setTasks(r.tasks || []);
          say('任务已完成');
        } catch (e) { say(errText(e), true); }
      };

      const remove = async (t) => {
        const ok = typeof window === 'undefined' || !window.confirm
          ? true
          : window.confirm('确定删除该任务吗？' + (t.title ? '（' + t.title + '）' : ''));
        if (!ok) return;
        try {
          await postJSON(API + '/tasks/delete', { ids: [t.id] });
          await load();
          say('删除成功');
        } catch (e) { say(errText(e), true); }
      };

      const rowOf = (t) => {
        const overdue = taskOverdue(t);
        const soon = taskDueSoon(t);
        const cls = t.status === 'completed' ? 'completed-row' : (overdue ? 'overdue-row' : (soon ? 'due-soon-row' : ''));
        return h('tr', { key: t.id, className: cls || undefined },
          h('td', { className: 'edu-task-title-cell', title: t.title },
            h('span', { className: 'edu-task-title' }, t.title),
            overdue
              ? h('span', { className: 'edu-task-flag overdue' }, '已逾期')
              : (soon ? h('span', { className: 'edu-task-flag soon' }, '即将到期') : null)),
          h('td', { style: { width: '84px' } },
            h('span', { className: 'edu-task-pri ' + t.priority }, taskLabel(TASK_PRIORITIES, t.priority))),
          h('td', { style: { width: '92px' } },
            h('span', { className: 'edu-task-status ' + t.status }, taskLabel(TASK_STATUS_LABELS, t.status))),
          h('td', {
            style: { width: '108px' },
            className: 'edu-task-due' + (overdue ? ' overdue' : (soon ? ' soon' : '')),
          }, t.dueDate || h('span', { className: 'edu-wb-muted' }, '—')),
          h('td', { className: 'edu-task-desc', title: t.description || '' },
            t.description || h('span', { className: 'edu-wb-muted' }, '—')),
          h('td', { style: { width: '146px' } },
            h('div', { className: 'edu-rec-ops' },
              t.status !== 'completed'
                ? h('button', { className: 'edu-wb-btn sm plain', onClick: () => complete(t) }, '完成')
                : null,
              h('button', { className: 'edu-wb-btn sm plain', onClick: () => openEdit(t) }, '编辑'),
              h('button', { className: 'edu-wb-btn sm danger', onClick: () => remove(t) }, '删除'))),
        );
      };

      const head = h('div', { className: 'edu-wb-card', key: 'head' },
        h('div', { style: { display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' } },
          h(Field, { label: '状态', className: 'edu-task-filter' },
            h('select', {
              value: statusFilter,
              onChange: (e) => setStatusFilter(e.target.value),
            },
            h('option', { value: '' }, '全部状态'),
            TASK_STATUS_LABELS.map(([k, label]) => h('option', { key: k, value: k }, label)))),
          h(Field, { label: '优先级', className: 'edu-task-filter' },
            h('select', {
              value: priorityFilter,
              onChange: (e) => setPriorityFilter(e.target.value),
            },
            h('option', { value: '' }, '全部优先级'),
            TASK_PRIORITIES.map(([k, label]) => h('option', { key: k, value: k }, label)))),
          h('div', { style: { flex: 1 } }),
          h('button', {
            key: 'tpl',
            className: 'edu-wb-btn sm plain',
            title: '复制对话模板，在对话框里发出去即可自动建 / 改 / 完成 / 删除任务',
            onClick: () => setTplOpen(true),
          }, '对话模板'),
          h('button', { key: 'c', className: 'edu-wb-btn sm', onClick: openCreate }, '添加任务')),
        h('p', { className: 'edu-wb-note', style: { marginTop: '10px' } },
          '个人待办：可设优先级、状态与截止日期。距截止 3 天内标「即将到期」、过了截止日标「已逾期」，点「完成」一键收尾。'),
        h('p', { className: 'edu-wb-note', style: { marginTop: '4px' } },
          '也可以在对话里直接发模板（点右上「对话模板」复制）：写清标题、优先级、截止日期，AI 会自动建 / 改 / 完成 / 删除任务，不用回到面板。'),
      );

      let tableBody;
      if (tasks === null) tableBody = h('p', { className: 'edu-wb-muted' }, '加载中…');
      else if (!total) tableBody = h('p', { className: 'edu-rec-empty' },
        (tasks.length ? '没有符合筛选条件的任务，换成「全部状态 / 全部优先级」再看看。' : '还没有任务，点右上「添加任务」新建第一条。'));
      else tableBody = h('table', { className: 'edu-wb-table edu-task-table' },
        h('thead', null, h('tr', null,
          h('th', null, '任务标题'),
          h('th', { style: { width: '84px' } }, '优先级'),
          h('th', { style: { width: '92px' } }, '状态'),
          h('th', { style: { width: '108px' } }, '截止日期'),
          h('th', null, '任务描述'),
          h('th', { style: { width: '146px' } }, '操作'))),
        h('tbody', null, list.map(rowOf)));

      const table = h('div', { className: 'edu-wb-card', key: 'table' },
        h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '10px', flexWrap: 'wrap' } },
          h('h2', { style: { margin: 0 } }, '任务列表'),
          h('span', { className: 'edu-wb-muted' },
            '共 ' + total + ' 条' + (statusFilter || priorityFilter ? '（已筛选）' : '') + ' · 未完成 ' + openCount + ' 条')),
        err ? h('p', { className: 'edu-wb-note', style: { color: '#d93026' } }, err) : null,
        tableBody,
      );

      const modal = draft ? h('div', { className: 'edu-backdrop', onClick: () => setDraft(null) },
        h('div', { className: 'edu-modal', onClick: (e) => e.stopPropagation() },
          h('h3', null, draft.id ? '编辑任务' : '添加任务'),
          h('div', { className: 'edu-wb-field' },
            h('label', null, '任务标题（必填）'),
            h('input', {
              value: draft.title,
              placeholder: '请输入任务标题',
              autoFocus: true,
              onChange: (e) => setDraft({ ...draft, title: e.target.value }),
            })),
          h('div', { className: 'edu-wb-row' },
            h(Field, { label: '优先级' },
              h('select', {
                value: draft.priority,
                onChange: (e) => setDraft({ ...draft, priority: e.target.value }),
              },
              TASK_PRIORITIES.map(([k, label]) => h('option', { key: k, value: k }, label)))),
            h(Field, { label: '状态' },
              h('select', {
                value: draft.status,
                onChange: (e) => setDraft({ ...draft, status: e.target.value }),
              },
              TASK_STATUS_LABELS.map(([k, label]) => h('option', { key: k, value: k }, label))))),
          h('div', { className: 'edu-wb-row' },
            h(Field, { label: '截止日期' },
              h('input', {
                type: 'date',
                value: draft.dueDate,
                onChange: (e) => setDraft({ ...draft, dueDate: e.target.value }),
              }))),
          h('div', { className: 'edu-wb-field' },
            h('label', null, '任务描述'),
            h('textarea', {
              rows: 3,
              value: draft.description,
              placeholder: '请输入任务描述',
              onChange: (e) => setDraft({ ...draft, description: e.target.value }),
            })),
          h('div', { className: 'edu-modal-foot' },
            h('button', { className: 'edu-wb-btn sm plain', onClick: () => setDraft(null) }, '取消'),
            h('button', { className: 'edu-wb-btn sm', disabled: saving, onClick: save }, saving ? '保存中…' : '确定')),
        )) : null;

      const tplModal = tplOpen
        ? h(TemplateModal, {
          key: 'tpl',
          items: TASK_TEMPLATES,
          note: '复制后发到对话框，把「标题」和日期换成真实内容即可，AI 会调用任务工具自动执行；不确定标题时先发「查询任务」看看清单。',
          onClose: () => setTplOpen(false),
          onToast: say,
        })
        : null;

      return [
        head,
        table,
        modal,
        tplModal,
        toast ? h(Toast, { key: 'toast', msg: toast, onDone: () => setToast(null) }) : null,
      ];
    }

    /* ---------------- 班级管理 ---------------- */
    const KIND_STEPS = {
      '幼儿园': ['小班', '中班', '大班'],
      '小学': ['一年级', '二年级', '三年级', '四年级', '五年级', '六年级'],
      '初中': ['一年级', '二年级', '三年级'],
      '高中': ['一年级', '二年级', '三年级'],
    };
    const KIND_OPTIONS = ['幼儿园', '小学', '初中', '高中'];
    function schoolYearNow() {
      const d = new Date();
      return d.getMonth() >= 8 ? d.getFullYear() : d.getFullYear() - 1;
    }
    /** 与服务端一致的命名预览：类型 + 年级 + (班级号) + 班。 */
    function classNamePreview(kind, enrollYear, classNo) {
      const steps = KIND_STEPS[kind];
      const no = String(classNo || '').trim().replace(/[()（）\s]/g, '').replace(/班$/, '');
      if (!steps || !/^\d{4}$/.test(String(enrollYear || '').trim()) || !no) return '';
      const off = schoolYearNow() - Number(enrollYear);
      const grade = off < 0 ? steps[0] : (off >= steps.length ? '已毕业' : steps[off]);
      return kind + grade + '(' + no + ')班';
    }
    function StudentRow({ stu, onSave, onRemove, busy }) {
      const [editing, setEditing] = useState(false);
      const blank = { no: '', name: '', sex: '', birthDate: '', guardian: '', phone: '', note: '' };
      const pick = (s) => ({ no: s.no || '', name: s.name || '', sex: s.sex || '', birthDate: s.birthDate || '', guardian: s.guardian || '', phone: s.phone || '', note: s.note || '' });
      const [draft, setDraft] = useState(() => pick(stu));
      useEffect(() => { setDraft(pick(stu)); }, [stu.id, stu.no, stu.name, stu.sex, stu.birthDate, stu.guardian, stu.phone, stu.note]);
      const cell = (key, w) => editing
        ? h('td', { style: w ? { width: w } : undefined }, h('input', { value: draft[key], onChange: (e) => setDraft({ ...draft, [key]: e.target.value }) }))
        : h('td', null, stu[key] || h('span', { className: 'edu-wb-muted' }, '—'));
      return h('tr', null,
        cell('no', '90px'),
        h('td', null, editing
          ? h('input', { value: draft.name, onChange: (e) => setDraft({ ...draft, name: e.target.value }) })
          : h('strong', null, stu.name)),
        cell('sex', '60px'),
        cell('birthDate', '110px'),
        cell('guardian', '90px'),
        cell('phone', '120px'),
        cell('note'),
        h('td', { style: { whiteSpace: 'nowrap', width: '110px' } },
          editing
            ? [
              h('button', { key: 's', className: 'edu-wb-btn sm', disabled: busy, onClick: () => onSave(stu.id, draft, () => setEditing(false)) }, '保存'),
              h('button', { key: 'c', className: 'edu-wb-btn sm plain', style: { marginLeft: '6px' }, onClick: () => setEditing(false) }, '取消'),
            ]
            : [
              h('button', { key: 'e', className: 'edu-wb-btn sm plain', onClick: () => setEditing(true) }, '编辑'),
              h('button', { key: 'd', className: 'edu-wb-btn sm danger', style: { marginLeft: '6px' }, disabled: busy, onClick: () => onRemove(stu.id) }, '删除'),
            ]),
      );
    }

    function ClassView() {
      const [classes, setClasses] = useState([]);
      const [loaded, setLoaded] = useState(false);
      const [err, setErr] = useState('');
      const [cur, setCur] = useState(null);
      const [roster, setRoster] = useState([]);
      const [showCreate, setShowCreate] = useState(false);
      const emptyForm = () => ({ kind: '小学', enrollYear: String(new Date().getFullYear()), classNo: '', note: '' });
      const [form, setForm] = useState(emptyForm);
      const [newStu, setNewStu] = useState({ no: '', name: '', sex: '', birthDate: '', guardian: '', phone: '', note: '' });
      const [importOpen, setImportOpen] = useState(false);
      const [editCls, setEditCls] = useState(false);
      const [csvText, setCsvText] = useState('');
      const { busy, msg, run, clear } = useSubmit();
      const loadClasses = useCallback(async () => {
        try { const r = await getJSON(API + '/classes'); setClasses(r.classes || []); setErr(''); }
        catch (e) { setErr(errText(e)); }
        finally { setLoaded(true); }
      }, []);
      const loadRoster = useCallback(async (id) => {
        try { const r = await getJSON(API + '/classes/roster?id=' + encodeURIComponent(id)); setCur(r.class); setRoster(r.students || []); }
        catch (e) { setErr(errText(e)); }
      }, []);
      useEffect(() => { loadClasses(); }, [loadClasses]);

      const createClass = () => run(async () => {
        if (!String(form.enrollYear || '').trim().match(/^\d{4}$/)) throw new Error('入学年份需为 4 位数字');
        if (!String(form.classNo || '').trim()) throw new Error('请填写班级号');
        await postJSON(API + '/classes/create', form);
        setShowCreate(false); setForm(emptyForm());
        await loadClasses();
        return '班级已创建：' + classNamePreview(form.kind, form.enrollYear, form.classNo);
      });

      const addStudent = () => run(async () => {
        if (!newStu.name.trim()) throw new Error('请填写学生姓名');
        await postJSON(API + '/classes/students/add', { classId: cur.id, ...newStu });
        setNewStu({ no: '', name: '', sex: '', birthDate: '', guardian: '', phone: '', note: '' });
        await loadRoster(cur.id); await loadClasses();
        return '学生已添加';
      });

      const saveStudent = (id, patch, done) => run(async () => {
        await postJSON(API + '/classes/students/update', { id, ...patch });
        await loadRoster(cur.id); done();
        return '已保存';
      });

      const removeStudent = (id) => run(async () => {
        await postJSON(API + '/classes/students/remove', { id });
        await loadRoster(cur.id); await loadClasses();
        return '已删除';
      });

      const importCsv = () => run(async () => {
        if (!csvText.trim()) throw new Error('请粘贴 CSV 内容或选择文件');
        const r = await postJSON(API + '/classes/import', cur ? { classId: cur.id, csv: csvText } : { ...form, csv: csvText });
        setImportOpen(false); setCsvText('');
        if (cur) await loadRoster(cur.id); else await loadClasses();
        return '导入 ' + (r.added || 0) + ' 人' + (cur ? '' : '（已新建班级）');
      });

      const saveClass = () => run(async () => {
        await postJSON(API + '/classes/update', {
          id: cur.id, kind: cur.kind, enrollYear: cur.enrollYear, classNo: cur.classNo, note: cur.note,
        });
        setEditCls(false);
        await loadRoster(cur.id); await loadClasses();
        return '班级信息已保存：' + classNamePreview(cur.kind, cur.enrollYear, cur.classNo);
      });

      const toggleArchive = async () => {
        if (!cur) return;
        const next = !cur.archived;
        if (next) {
          const ok = typeof window === 'undefined' || !window.confirm
            ? true
            : window.confirm('归档后「' + cur.name + '」不再出现在座位 / 课程表 / 请假等模块的班级下拉里，名单与历史记录都保留。确定归档吗？');
          if (!ok) return;
        }
        run(async () => {
          await postJSON(API + '/classes/archive', { id: cur.id, archived: next });
          await loadRoster(cur.id);
          await loadClasses();
          return next ? '班级已归档：' + cur.name : '班级已恢复：' + cur.name;
        });
      };

      const exportCsv = async () => {
        try {
          const r = await fetch(API + '/classes/export?id=' + encodeURIComponent(cur.id));
          if (!r.ok) throw new Error('HTTP ' + r.status);
          const blob = new Blob([await r.text()], { type: 'text/csv;charset=utf-8' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = (cur.name || '班级') + '-学生名单.csv';
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        } catch (e) { setErr(errText(e)); }
      };

      const onFile = (e) => {
        const f = e.target.files && e.target.files[0];
        if (!f) return;
        const reader = new FileReader();
        reader.onload = () => setCsvText(String(reader.result || ''));
        reader.readAsText(f, 'utf-8');
      };

      const toast = msg ? h(Toast, { msg, onDone: clear }) : null;

      /* --- 班级详情 --- */
      if (cur) {
        return h('div', null,
          h('div', { className: 'edu-wb-card' },
            h('div', { className: 'edu-wb-toolbar' },
              h('button', { className: 'edu-wb-btn sm plain', onClick: () => { setCur(null); setRoster([]); loadClasses(); } }, '← 返回班级'),
              h('span', { className: 'edu-wb-tag' }, cur.name),
              cur.archived ? h('span', { className: 'edu-wb-tag', style: { background: 'rgba(143,149,158,.16)', color: '#5c636e' } }, '已归档') : null,
              cur.kind ? h('span', { className: 'edu-wb-muted' }, cur.kind) : null,
              cur.enrollYear ? h('span', { className: 'edu-wb-muted' }, '· 入学 ' + cur.enrollYear) : null,
              cur.classNo ? h('span', { className: 'edu-wb-muted' }, '· ' + cur.classNo + '班') : null,
              cur.note ? h('span', { className: 'edu-wb-muted' }, '· ' + cur.note) : null,
              h('span', { className: 'edu-wb-muted' }, roster.length + ' 人'),
              h('span', { style: { flex: 1 } }),
              h('button', { className: 'edu-wb-btn sm plain', onClick: () => setEditCls(!editCls) }, editCls ? '收起编辑' : '编辑班级'),
              h('button', {
                className: 'edu-wb-btn sm plain',
                disabled: busy,
                title: cur.archived ? '恢复到各模块的班级下拉' : '归档后不再出现在各模块的班级下拉（名单与记录保留）',
                onClick: toggleArchive,
              }, cur.archived ? '恢复班级' : '归档班级'),
              h('button', { className: 'edu-wb-btn sm plain', onClick: () => setImportOpen(!importOpen) }, '导入 CSV'),
              h('button', { className: 'edu-wb-btn sm plain', onClick: exportCsv }, '导出 CSV'),
            ),
            editCls ? h('div', { style: { marginBottom: '12px' } },
              h('div', { className: 'edu-wb-row' },
                h(Field, { label: '类型' }, h('select', { value: cur.kind || '小学', onChange: (e) => setCur({ ...cur, kind: e.target.value }) },
                  KIND_OPTIONS.map((k) => h('option', { key: k, value: k }, k)))),
                h(Field, { label: '入学年份（4 位）' }, h('input', { value: cur.enrollYear || '', maxLength: 4, onChange: (e) => setCur({ ...cur, enrollYear: e.target.value.replace(/\D/g, '').slice(0, 4) }) })),
                h(Field, { label: '班级' }, h('input', { value: cur.classNo || '', onChange: (e) => setCur({ ...cur, classNo: e.target.value }) })),
                h(Field, { label: '备注' }, h('input', { value: cur.note || '', onChange: (e) => setCur({ ...cur, note: e.target.value }) })),
              ),
              h('p', { className: 'edu-wb-muted' }, '保存后名称：' + (classNamePreview(cur.kind, cur.enrollYear, cur.classNo) || '（填写完整后自动生成）')),
              h('button', { className: 'edu-wb-btn sm', disabled: busy, onClick: saveClass }, '保存班级信息')) : null,
            importOpen ? h('div', { style: { marginBottom: '12px' } },
              h('div', { className: 'edu-wb-field' },
                h('label', null, '粘贴 CSV（含表头：学号,姓名,性别,出生日期,家长姓名,联系电话,备注；也可只放一列姓名）'),
                h('textarea', { value: csvText, onChange: (e) => setCsvText(e.target.value), placeholder: '学号,姓名,性别,出生日期,家长姓名,联系电话,备注\n01,张三,男,2019-03-05,张伟,13800000001,\n02,李四,女,2019-07-12,李强,13800000002,' })),
              h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', marginTop: '8px' } },
                h('input', { type: 'file', accept: '.csv,.txt', onChange: onFile }),
                h('button', { className: 'edu-wb-btn sm', disabled: busy, onClick: importCsv }, '导入到本班'),
                h('button', { className: 'edu-wb-btn sm plain', onClick: () => { setImportOpen(false); setCsvText(''); } }, '取消')),
            ) : null,
            h('table', { className: 'edu-wb-table' },
              h('thead', null, h('tr', null,
                h('th', null, '学号'), h('th', null, '姓名'), h('th', null, '性别'),
                h('th', null, '出生日期'), h('th', null, '家长姓名'), h('th', null, '联系电话'),
                h('th', null, '备注'), h('th', null, '操作'))),
              h('tbody', null,
                roster.length
                  ? roster.map((s) => h(StudentRow, { key: s.id, stu: s, busy, onSave: saveStudent, onRemove: removeStudent }))
                  : h('tr', null, h('td', { colSpan: 8, className: 'edu-wb-muted', style: { textAlign: 'center', padding: '18px' } }, '名单为空：添加学生或导入 CSV'))),
            ),
          ),
          h('div', { className: 'edu-wb-card' },
            h('h2', null, '添加学生'),
            h('div', { className: 'edu-wb-row' },
              h(Field, { label: '学号' }, h('input', { value: newStu.no, onChange: (e) => setNewStu({ ...newStu, no: e.target.value }) })),
              h(Field, { label: '姓名（必填）' }, h('input', { value: newStu.name, onChange: (e) => setNewStu({ ...newStu, name: e.target.value }) })),
              h(Field, { label: '性别' }, h('input', { value: newStu.sex, onChange: (e) => setNewStu({ ...newStu, sex: e.target.value }) })),
              h(Field, { label: '出生日期' }, h('input', { type: 'date', value: newStu.birthDate, onChange: (e) => setNewStu({ ...newStu, birthDate: e.target.value }) })),
            ),
            h('div', { className: 'edu-wb-row' },
              h(Field, { label: '家长姓名' }, h('input', { value: newStu.guardian, onChange: (e) => setNewStu({ ...newStu, guardian: e.target.value }) })),
              h(Field, { label: '联系电话' }, h('input', { value: newStu.phone, onChange: (e) => setNewStu({ ...newStu, phone: e.target.value }), placeholder: '如 13800000000' })),
              h(Field, { label: '备注' }, h('input', { value: newStu.note, onChange: (e) => setNewStu({ ...newStu, note: e.target.value }) })),
            ),
            h('button', { className: 'edu-wb-btn', disabled: busy, onClick: addStudent }, busy ? '保存中…' : '添加')),
          err ? h('div', { className: 'edu-wb-card' }, h('p', { className: 'edu-wb-note', style: { color: '#d93026' } }, err)) : null,
          toast,
        );
      }

      /* --- 班级列表 --- */
      return h('div', null,
        h('div', { className: 'edu-wb-card' },
          h('div', { className: 'edu-wb-toolbar' },
            h('h2', { style: { margin: 0 } }, '班级'),
            h('span', { className: 'edu-wb-muted' }, classes.length + ' 个班级'
              + (classes.filter((c) => c.archived).length ? '（已归档 ' + classes.filter((c) => c.archived).length + ' 个）' : '')),
            h('span', { style: { flex: 1 } }),
            h('button', { className: 'edu-wb-btn sm plain', onClick: () => setImportOpen(!importOpen) }, '导入 CSV 建班'),
            h('button', { className: 'edu-wb-btn sm', onClick: () => setShowCreate(!showCreate) }, '新建班级'),
          ),
          showCreate ? h('div', { style: { margin: '12px 0' } },
            h('div', { className: 'edu-wb-row' },
              h(Field, { label: '类型' }, h('select', { value: form.kind, onChange: (e) => setForm({ ...form, kind: e.target.value }) },
                KIND_OPTIONS.map((k) => h('option', { key: k, value: k }, k)))),
              h(Field, { label: '入学年份（4 位）' }, h('input', { value: form.enrollYear, maxLength: 4, onChange: (e) => setForm({ ...form, enrollYear: e.target.value.replace(/\D/g, '').slice(0, 4) }), placeholder: '如 2026' })),
              h(Field, { label: '班级' }, h('input', { value: form.classNo, onChange: (e) => setForm({ ...form, classNo: e.target.value }), placeholder: '如 13' })),
              h(Field, { label: '备注' }, h('input', { value: form.note, onChange: (e) => setForm({ ...form, note: e.target.value }), placeholder: '可选' })),
            ),
            h('p', { className: 'edu-wb-muted' }, '班级名称：' + (classNamePreview(form.kind, form.enrollYear, form.classNo) || '（填写完整后自动生成）')),
            h('button', { className: 'edu-wb-btn sm', disabled: busy, onClick: createClass }, '创建')) : null,
          importOpen ? h('div', { style: { margin: '12px 0' } },
            h('div', { className: 'edu-wb-row' },
              h(Field, { label: '类型' }, h('select', { value: form.kind, onChange: (e) => setForm({ ...form, kind: e.target.value }) },
                KIND_OPTIONS.map((k) => h('option', { key: k, value: k }, k)))),
              h(Field, { label: '入学年份（4 位）' }, h('input', { value: form.enrollYear, maxLength: 4, onChange: (e) => setForm({ ...form, enrollYear: e.target.value.replace(/\D/g, '').slice(0, 4) }) })),
              h(Field, { label: '班级' }, h('input', { value: form.classNo, onChange: (e) => setForm({ ...form, classNo: e.target.value }), placeholder: '如 13' })),
            ),
            h('p', { className: 'edu-wb-muted' }, '将新建：' + (classNamePreview(form.kind, form.enrollYear, form.classNo) || '（填写完整后自动生成）')),
            h('div', { className: 'edu-wb-field' },
              h('label', null, 'CSV（含表头：学号,姓名,性别,出生日期,家长姓名,联系电话,备注；也可只放一列姓名）'),
              h('textarea', { value: csvText, onChange: (e) => setCsvText(e.target.value) })),
            h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', marginTop: '8px' } },
              h('input', { type: 'file', accept: '.csv,.txt', onChange: onFile }),
              h('button', { className: 'edu-wb-btn sm', disabled: busy, onClick: importCsv }, '导入并建班'),
              h('button', { className: 'edu-wb-btn sm plain', onClick: () => { setImportOpen(false); setCsvText(''); } }, '取消'))) : null,
          !loaded ? h('p', { className: 'edu-wb-muted' }, '加载中…')
            : classes.length
              ? h('div', { className: 'edu-wb-grid' },
                classes.map((c) => h('div', {
                  key: c.id,
                  className: 'edu-wb-cls' + (c.archived ? ' archived' : ''),
                  onClick: () => loadRoster(c.id),
                },
                  c.archived ? h('div', { className: 'edu-arch-badge' }, '已归档') : null,
                  h('div', { className: 'name' }, c.name),
                  h('div', { className: 'meta' }, [c.kind, c.enrollYear ? '入学 ' + c.enrollYear : '', c.classNo ? c.classNo + '班' : ''].filter(Boolean).join(' · ') || '未填类型年份'),
                  c.note ? h('div', { className: 'meta' }, c.note) : null,
                  h('div', { className: 'meta' }, c.studentCount + ' 名学生'
                    + (c.archived ? ' · 已归档' + (c.archivedAt ? '于 ' + String(c.archivedAt).slice(0, 10) : '') : '')))))
              : h('p', { className: 'edu-wb-muted' }, '还没有班级：点「新建班级」或用 CSV 导入建班。'),
        ),
        err ? h('div', { className: 'edu-wb-card' }, h('p', { className: 'edu-wb-note', style: { color: '#d93026' } }, err)) : null,
        toast,
      );
    }

    /* ---------------- 座位表 ---------------- */
    /* 每两列后留一个大间隔（最后一列不留） */
    function seatAisle(col, columns) {
      return (col + 1) % 2 === 0 && col < columns - 1;
    }
    function emptyGrid(columns, rows) {
      return Array.from({ length: rows }, () => new Array(columns).fill(null));
    }
    function gridFromLayout(layout, students, columns, rows) {
      const byId = new Map(students.map((s) => [s.id, s]));
      const grid = emptyGrid(columns, rows);
      for (const it of layout) {
        const s = byId.get(it.studentId);
        if (!s || it.row >= rows || it.col >= columns) continue;
        grid[it.row][it.col] = s;
      }
      return grid;
    }
    function flattenGrid(grid) {
      const out = [];
      for (const row of grid) for (const s of row) if (s) out.push(s);
      return out;
    }
    function packGrid(list, columns, rows) {
      const grid = emptyGrid(columns, rows);
      list.forEach((s, i) => {
        const r = Math.floor(i / columns);
        if (r < rows) grid[r][i % columns] = s;
      });
      return grid;
    }
    function sortedStudents(list) {
      return list.slice().sort((a, b) => String(a.no || '').localeCompare(String(b.no || ''), 'zh-Hans-CN', { numeric: true })
        || String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN'));
    }

    function SeatView({ classId, classes }) {
      const [columns, setColumns] = useState(4);
      const [targetRows, setTargetRows] = useState(8);
      const [grid, setGrid] = useState([]);
      const [students, setStudents] = useState([]);
      const [selected, setSelected] = useState(null);
      const [loading, setLoading] = useState(false);
      const [err, setErr] = useState('');
      const { busy, msg, run, clear } = useSubmit();

      const load = useCallback(async (id) => {
        if (!id) return;
        setLoading(true);
        try {
          const r = await getJSON(API + '/seats?classId=' + encodeURIComponent(id));
          const cols = r.columns || 4;
          const rows = r.targetRows || 8;
          const stu = r.students || [];
          const layout = r.layout || [];
          setColumns(cols); setTargetRows(rows); setStudents(stu); setSelected(null);
          setGrid(layout.length
            ? gridFromLayout(layout, stu, cols, rows)
            : packGrid(sortedStudents(stu), cols, rows));
          setErr('');
        } catch (e) { setErr(errText(e)); }
        finally { setLoading(false); }
      }, []);

      useEffect(() => { if (classId) load(classId); }, [classId, load]);

      const setCols = (v) => {
        const n = Math.min(10, Math.max(3, Number(v) || 3));
        setColumns(n);
        setGrid((g) => packGrid(flattenGrid(g), n, targetRows));
        setSelected(null);
      };
      const setRows = (v) => {
        const n = Math.min(15, Math.max(1, Number(v) || 1));
        setTargetRows(n);
        setGrid((g) => packGrid(flattenGrid(g), columns, n));
        setSelected(null);
      };
      const shuffle = () => {
        const list = flattenGrid(grid);
        for (let i = list.length - 1; i > 0; i -= 1) {
          const j = Math.floor(Math.random() * (i + 1));
          [list[i], list[j]] = [list[j], list[i]];
        }
        setGrid(packGrid(list, columns, targetRows));
        setSelected(null);
      };
      const restore = () => {
        setGrid(packGrid(sortedStudents(students), columns, targetRows));
        setSelected(null);
      };
      const clickSeat = (row, col) => {
        if (!selected) { setSelected({ row, col }); return; }
        if (selected.row === row && selected.col === col) { setSelected(null); return; }
        setGrid((g) => {
          const next = g.map((r) => r.slice());
          const a = next[selected.row][selected.col];
          next[selected.row][selected.col] = next[row][col];
          next[row][col] = a;
          return next;
        });
        setSelected(null);
      };
      const save = () => run(async () => {
        const layout = [];
        grid.forEach((row, r) => row.forEach((s, c) => { if (s) layout.push({ studentId: s.id, row: r, col: c }); }));
        const r = await postJSON(API + '/seats/save', { classId, columns, targetRows, layout });
        return '座位已保存（' + (r.placed || 0) + ' 人）';
      });

      const placed = flattenGrid(grid).length;
      const unplaced = Math.max(0, students.length - placed);
      const curClass = classes.find((c) => c.id === classId);

      const seatCell = (s, r, c) => h('div', {
        key: c,
        className: 'edu-seat'
          + (s ? '' : ' empty')
          + (s && s.sex === '女' ? ' female' : s ? ' male' : '')
          + (seatAisle(c, columns) ? ' aisle' : '')
          + (selected && selected.row === r && selected.col === c ? ' selected' : ''),
        onClick: () => clickSeat(r, c),
        title: s ? (s.no ? s.no + ' ' : '') + s.name : '空位',
      },
      s ? h('div', { key: 'n' }, s.name) : h('div', { key: 'e' }, '空'),
      s ? h('div', { key: 'i', className: 'sid' }, s.no || '') : null);

      const seatRows = grid.map((row, r) => h('div', { className: 'edu-seat-row', key: r },
        h('div', { className: 'edu-row-label' }, '第' + (r + 1) + '排'),
        row.map((s, c) => seatCell(s, r, c))));

      const legend = h('div', { className: 'edu-legend' },
        h('span', null, h('span', { className: 'dot male' }), '男'),
        h('span', null, h('span', { className: 'dot female' }), '女'),
        h('span', null, h('span', { className: 'dot empty' }), '空位'));

      const hint = selected
        ? h('div', { className: 'edu-seat-hint' }, '已选座位，点另一个座位交换（再点自己取消）')
        : null;

      const board = h('div', { className: 'edu-seat-board' },
        h('div', { className: 'edu-podium' }, '讲 台'),
        legend,
        hint,
        h('div', { className: 'edu-seat-rows' }, seatRows));

      return h('div', null,
        h('div', { className: 'edu-wb-card' },
          h('div', { className: 'edu-wb-toolbar' },
            h('h2', { style: { margin: 0 } }, '座位表'),
            h('span', { className: 'edu-wb-muted' },
              (classes.find((c) => c.id === classId) || {}).name || '暂无班级，请先在「班级」页新建'),
            h('span', { style: { flex: 1 } }),
            h('span', { className: 'edu-wb-muted' }, '列数'),
            h('input', { type: 'number', min: 3, max: 10, value: columns, onChange: (e) => setCols(e.target.value), style: { width: '62px' } }),
            h('span', { className: 'edu-wb-muted' }, '行数'),
            h('input', { type: 'number', min: 1, max: 15, value: targetRows, onChange: (e) => setRows(e.target.value), style: { width: '62px' } }),
            h('button', { className: 'edu-wb-btn sm plain', onClick: shuffle }, '随机排座'),
            h('button', { className: 'edu-wb-btn sm plain', onClick: restore }, '恢复默认'),
            h('button', { className: 'edu-wb-btn sm', disabled: busy || !classId, onClick: save }, busy ? '保存中…' : '保存座位'),
          ),
          h('p', { className: 'edu-wb-muted' },
            (curClass ? curClass.name + '｜' : '') + '共 ' + students.length + ' 名学生，已排 ' + placed + ' 人'
            + (unplaced ? '，' + unplaced + ' 人未排（可点「恢复默认」按学号重排）' : '')),
          loading ? h('p', { className: 'edu-wb-muted' }, '加载中…')
            : !classes.length ? h('p', { className: 'edu-wb-muted' }, '先建班级并录入学生后，这里可以排座位。')
              : !students.length ? h('p', { className: 'edu-wb-muted' }, '该班暂无学生，请先在「班级」页录入学生。')
                : board,
        ),
        err ? h('div', { className: 'edu-wb-card' }, h('p', { className: 'edu-wb-note', style: { color: '#d93026' } }, err)) : null,
        msg ? h(Toast, { msg, onDone: clear }) : null,
      );
    }

    /* ---------------- 课程表 ---------------- */
    const WEEK = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
    function todayIndex() {
      const d = new Date().getDay();
      return d === 0 ? 6 : d - 1;
    }

    function ScheduleView({ classId, classes }) {
      const [config, setConfig] = useState({ morning: 4, afternoon: 3, remark: '', times: [] });
      const [items, setItems] = useState([]);
      const [edit, setEdit] = useState(null);
      const [noon, setNoon] = useState(null);
      const [remarkOpen, setRemarkOpen] = useState(false);
      const [remarkDraft, setRemarkDraft] = useState('');
      const [timesOpen, setTimesOpen] = useState(false);
      const [timesDraft, setTimesDraft] = useState([]);
      const [err, setErr] = useState('');
      const [loading, setLoading] = useState(false);
      const { busy, msg, run, clear } = useSubmit();
      const today = todayIndex();

      const load = useCallback(async (id) => {
        if (!id) return;
        setLoading(true);
        try {
          const r = await getJSON(API + '/schedule?classId=' + encodeURIComponent(id));
          setConfig(r.config || { morning: 4, afternoon: 3, remark: '', times: [] });
          setItems(r.items || []);
          setErr('');
        } catch (e) { setErr(errText(e)); }
        finally { setLoading(false); }
      }, []);

      useEffect(() => { if (classId) load(classId); }, [classId, load]);

      const itemAt = (day, period) => items.find((it) => it.weekDay === day && it.period === period);
      const timeAt = (period) => (config.times || []).find((t) => Number(t.period) === Number(period)) || {};
      const timeText = (period) => { const t = timeAt(period); return t.start && t.end ? t.start + '-' + t.end : ''; };

      const persistConfig = (patch) => run(async () => {
        await postJSON(API + '/schedule/config', { classId, ...config, ...patch });
        await load(classId);
        return '已保存';
      });

      const openCell = (day, period) => {
        const it = itemAt(day, period);
        setEdit(it
          ? { ...it }
          : { id: null, weekDay: day, period, subject: '', teacher: '', room: '', color: '#409eff', remark: '' });
      };

      const saveItem = () => run(async () => {
        if (!edit) return '没有可保存的课程';
        if (!String(edit.subject || '').trim()) throw new Error('请填写科目');
        await postJSON(API + '/schedule/item/save', { classId, ...edit });
        setEdit(null);
        await load(classId);
        return '课程已保存';
      });

      const removeItem = () => run(async () => {
        if (!edit || !edit.id) return '没有可删除的课程';
        await postJSON(API + '/schedule/item/delete', { id: edit.id });
        setEdit(null);
        await load(classId);
        return '课程已删除';
      });

      const openNoon = (day) => {
        const it = itemAt(day, 0);
        setNoon({ weekDay: day, remark: it ? it.remark : '' });
      };
      const saveNoon = () => run(async () => {
        if (!noon) return '未选择';
        await postJSON(API + '/schedule/item/save', { classId, weekDay: noon.weekDay, period: 0, subject: '午休', remark: noon.remark });
        setNoon(null);
        await load(classId);
        return '午休备注已保存';
      });

      const openTimes = () => {
        setTimesDraft((config.times || []).map((t) => ({ ...t })));
        setTimesOpen(true);
      };
      const saveTimes = () => {
        setTimesOpen(false);
        persistConfig({ times: timesDraft });
      };

      const curClass = classes.find((c) => c.id === classId);

      const rows = [];
      for (let p = 1; p <= config.morning; p += 1) rows.push({ period: p, label: '第' + p + '节' });
      rows.push({ period: 0, label: '午休', noon: true });
      for (let p = config.morning + 1; p <= config.morning + config.afternoon; p += 1) rows.push({ period: p, label: '第' + p + '节' });

      const headRow = h('div', { className: 'edu-sch-row edu-sch-head' },
        h('div', null, '时间'),
        WEEK.map((w, i) => h('div', { key: w, style: i === today ? { color: 'var(--dsw-alias-text-brand, #0062ff)', fontWeight: 600 } : undefined },
          w + (i === today ? '（今天）' : ''))));

      const bodyRows = rows.map((row) => h('div', { className: 'edu-sch-row', key: 'r' + row.period },
        h('div', { className: 'edu-sch-cell edu-sch-time' },
          h('b', null, row.label),
          h('span', null, timeText(row.period))),
        WEEK.map((w, day) => {
          const it = itemAt(day, row.period);
          const todayCls = day === today ? ' today' : '';
          if (row.noon) {
            return h('div', {
              key: day, className: 'edu-sch-cell' + todayCls, onClick: () => openNoon(day),
              title: it && it.remark ? it.remark : '点击填写午休备注',
            }, it && it.remark
              ? h('div', { style: { color: 'var(--dsw-alias-text-secondary, #4e5969)' } }, it.remark)
              : h('div', { className: 'edu-sch-empty' }, '＋'));
          }
          if (!it) {
            return h('div', { key: day, className: 'edu-sch-cell' + todayCls, onClick: () => openCell(day, row.period) },
              h('div', { className: 'edu-sch-empty' }, '＋'));
          }
          return h('div', { key: day, className: 'edu-sch-cell' + todayCls, onClick: () => openCell(day, row.period) },
            h('div', { className: 'edu-sch-item', style: { background: it.color || '#409eff' } },
              h('div', null, it.subject),
              it.teacher ? h('div', { className: 'meta' }, it.teacher) : null,
              it.room ? h('div', { className: 'meta' }, it.room) : null,
              it.remark ? h('div', { className: 'rmk' }, it.remark) : null));
        })));

      const editModal = edit ? h('div', { className: 'edu-backdrop', onClick: (e) => { if (e.target === e.currentTarget) setEdit(null); } },
        h('div', { className: 'edu-modal' },
          h('h3', null, (edit.id ? '编辑课程' : '添加课程') + '｜' + WEEK[edit.weekDay] + ' ' + (edit.period === 0 ? '午休' : '第' + edit.period + '节')),
          h('div', { className: 'edu-wb-row' },
            h(Field, { label: '科目（必填）' }, h('input', { value: edit.subject, placeholder: '如 语文', onChange: (e) => setEdit({ ...edit, subject: e.target.value }) })),
            h(Field, { label: '教师' }, h('input', { value: edit.teacher, onChange: (e) => setEdit({ ...edit, teacher: e.target.value }) })),
          ),
          h('div', { className: 'edu-wb-row' },
            h(Field, { label: '教室' }, h('input', { value: edit.room, onChange: (e) => setEdit({ ...edit, room: e.target.value }) })),
            h(Field, { label: '颜色' }, h('input', { type: 'color', value: edit.color || '#409eff', onChange: (e) => setEdit({ ...edit, color: e.target.value }), style: { height: '34px', padding: '2px' } })),
          ),
          h('div', { className: 'edu-wb-field' },
            h('label', null, '备注'),
            h('textarea', { value: edit.remark, rows: 2, placeholder: '可选，如调课说明', onChange: (e) => setEdit({ ...edit, remark: e.target.value }) })),
          h('div', { className: 'edu-modal-foot' },
            edit.id ? h('button', { className: 'edu-wb-btn sm danger', disabled: busy, onClick: removeItem }, '删除课程') : null,
            h('button', { className: 'edu-wb-btn sm plain', onClick: () => setEdit(null) }, '取消'),
            h('button', { className: 'edu-wb-btn sm', disabled: busy, onClick: saveItem }, busy ? '保存中…' : '保存')))) : null;

      const noonModal = noon ? h('div', { className: 'edu-backdrop', onClick: (e) => { if (e.target === e.currentTarget) setNoon(null); } },
        h('div', { className: 'edu-modal' },
          h('h3', null, '午休备注｜' + WEEK[noon.weekDay]),
          h('div', { className: 'edu-wb-field' },
            h('label', null, '备注（如午间值班、午自习安排）'),
            h('textarea', { value: noon.remark, rows: 3, onChange: (e) => setNoon({ ...noon, remark: e.target.value }) })),
          h('div', { className: 'edu-modal-foot' },
            h('button', { className: 'edu-wb-btn sm plain', onClick: () => setNoon(null) }, '取消'),
            h('button', { className: 'edu-wb-btn sm', disabled: busy, onClick: saveNoon }, '确定')))) : null;

      const remarkModal = remarkOpen ? h('div', { className: 'edu-backdrop', onClick: (e) => { if (e.target === e.currentTarget) setRemarkOpen(false); } },
        h('div', { className: 'edu-modal' },
          h('h3', null, '备注提醒'),
          h('div', { className: 'edu-wb-field' },
            h('label', null, '显示在课表顶部，如「本周六补课（国庆调休）」'),
            h('textarea', { value: remarkDraft, rows: 3, onChange: (e) => setRemarkDraft(e.target.value) })),
          h('div', { className: 'edu-modal-foot' },
            h('button', { className: 'edu-wb-btn sm plain', onClick: () => setRemarkOpen(false) }, '取消'),
            h('button', {
              className: 'edu-wb-btn sm', disabled: busy,
              onClick: () => { setRemarkOpen(false); persistConfig({ remark: remarkDraft }); },
            }, '保存')))) : null;

      const timesModal = timesOpen ? h('div', { className: 'edu-backdrop', onClick: (e) => { if (e.target === e.currentTarget) setTimesOpen(false); } },
        h('div', { className: 'edu-modal' },
          h('h3', null, '时间段设置'),
          h('p', { className: 'edu-wb-muted' }, '修改后保存，课表左侧时间自动更新。'),
          h('div', null, timesDraft
            .slice()
            .sort((a, b) => (Number(a.period) === 0 ? 1 : Number(b.period) === 0 ? -1 : Number(a.period) - Number(b.period)))
            .map((t, i) => h('div', { className: 'edu-wb-row', key: 't' + t.period, style: { alignItems: 'center' } },
              h('div', { style: { width: '70px', fontSize: '12px' } }, Number(t.period) === 0 ? '午休' : '第' + t.period + '节'),
              h(Field, { label: '开始' }, h('input', {
                type: 'time', value: t.start || '',
                onChange: (e) => { const next = timesDraft.slice(); next[i] = { ...next[i], start: e.target.value }; setTimesDraft(next); },
              })),
              h(Field, { label: '结束' }, h('input', {
                type: 'time', value: t.end || '',
                onChange: (e) => { const next = timesDraft.slice(); next[i] = { ...next[i], end: e.target.value }; setTimesDraft(next); },
              }))))),
          h('div', { className: 'edu-modal-foot' },
            h('button', { className: 'edu-wb-btn sm plain', onClick: () => setTimesOpen(false) }, '取消'),
            h('button', { className: 'edu-wb-btn sm', onClick: saveTimes }, '保存')))) : null;

      return h('div', null,
        h('div', { className: 'edu-wb-card' },
          h('div', { className: 'edu-wb-toolbar' },
            h('h2', { style: { margin: 0 } }, '课程表'),
            h('span', { className: 'edu-wb-muted' },
              (classes.find((c) => c.id === classId) || {}).name || '暂无班级，请先在「班级」页新建'),
            h('span', { style: { flex: 1 } }),
            h('span', { className: 'edu-wb-muted' }, '上午'),
            h('input', {
              type: 'number', min: 1, max: 6, value: config.morning, style: { width: '58px' },
              onChange: (e) => { const n = Math.min(6, Math.max(1, Number(e.target.value) || 1)); setConfig((c) => ({ ...c, morning: n })); persistConfig({ morning: n, times: null }); },
            }),
            h('span', { className: 'edu-wb-muted' }, '下午'),
            h('input', {
              type: 'number', min: 0, max: 4, value: config.afternoon, style: { width: '58px' },
              onChange: (e) => { const n = Math.min(4, Math.max(0, Number(e.target.value) || 0)); setConfig((c) => ({ ...c, afternoon: n })); persistConfig({ afternoon: n, times: null }); },
            }),
            h('button', { className: 'edu-wb-btn sm plain', onClick: openTimes }, '时间段设置'),
            h('button', { className: 'edu-wb-btn sm plain', onClick: () => { setRemarkDraft(config.remark || ''); setRemarkOpen(true); } }, '备注提醒'),
          ),
          h('p', { className: 'edu-wb-muted' },
            (curClass ? curClass.name + '｜' : '') + '上午 ' + config.morning + ' 节、下午 ' + config.afternoon + ' 节'
            + (config.remark ? '｜备注：' + config.remark : '')),
          loading ? h('p', { className: 'edu-wb-muted' }, '加载中…')
            : !classes.length ? h('p', { className: 'edu-wb-muted' }, '先建班级，再排课程表。')
              : h('div', { className: 'edu-sch' }, headRow, bodyRows),
        ),
        err ? h('div', { className: 'edu-wb-card' }, h('p', { className: 'edu-wb-note', style: { color: '#d93026' } }, err)) : null,
        msg ? h(Toast, { msg, onDone: clear }) : null,
        editModal,
        noonModal,
        remarkModal,
        timesModal,
      );
    }

    /* ---------------- 设置 ---------------- */
    /* 可隐藏的功能入口（按页签顺序） */
    const ENTRY_TABS = [
      { id: 'tasks', label: '任务' },
      { id: 'seats', label: '座位' },
      { id: 'quiz', label: '提问器' },
      { id: 'exit', label: '离堂条' },
      { id: 'schedule', label: '课程表' },
      { id: 'leaves', label: '请假' },
      { id: 'lesson', label: '备课' },
      { id: 'exam', label: '命题' },
      { id: 'analysis', label: '学情' },
    ];

    function SettingsView({ ui, onUiChange }) {
      const [teacher, setTeacher] = useState({ name: '', school: '', subject: '', grade: '', years: '' });
      const [ins, setIns] = useState({ common: '', lesson: '', exam: '', analysis: '' });
      const [loaded, setLoaded] = useState(false);
      const [err, setErr] = useState('');
      const { busy, msg, run, clear } = useSubmit();

      useEffect(() => {
        (async () => {
          try {
            const r = await getJSON(API + '/settings');
            setTeacher((cur) => ({ ...cur, ...(r.teacher || {}) }));
            setIns((cur) => ({ ...cur, ...(r.instructions || {}) }));
            if (r.ui && onUiChange) onUiChange({ hiddenTabs: r.ui.hiddenTabs || [] });
          } catch (e) { setErr(errText(e)); }
          finally { setLoaded(true); }
        })();
      }, []);

      const save = () => run(async () => {
        await postJSON(API + '/settings/save', { teacher, instructions: ins });
        return '设置已保存';
      });

      /* 功能入口：勾选即存 */
      const toggleEntry = (id, visible) => run(async () => {
        const cur = (ui.hiddenTabs || []).filter((x) => x !== id);
        const next = visible ? cur : cur.concat([id]);
        await postJSON(API + '/settings/save', { ui: { hiddenTabs: next } });
        if (onUiChange) onUiChange({ hiddenTabs: next });
        return (visible ? '已显示：' : '已隐藏：') + (ENTRY_TABS.find((t) => t.id === id) || {}).label;
      });

      const tField = (key, label, placeholder) => h(Field, { label },
        h('input', { value: teacher[key] || '', placeholder: placeholder || '', onChange: (e) => setTeacher({ ...teacher, [key]: e.target.value }) }));

      const insField = (key, label, hint) => h('div', { className: 'edu-wb-field', style: { marginBottom: '10px' } },
        h('label', null, label),
        h('textarea', { value: ins[key] || '', rows: 3, placeholder: hint, onChange: (e) => setIns({ ...ins, [key]: e.target.value }) }));

      return h('div', null,
        h('div', { className: 'edu-wb-card' },
          h('h2', null, '使用者信息'),
          h('p', { className: 'edu-wb-muted' }, '这些信息会自动带入备课 / 命题 / 学情任务和对话，AI 不需要每次再问。'),
          h('div', { className: 'edu-wb-row' },
            tField('name', '教师姓名'),
            tField('school', '学校'),
          ),
          h('div', { className: 'edu-wb-row' },
            tField('subject', '任教学科', '如 语文'),
            tField('grade', '任教年级', '如 七年级'),
            tField('years', '教龄', '如 8 年'),
          ),
        ),
        h('div', { className: 'edu-wb-card' },
          h('h2', null, '功能入口'),
          h('p', { className: 'edu-wb-muted' },
            '控制侧栏「教学工作台」里显示哪些页签（今日、班级、设置始终显示）。关闭后只是隐藏入口，数据与记录都保留，随时可再打开。'),
          h('div', { className: 'edu-entry-grid' },
            ENTRY_TABS.map((t) => {
              const hidden = (ui.hiddenTabs || []).includes(t.id);
              return h('label', { key: t.id, className: 'edu-entry-item' + (hidden ? ' off' : '') },
                h('input', {
                  type: 'checkbox',
                  checked: !hidden,
                  disabled: busy || !loaded,
                  onChange: (e) => toggleEntry(t.id, e.target.checked),
                }),
                h('span', { className: 'edu-entry-name' }, t.label),
                h('span', { className: 'edu-entry-state' }, hidden ? '已隐藏' : '显示中'));
            }),
          ),
          h('p', { className: 'edu-wb-note', style: { marginTop: '8px' } }, '改动即时生效，无需再点保存。'),
        ),
        h('div', { className: 'edu-wb-card' },
          h('h2', null, '智能体指令'),
          h('p', { className: 'edu-wb-muted' }, '写入后会自动出现在会话系统提示词与「交给 AI」任务里；按模块分开，避免互相干扰。'),
          insField('common', '通用教学要求', '如：面向七年级学生，语言简明；每次产出都给出可操作的教学步骤。'),
          insField('lesson', '备课要求', '如：教学设计按「目标—重难点—过程—作业」四段式；作业分基础/提升两层。'),
          insField('exam', '命题要求', '如：选择题 4 个选项，难度 6:3:1；每题给答案与解析。'),
          insField('analysis', '学情分析要求', '如：先给整体分布，再按分数段分层，最后给 3 条可执行建议。'),
          h('button', { className: 'edu-wb-btn', disabled: busy || !loaded, onClick: save }, busy ? '保存中…' : '保存设置'),
        ),
        err ? h('div', { className: 'edu-wb-card' }, h('p', { className: 'edu-wb-note', style: { color: '#d93026' } }, err)) : null,
        msg ? h(Toast, { msg, onDone: clear }) : null,
      );
    }

    /* ---------------- 备课 ---------------- */
    /* 备课可挂的课堂素材（value 与后端 LESSON_MATERIALS 的 key 对应） */
    const LESSON_MATERIAL_OPTIONS = [
      ['solid-geometry', '立体几何 3D 演示页', '把一道立体几何题做成可旋转 3D + 分步解析的单页'],
      ['analytic-geometry', '圆锥曲线交互页', '参数滑块驱动实时重算 + 动态画板'],
      ['chem-reaction', '化学反应微观动画', '断键成键、原子重组的 3D 演示'],
      ['math-book', '互动习题册页', '书桌翻书样式，先猜后看 + 钢笔写推理链'],
    ];

    function LessonView({ busy, onSubmit, tick }) {
      const [subject, setSubject] = useState('');
      const [grade, setGrade] = useState('');
      const [topic, setTopic] = useState('');
      const [period, setPeriod] = useState('1');
      const [materialDir, setMaterialDir] = useState('');
      const [materials, setMaterials] = useState([]);
      const [sample, setSample] = useState('');
      const form = h('div', { className: 'edu-wb-card', key: 'form' },
        h('h2', null, '备课 · 教学设计'),
        h('div', { className: 'edu-wb-row' },
          h(Field, { label: '学科' }, h('input', { value: subject, onChange: (e) => setSubject(e.target.value), placeholder: '如：语文' })),
          h(Field, { label: '年级' }, h('input', { value: grade, onChange: (e) => setGrade(e.target.value), placeholder: '如：七年级' })),
        ),
        h('div', { className: 'edu-wb-row' },
          h(Field, { label: '课题（必填）' }, h('input', { value: topic, onChange: (e) => setTopic(e.target.value), placeholder: '如：《春》' })),
          h(Field, { label: '课时' }, h('input', { value: period, onChange: (e) => setPeriod(e.target.value) })),
        ),
        h(MaterialField, { value: materialDir, onChange: setMaterialDir }),
        h('div', { className: 'edu-wb-field' },
          h('label', null, '课堂素材（可选，多选）'),
          h('div', { className: 'edu-mat-list' },
            LESSON_MATERIAL_OPTIONS.map(([key, label, tip]) => h('label', { className: 'edu-mat-item', key, title: tip },
              h('input', {
                type: 'checkbox',
                checked: materials.includes(key),
                onChange: () => setMaterials((cur) => (cur.includes(key) ? cur.filter((k) => k !== key) : cur.concat(key))),
              }),
              h('span', { className: 'edu-mat-name' }, label),
              h('span', { className: 'edu-mat-tip' }, tip)))),
          h('p', { className: 'edu-wb-note', style: { margin: '6px 0 0' } },
            '勾选后 AI 会在本次课目录的 materials/ 下生成对应自包含 HTML，可在下面的记录里点素材名直接打开。视频类素材（需 TTS 与渲染环境）暂未接入。')),
        materials.length ? h('div', { className: 'edu-wb-field' },
          h('label', null, '例题 / 知识点原文（可选）'),
          h('textarea', {
            rows: 4,
            value: sample,
            placeholder: '贴一道例题或关键结论原文，素材会按它生成（留空则让 AI 从材料目录/课题里找，找不到会用随机题并注明）',
            onChange: (e) => setSample(e.target.value),
          })) : null,
        h('div', { style: { marginTop: '6px' } },
          h('button', { className: 'edu-wb-btn', disabled: busy, onClick: () => onSubmit({ action: 'lesson-plan', subject, grade, topic, period, materialDir, materials, sample }) },
            busy ? '正在开新对话…' : '交给 AI 备课')),
        h('p', { className: 'edu-wb-note', style: { marginTop: '10px' } },
          'AI 会调用备课工具与教学设计技能，产物写入本次记录专属目录（teaching/lessons/…）；勾了素材时会另建 materials/ 子目录。'),
      );
      return [form, h(RecordList, { key: 'rec', module: 'lesson', tick })];
    }

    /* ---------------- 命题 ---------------- */
    function ExamView({ busy, onSubmit, tick }) {
      const [chapter, setChapter] = useState('');
      const [count, setCount] = useState('10');
      const [difficulty, setDifficulty] = useState('中等');
      const [types, setTypes] = useState([]);
      const [materialDir, setMaterialDir] = useState('');
      const TYPE_OPTS = ['选择题', '填空题', '解答题', '判断题', '作文/写作'];
      const toggle = (t) => setTypes((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : cur.concat(t)));
      const form = h('div', { className: 'edu-wb-card', key: 'form' },
        h('h2', null, '命题 · 组卷'),
        h('div', { className: 'edu-wb-row' },
          h(Field, { label: '章节 / 知识点（必填）' }, h('input', { value: chapter, onChange: (e) => setChapter(e.target.value), placeholder: '如：一元二次方程' })),
        ),
        h('div', { className: 'edu-wb-row' },
          h(Field, { label: '总题量' }, h('input', { value: count, onChange: (e) => setCount(e.target.value) })),
          h(Field, { label: '难度' },
            h('select', { value: difficulty, onChange: (e) => setDifficulty(e.target.value) },
              ['基础', '中等', '较难', '混合'].map((d) => h('option', { key: d, value: d }, d)))),
        ),
        h('div', { className: 'edu-wb-row' },
          h(Field, { label: '题型（可多选）' },
            h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '4px' } },
              TYPE_OPTS.map((t) => h('button', {
                key: t,
                onClick: () => toggle(t),
                style: {
                  fontSize: '12px', padding: '4px 12px', borderRadius: '999px', cursor: 'pointer',
                  border: '1px solid ' + (types.includes(t) ? 'var(--dsw-alias-border-brand, #0062ff)' : 'var(--dsw-alias-border-secondary, rgba(31,35,41,.15))'),
                  background: types.includes(t) ? 'var(--dsw-alias-bg-brand, rgba(0,98,255,.1))' : 'transparent',
                  color: types.includes(t) ? 'var(--dsw-alias-text-brand, #0062ff)' : 'var(--dsw-alias-text-secondary, #4e5969)',
                },
              }, t)))),
        ),
        h(MaterialField, { value: materialDir, onChange: setMaterialDir }),
        h('div', { style: { marginTop: '6px' } },
          h('button', { className: 'edu-wb-btn', disabled: busy, onClick: () => onSubmit({ action: 'exam-questions', chapter, count, difficulty, types, materialDir }) },
            busy ? '正在开新对话…' : '交给 AI 组卷')),
        h('p', { className: 'edu-wb-note', style: { marginTop: '10px' } },
          'AI 会按命题技能出题并组卷（含答案解析），产物写入本次记录专属目录（teaching/exams/…）。'),
      );
      return [form, h(RecordList, { key: 'rec', module: 'exam', tick })];
    }

    /* ---------------- 学情 ---------------- */
    function AnalysisView({ busy, onSubmit, tick }) {
      const [material, setMaterial] = useState('');
      const [focus, setFocus] = useState('');
      const [materialDir, setMaterialDir] = useState('');
      const form = h('div', { className: 'edu-wb-card', key: 'form' },
        h('h2', null, '学情分析'),
        h('div', { className: 'edu-wb-row' },
          h(Field, { label: '成绩数据 / 学情描述（必填）' },
            h('textarea', { value: material, onChange: (e) => setMaterial(e.target.value), placeholder: '粘贴成绩单、错题统计或一段学情描述…' })),
        ),
        h('div', { className: 'edu-wb-row' },
          h(Field, { label: '关注点（可选）' }, h('input', { value: focus, onChange: (e) => setFocus(e.target.value), placeholder: '如：几何证明板块失分原因' })),
        ),
        h(MaterialField, { value: materialDir, onChange: setMaterialDir }),
        h('div', null,
          h('button', { className: 'edu-wb-btn', disabled: busy, onClick: () => onSubmit({ action: 'learning-analysis', material, focus, materialDir }) },
            busy ? '正在开新对话…' : '交给 AI 分析')),
        h('p', { className: 'edu-wb-note', style: { marginTop: '10px' } },
          'AI 会按学情分析方法做整体分布、分层归因与干预建议，报告写入本次记录专属目录（teaching/analysis/…）。'),
      );
      return [form, h(RecordList, { key: 'rec', module: 'analysis', tick })];
    }

    /** 本地「今天」的 YYYY-MM-DD（提问记录日期筛选默认值）。 */
    function quizToday() {
      const d = new Date();
      const p = (n) => String(n).padStart(2, '0');
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
    }

    /* ---------------- 提问器 ---------------- */
    function QuizView({ classId, classes }) {
      const [rosterCount, setRosterCount] = useState(null);
      const [current, setCurrent] = useState(null);
      const [records, setRecords] = useState(null);
      const [page, setPage] = useState(1);
      const [drawing, setDrawing] = useState(false);
      const [editing, setEditing] = useState(null);
      const [viewDate, setViewDate] = useState(quizToday());
      const [err, setErr] = useState('');
      const [toast, setToast] = useState(null);
      const PAGE_SIZE = 8;

      const say = (text, isErr) => setToast({ key: Date.now(), text, err: !!isErr });
      const fmt = (iso) => {
        const d = new Date(iso);
        if (isNaN(d.getTime())) return String(iso || '');
        const p = (n) => String(n).padStart(2, '0');
        return (d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
      };

      const loadRecords = useCallback(async (cid, date) => {
        if (!cid) { setRecords([]); setRosterCount(0); return; }
        try {
          const [q, ro] = await Promise.all([
            getJSON(API + '/quiz?classId=' + encodeURIComponent(cid) + (date ? '&date=' + encodeURIComponent(date) : '')),
            getJSON(API + '/classes/roster?id=' + encodeURIComponent(cid)),
          ]);
          setRecords(q.records || []);
          setRosterCount((ro.students || []).length);
          setErr('');
        } catch (e) { setRecords([]); setErr(errText(e)); }
      }, []);

      useEffect(() => {
        setPage(1);
        setEditing(null);
        loadRecords(classId, viewDate);
      }, [classId, viewDate, loadRecords]);

      const total = records ? records.length : 0;
      const maxPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
      const curPage = Math.min(page, maxPage);
      const visible = records ? records.slice((curPage - 1) * PAGE_SIZE, curPage * PAGE_SIZE) : [];

      const draw = async () => {
        if (!classId) { say('请先选择班级', true); return; }
        setDrawing(true);
        try {
          const r = await postJSON(API + '/quiz/draw', { classId });
          if (!r.ok) { say(r.reason || '抽取失败', true); return; }
          setCurrent({ student: r.student, at: r.record.askedAt });
          setPage(1);
          if (r.rosterSize) setRosterCount(r.rosterSize);
          const today = quizToday();
          if (viewDate === today) {
            setRecords((cur) => [r.record].concat(cur || []));
          } else {
            /* 正在看历史某天，抽完自动切回今天，避免「抽了却看不到记录」 */
            setViewDate(today);
          }
        } catch (e) { say(errText(e), true); }
        finally { setDrawing(false); }
      };

      const saveRemark = async () => {
        if (!editing) return;
        try {
          const r = await postJSON(API + '/quiz/remark', { id: editing.id, remark: editing.text });
          setRecords((cur) => (cur || []).map((x) => (x.id === r.record.id ? r.record : x)));
          setEditing(null);
          say('备注已保存');
        } catch (e) { say(errText(e), true); }
      };

      const removeRecord = async (rec) => {
        const ok = typeof window === 'undefined' || !window.confirm
          ? true
          : window.confirm('删除这条提问记录？（' + rec.studentName + '）');
        if (!ok) return;
        try {
          await postJSON(API + '/quiz/delete', { id: rec.id });
          setRecords((cur) => (cur || []).filter((x) => x.id !== rec.id));
          say('已删除');
        } catch (e) { say(errText(e), true); }
      };

      const itemOf = (rec) => {
        const isEditing = editing && editing.id === rec.id;
        const remarkRow = isEditing
          ? h('div', { className: 'edu-quiz-edit' },
            h('input', {
              value: editing.text,
              autoFocus: true,
              placeholder: '如：回答不完整，需课后补练',
              onChange: (e) => setEditing({ id: rec.id, text: e.target.value }),
              onKeyDown: (e) => {
                if (e.key === 'Enter') saveRemark();
                if (e.key === 'Escape') setEditing(null);
              },
            }),
            h('button', { className: 'edu-wb-btn sm', onClick: saveRemark }, '保存'),
            h('button', { className: 'edu-wb-btn sm plain', onClick: () => setEditing(null) }, '取消'))
          : h('div', { className: 'edu-quiz-remark' },
            h('span', { className: rec.remark ? '' : 'edu-wb-muted' }, rec.remark || '（无备注）'),
            h('button', { className: 'edu-quiz-link', onClick: () => setEditing({ id: rec.id, text: rec.remark || '' }) }, '编辑'),
            h('button', { className: 'edu-quiz-link danger', onClick: () => removeRecord(rec) }, '删除'));
        return h('div', { className: 'edu-quiz-item', key: rec.id },
          h('div', { className: 'edu-quiz-row' },
            h('strong', null, rec.studentName),
            h('span', { className: 'edu-wb-muted' }, fmt(rec.askedAt))),
          remarkRow,
        );
      };

      const classLabel = (classes.find((c) => c.id === classId) || {}).name || '';

      const left = h('div', { className: 'edu-wb-card', key: 'left' },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' } },
          h('h2', { style: { margin: 0 } }, '提问器'),
          classLabel ? h('span', { className: 'edu-wb-muted' }, classLabel) : null,
          rosterCount === null ? null : h('span', { className: 'edu-wb-muted' }, '本班 ' + rosterCount + ' 人')),
        h('div', { className: 'edu-quiz-stage' },
          current
            ? h('div', { className: 'edu-quiz-name' }, current.student.name,
              h('div', { className: 'edu-quiz-sub' },
                [current.student.no ? current.student.no + ' 号' : '', classLabel, '抽中于 ' + fmt(current.at)].filter(Boolean).join(' · ')))
            : h('div', { className: 'edu-quiz-hint' },
              classId ? '点击下方按钮，从本班随机抽取一名学生作答' : '请先在「班级」页签建立班级'),
          h('button', {
            className: 'edu-quiz-btn',
            disabled: drawing || !classId || rosterCount === 0,
            onClick: draw,
          }, drawing ? '抽取中…' : '开始提问')),
      );

      const right = h('div', { className: 'edu-wb-card', key: 'right' },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } },
          h('h2', { style: { margin: 0, flex: 1 } }, '提问记录'),
          h('input', {
            type: 'date',
            className: 'edu-quiz-date',
            value: viewDate,
            max: quizToday(),
            title: '查看指定日期的提问记录',
            onChange: (e) => setViewDate(e.target.value || quizToday()),
          }),
          h('button', {
            className: 'edu-wb-btn sm plain',
            title: '回到今天',
            onClick: () => setViewDate(quizToday()),
          }, '今天'),
          h('button', { className: 'edu-wb-btn sm plain', onClick: () => loadRecords(classId, viewDate) }, '刷新')),
        err ? h('p', { className: 'edu-wb-note', style: { color: '#d93026' } }, err) : null,
        records === null
          ? h('p', { className: 'edu-wb-muted' }, '加载中…')
          : !total
            ? h('p', { className: 'edu-rec-empty' },
              viewDate === quizToday()
                ? '今天还没有提问记录，点左侧「开始提问」抽第一位学生。'
                : viewDate + ' 没有提问记录。')
            : [
              h('div', { className: 'edu-quiz-list', key: 'list' }, visible.map(itemOf)),
              h('div', { className: 'edu-rec-pager', key: 'pg' },
                h('span', { className: 'edu-wb-muted' }, '共 ' + total + ' 条 · ' + curPage + ' / ' + maxPage),
                h('button', { className: 'edu-wb-btn sm plain', disabled: curPage <= 1, onClick: () => setPage(curPage - 1) }, '上一页'),
                h('button', { className: 'edu-wb-btn sm plain', disabled: curPage >= maxPage, onClick: () => setPage(curPage + 1) }, '下一页')),
            ],
      );

      return [
        h('div', { className: 'edu-quiz', key: 'grid' }, left, right),
        toast ? h(Toast, { key: 'toast', msg: toast, onDone: () => setToast(null) }) : null,
      ];
    }

    /* ---------------- 离堂条 ---------------- */
    /* 对话模板：复制到对话框即由 edu_exit_tickets 自动执行 */
    const EXIT_TEMPLATES = [
      {
        key: 'one',
        title: '登记一条',
        text: '【离堂条】\n班级：初中一年级(1)班\n学生：吴天佑\n最明白：能说出《济南的冬天》抓住「温晴」来写景\n还不懂：分不清借喻和暗喻\n理解程度：有一点模糊\n日期：2026-12-01',
      },
      {
        key: 'batch',
        title: '整班批量登记',
        text: '【离堂条批量】\n班级：初中一年级(1)班\n1. 学生：吴天佑；最明白：能概括段意；还不懂：伏笔的作用；程度：懂了\n2. 学生：徐嘉怡；最明白：找出中心句；还不懂：（无）；程度：需要帮助',
      },
      {
        key: 'query',
        title: '查询离堂条',
        text: '【离堂条查询】\n班级：初中一年级(1)班\n日期：2026-12-01\n理解程度：需要帮助',
      },
      {
        key: 'remove',
        title: '删除离堂条',
        text: '【离堂条删除】\n班级：初中一年级(1)班\n学生：吴天佑\n日期：2026-12-01',
      },
    ];
    /** 本地「今天」YYYY-MM-DD（反馈日期默认值）。 */
    function localToday() {
      const d = new Date();
      const p = (n) => String(n).padStart(2, '0');
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
    }

    /** 今天的偏移日 YYYY-MM-DD（负数往前）。 */
    function localShift(days) {
      const d = new Date();
      d.setDate(d.getDate() + days);
      const p = (n) => String(n).padStart(2, '0');
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
    }

    function ExitView({ classId, classes }) {
      const [roster, setRoster] = useState([]);
      const [rows, setRows] = useState(null);
      const [fromDate, setFromDate] = useState('');
      const [toDate, setToDate] = useState('');
      const [page, setPage] = useState(1);
      const [draft, setDraft] = useState(null);
      const [saving, setSaving] = useState(false);
      const [err, setErr] = useState('');
      const [toast, setToast] = useState(null);
      const [tplOpen, setTplOpen] = useState(false);
      const PAGE_SIZE = 20;
      const LEVELS = ['懂了', '有一点模糊', '需要帮助'];

      const say = (text, isErr) => setToast({ key: Date.now(), text, err: !!isErr });

      const loadTickets = useCallback(async (cid, from, to) => {
        if (!cid) { setRows([]); return; }
        try {
          const qs = [];
          if (from) qs.push('from=' + encodeURIComponent(from));
          if (to) qs.push('to=' + encodeURIComponent(to));
          const r = await getJSON(API + '/exit?classId=' + encodeURIComponent(cid) + (qs.length ? '&' + qs.join('&') : ''));
          setRows(r.tickets || []);
          setErr('');
        } catch (e) { setRows([]); setErr(errText(e)); }
      }, []);

      const loadRoster = useCallback(async (cid) => {
        if (!cid) { setRoster([]); return; }
        try {
          const r = await getJSON(API + '/classes/roster?id=' + encodeURIComponent(cid));
          setRoster(r.students || []);
        } catch (e) { setRoster([]); }
      }, []);

      useEffect(() => {
        setPage(1);
        setDraft(null);
        loadTickets(classId, fromDate, toDate);
      }, [classId, fromDate, toDate, loadTickets]);
      useEffect(() => {
        setPage(1);
        setDraft(null);
        loadRoster(classId);
      }, [classId, loadRoster]);

      const filtered = !!(fromDate || toDate);
      const filterLabel = fromDate || toDate
        ? [fromDate || '最早', toDate || '至今'].join(' ~ ')
        : '全部日期';

      const total = rows ? rows.length : 0;
      const maxPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
      const curPage = Math.min(page, maxPage);
      const visible = rows ? rows.slice((curPage - 1) * PAGE_SIZE, curPage * PAGE_SIZE) : [];

      const openCreate = () => setDraft({
        id: '', studentId: '', clearText: '', unclearText: '',
        level: '懂了', ticketDate: localToday(), remark: '',
      });
      const openEdit = (rec) => setDraft({
        id: rec.id, studentId: rec.studentId, clearText: rec.clearText, unclearText: rec.unclearText,
        level: rec.level, ticketDate: rec.ticketDate || localToday(), remark: rec.remark || '',
      });

      const save = async () => {
        if (!draft) return;
        if (!draft.studentId) { say('请选择学生', true); return; }
        if (!String(draft.clearText || '').trim()) { say('请填写「今天我最明白的是」', true); return; }
        setSaving(true);
        try {
          const isEdit = !!draft.id;
          const day = draft.ticketDate || localToday();
          await postJSON(API + '/exit/save', {
            id: draft.id || undefined,
            classId,
            studentId: draft.studentId,
            clearText: draft.clearText,
            unclearText: draft.unclearText,
            level: draft.level,
            ticketDate: day,
            remark: draft.remark,
          });
          setDraft(null);
          /* 保存后若该条不在当前日期筛选范围内，清空筛选，避免「存了却看不到」 */
          const outside = (fromDate && day < fromDate) || (toDate && day > toDate);
          if (outside) {
            setFromDate('');
            setToDate('');
            await loadTickets(classId, '', '');
            say((isEdit ? '已保存修改' : '反馈已提交') + '（已清除日期筛选以显示该条）');
          } else {
            await loadTickets(classId, fromDate, toDate);
            say(isEdit ? '已保存修改' : '反馈已提交');
          }
        } catch (e) { say(errText(e), true); }
        finally { setSaving(false); }
      };

      const remove = async (ids) => {
        if (!ids.length) return;
        const ok = typeof window === 'undefined' || !window.confirm
          ? true
          : window.confirm('确定删除选中的 ' + ids.length + ' 条离堂条吗？');
        if (!ok) return;
        try {
          await postJSON(API + '/exit/delete', { ids });
          await loadTickets(classId, fromDate, toDate);
          say('已删除');
        } catch (e) { say(errText(e), true); }
      };

      const levelTag = (level) => {
        const cls = level === '需要帮助' ? 'bad' : level === '有一点模糊' ? 'warn' : 'ok';
        return h('span', { className: 'edu-exit-tag ' + cls }, level);
      };

      const rowOf = (rec) => h('tr', { key: rec.id },
        h('td', { style: { width: '96px' } }, h('strong', null, rec.studentName)),
        h('td', { className: 'edu-exit-cell', title: rec.clearText }, rec.clearText || '—'),
        h('td', { className: 'edu-exit-cell', title: rec.unclearText }, rec.unclearText || h('span', { className: 'edu-wb-muted' }, '—')),
        h('td', { style: { width: '106px' } }, levelTag(rec.level)),
        h('td', { style: { width: '104px' } }, rec.ticketDate || '—'),
        h('td', { className: 'edu-exit-cell', title: rec.remark || '' }, rec.remark || h('span', { className: 'edu-wb-muted' }, '—')),
        h('td', { style: { width: '128px' } },
          h('div', { className: 'edu-rec-ops' },
            h('button', { className: 'edu-wb-btn sm plain', onClick: () => openEdit(rec) }, '编辑'),
            h('button', { className: 'edu-wb-btn sm danger', onClick: () => remove([rec.id]) }, '删除'))),
      );

      const today = localToday();
      const head = h('div', { className: 'edu-wb-card', key: 'head' },
        h('div', { style: { display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' } },
          h('div', { className: 'edu-wb-field edu-filter-field' },
            h('label', null, '反馈日期'),
            h('div', { className: 'edu-filter-bar' },
              h('input', {
                type: 'date',
                className: 'edu-filter-date',
                value: fromDate,
                max: toDate || '',
                title: '起始日期（可只填一端）',
                onChange: (e) => setFromDate(e.target.value),
              }),
              h('span', { className: 'edu-wb-muted' }, '至'),
              h('input', {
                type: 'date',
                className: 'edu-filter-date',
                value: toDate,
                min: fromDate || '',
                title: '结束日期（可只填一端）',
                onChange: (e) => setToDate(e.target.value),
              }),
              filterChip('今天', fromDate === today && toDate === today, () => { setFromDate(today); setToDate(today); }),
              filterChip('近 7 天', fromDate === localShift(-6) && toDate === today, () => { setFromDate(localShift(-6)); setToDate(today); }),
              filterChip('全部', !fromDate && !toDate, () => { setFromDate(''); setToDate(''); }))),
          h('div', { style: { flex: 1 } }),
          h('button', {
            key: 'tpl',
            className: 'edu-wb-btn sm plain',
            title: '复制对话模板，在对话框里发出去即可自动登记 / 查询 / 删除离堂条',
            onClick: () => setTplOpen(true),
          }, '对话模板'),
          h('button', {
            key: 'c',
            className: 'edu-wb-btn sm',
            disabled: !classId || !roster.length,
            title: !classId ? '先选择班级' : (!roster.length ? '本班还没有学生，请先在「班级」里添加名单' : ''),
            onClick: openCreate,
          }, '提交反馈')),
        h('p', { className: 'edu-wb-note', style: { marginTop: '10px' } },
          '下课前让学生写一条离堂条：今天最明白的是什么、还不懂什么、现在的理解程度。提交后按反馈日期归档，便于下一节课补救。'),
        h('p', { className: 'edu-wb-note', style: { marginTop: '4px' } },
          '也可以把离堂条发到对话里（点右上「对话模板」复制）：一名学生一条，或整班批量，AI 会自动登记到本页。'),
      );

      let tableBody;
      if (!classes.length) tableBody = h('p', { className: 'edu-wb-muted' }, '请先在「班级」页签建立班级。');
      else if (rows === null) tableBody = h('p', { className: 'edu-wb-muted' }, '加载中…');
      else if (!total) tableBody = filtered
        ? h('p', { className: 'edu-rec-empty' }, filterLabel + ' 没有离堂条，点「全部」可看全部日期。')
        : h('p', { className: 'edu-rec-empty' }, '该班级还没有离堂条，点右上「提交反馈」登记第一条。');
      else tableBody = [
        h('table', { className: 'edu-wb-table edu-exit-table', key: 't' },
          h('thead', null, h('tr', null,
            h('th', null, '学生'),
            h('th', null, '今天我最明白的是'),
            h('th', null, '我还不懂的是'),
            h('th', null, '理解程度'),
            h('th', null, '反馈日期'),
            h('th', null, '备注'),
            h('th', null, '操作'))),
          h('tbody', null, visible.map(rowOf))),
        h('div', { className: 'edu-rec-pager', key: 'pg' },
          h('span', { className: 'edu-wb-muted' },
            '共 ' + total + ' 条 · 第 ' + curPage + ' / ' + maxPage + ' 页' + (filtered ? ' · ' + filterLabel : '')),
          h('button', { className: 'edu-wb-btn sm plain', disabled: curPage <= 1, onClick: () => setPage(curPage - 1) }, '上一页'),
          h('button', { className: 'edu-wb-btn sm plain', disabled: curPage >= maxPage, onClick: () => setPage(curPage + 1) }, '下一页')),
      ];

      const table = h('div', { className: 'edu-wb-card', key: 'table' },
        h('h2', null, '离堂条记录'),
        err ? h('p', { className: 'edu-wb-note', style: { color: '#d93026' } }, err) : null,
        tableBody,
      );

      const levelRow = draft ? h('div', { className: 'edu-wb-field' },
        h('label', null, '现在我的理解程度（必选）'),
        h('div', { className: 'edu-exit-levels' },
          LEVELS.map((lv) => h('label', {
            key: lv,
            className: 'edu-exit-level' + (draft.level === lv ? ' on' : ''),
          },
          h('input', {
            type: 'radio',
            name: 'exit-level',
            checked: draft.level === lv,
            onChange: () => setDraft({ ...draft, level: lv }),
          }),
          lv)))) : null;

      const modal = draft ? h('div', { className: 'edu-backdrop', onClick: () => setDraft(null) },
        h('div', { className: 'edu-modal', onClick: (e) => e.stopPropagation() },
          h('h3', null, draft.id ? '编辑离堂条' : '提交反馈'),
          h('div', { className: 'edu-wb-row' },
            h(Field, { label: '学生（必填）' },
              h('select', {
                value: draft.studentId,
                onChange: (e) => setDraft({ ...draft, studentId: e.target.value }),
              },
              h('option', { value: '' }, '请选择学生'),
              roster.map((s) => h('option', { key: s.id, value: s.id }, (s.no ? s.no + ' ' : '') + s.name))))),
          h('div', { className: 'edu-wb-field' },
            h('label', null, '今天我最明白的是（必填）'),
            h('textarea', {
              value: draft.clearText,
              rows: 2,
              placeholder: '如：用「首尾呼应」判断文章结构',
              onChange: (e) => setDraft({ ...draft, clearText: e.target.value }),
            })),
          h('div', { className: 'edu-wb-field' },
            h('label', null, '我还不懂的是'),
            h('textarea', {
              value: draft.unclearText,
              rows: 2,
              placeholder: '如：分不清借喻和暗喻',
              onChange: (e) => setDraft({ ...draft, unclearText: e.target.value }),
            })),
          levelRow,
          h('div', { className: 'edu-wb-row' },
            h(Field, { label: '反馈日期' },
              h('input', {
                type: 'date',
                value: draft.ticketDate,
                onChange: (e) => setDraft({ ...draft, ticketDate: e.target.value }),
              })),
            h(Field, { label: '备注' },
              h('input', {
                value: draft.remark,
                placeholder: '可选，如：课后单独辅导',
                onChange: (e) => setDraft({ ...draft, remark: e.target.value }),
              }))),
          h('div', { className: 'edu-modal-foot' },
            h('button', { className: 'edu-wb-btn sm plain', onClick: () => setDraft(null) }, '取消'),
            h('button', { className: 'edu-wb-btn sm', disabled: saving, onClick: save }, saving ? '提交中…' : '确定')),
        )) : null;

      const tplModal = tplOpen
        ? h(TemplateModal, {
          key: 'tpl',
          items: EXIT_TEMPLATES,
          note: '复制后发到对话框，把班级、学生、内容换成真实值即可；一次贴多个学生时用「整班批量」模板，AI 会逐条登记并回报成败。',
          onClose: () => setTplOpen(false),
          onToast: say,
        })
        : null;

      return [
        head,
        table,
        modal,
        tplModal,
        toast ? h(Toast, { key: 'toast', msg: toast, onDone: () => setToast(null) }) : null,
      ];
    }

    /* ---------------- 请假 ---------------- */
    /* 对话模板：复制到对话框即由 edu_leave_register 自动执行 */
    const LEAVE_TEMPLATES = [
      {
        key: 'register',
        title: '登记请假',
        text: '【请假登记】\n班级：初中一年级(1)班\n姓名：郑一鸣\n日期：2026-12-03\n事由：复查脚伤\n电话：13400000000\n体温：正常',
      },
      {
        key: 'return',
        title: '销假（已返校）',
        text: '【销假】\n班级：初中一年级(1)班\n姓名：郑一鸣\n日期：2026-12-03',
      },
      {
        key: 'cancel',
        title: '取消请假（删记录）',
        text: '【取消请假】\n班级：初中一年级(1)班\n姓名：郑一鸣\n日期：2026-12-03',
      },
    ];
    function LeaveView({ classId, classes }) {
      const [roster, setRoster] = useState([]);
      const [rows, setRows] = useState(null);
      const [statusFilter, setStatusFilter] = useState('');
      const [nameFilter, setNameFilter] = useState('');
      const [fromDate, setFromDate] = useState('');
      const [toDate, setToDate] = useState('');
      const [selected, setSelected] = useState([]);
      const [page, setPage] = useState(1);
      const [draft, setDraft] = useState(null);
      const [saving, setSaving] = useState(false);
      const [preview, setPreview] = useState(null);
      const [err, setErr] = useState('');
      const [toast, setToast] = useState(null);
      const [tplOpen, setTplOpen] = useState(false);
      const PAGE_SIZE = 20;

      const say = (text, isErr) => setToast({ key: Date.now(), text, err: !!isErr });
      const leaveToday = localToday();

      const loadLeaves = useCallback(async (cid) => {
        if (!cid) { setRows([]); return; }
        try {
          const r = await getJSON(API + '/leaves?classId=' + encodeURIComponent(cid));
          setRows(r.leaves || []);
          setErr('');
        } catch (e) { setRows([]); setErr(errText(e)); }
      }, []);

      const loadRoster = useCallback(async (cid) => {
        if (!cid) { setRoster([]); return; }
        try {
          const r = await getJSON(API + '/classes/roster?id=' + encodeURIComponent(cid));
          setRoster(r.students || []);
        } catch (e) { setRoster([]); }
      }, []);

      useEffect(() => {
        setSelected([]);
        setPage(1);
        loadLeaves(classId);
        loadRoster(classId);
      }, [classId, loadLeaves, loadRoster]);
      /* 对话里用「请假条」登记后，停留在本页也能自动看到（每 15 秒静默拉取一次） */
      useEffect(() => {
        const timer = setInterval(() => { loadLeaves(classId); }, 15000);
        return () => clearInterval(timer);
      }, [classId, loadLeaves]);

      /* 筛选条件变化 → 回到第 1 页并清空勾选（避免批量操作命中看不见的行） */
      useEffect(() => {
        setPage(1);
        setSelected([]);
      }, [statusFilter, nameFilter, fromDate, toDate]);

      const nameKey = nameFilter.trim();
      /* 请假区间与筛选区间有交集即命中（结束日期缺省按开始日期算） */
      const dateOverlap = (r) => {
        const s = String(r.startDate || '');
        const e = String(r.endDate || s);
        if (fromDate && e && e < fromDate) return false;
        if (toDate && s && s > toDate) return false;
        return true;
      };
      const filtered = (rows || []).filter((r) =>
        (!statusFilter || r.status === statusFilter)
        && (!nameKey || String(r.studentName || '').includes(nameKey))
        && dateOverlap(r));
      const filterBits = [];
      if (nameKey) filterBits.push('姓名含「' + nameKey + '」');
      if (statusFilter) filterBits.push(statusFilter);
      if (fromDate || toDate) filterBits.push([fromDate || '最早', toDate || '至今'].join(' ~ '));
      const filterLabel = filterBits.join(' · ');
      const total = filtered.length;
      const maxPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
      const current = Math.min(page, maxPage);
      const visible = filtered.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
      const allChecked = visible.length > 0 && visible.every((r) => selected.includes(r.id));

      const toggleOne = (id) => setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : cur.concat(id)));
      const toggleAll = () => setSelected((cur) => (
        allChecked ? cur.filter((id) => !visible.some((r) => r.id === id)) : cur.concat(visible.filter((r) => !cur.includes(r.id)).map((r) => r.id))
      ));

      const openCreate = () => setDraft({ id: '', studentId: '', startDate: '', endDate: '', reason: '', remark: '', image: '', hasPhoto: false });
      const openEdit = (rec) => setDraft({
        id: rec.id, studentId: rec.studentId, startDate: rec.startDate, endDate: rec.endDate,
        reason: rec.reason, remark: rec.remark || '', image: '', hasPhoto: rec.hasPhoto,
      });

      const pickPhoto = (file) => {
        if (!file) return;
        if (!/^image\//.test(file.type || '')) { say('只支持图片文件（JPG / PNG 等）', true); return; }
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result || '');
          setDraft((cur) => (cur ? { ...cur, image: dataUrl } : cur));
        };
        reader.readAsDataURL(file);
      };

      const save = async () => {
        if (!draft) return;
        if (!draft.studentId) { say('请选择学生', true); return; }
        if (!draft.startDate) { say('请选择开始日期', true); return; }
        if (!draft.reason.trim()) { say('请填写请假事由', true); return; }
        setSaving(true);
        try {
          const isEdit = !!draft.id;
          await postJSON(API + '/leaves/save', {
            id: draft.id || undefined,
            classId,
            studentId: draft.studentId,
            startDate: draft.startDate,
            endDate: draft.endDate || draft.startDate,
            reason: draft.reason,
            remark: draft.remark,
            image: draft.image || undefined,
          });
          setDraft(null);
          await loadLeaves(classId);
          say(isEdit ? '更新成功' : '登记成功');
        } catch (e) { say(errText(e), true); }
        finally { setSaving(false); }
      };

      const mark = async (ids) => {
        if (!ids.length) return;
        try {
          await postJSON(API + '/leaves/status', { ids, status: '已销假' });
          await loadLeaves(classId);
          setSelected([]);
          say('销假成功');
        } catch (e) { say(errText(e), true); }
      };

      const remove = async (ids) => {
        if (!ids.length) { say('请先选择记录', true); return; }
        const ok = typeof window === 'undefined' || !window.confirm
          ? true
          : window.confirm('确定删除选中的 ' + ids.length + ' 条请假记录吗？');
        if (!ok) return;
        try {
          await postJSON(API + '/leaves/delete', { ids });
          await loadLeaves(classId);
          setSelected([]);
          say('删除成功');
        } catch (e) { say(errText(e), true); }
      };

      const rowOf = (rec) => {
        const checked = selected.includes(rec.id);
        const photo = rec.hasPhoto
          ? h('img', {
            className: 'edu-leave-thumb',
            src: API + '/leaves/photo?id=' + encodeURIComponent(rec.id),
            title: '点击查看请假条',
            onClick: () => setPreview(rec),
          })
          : h('span', { className: 'edu-wb-muted' }, '—');
        const tag = h('span', { className: 'edu-leave-tag ' + (rec.status === '已销假' ? 'done' : 'pending') }, rec.status);
        const ops = h('div', { className: 'edu-rec-ops' },
          h('button', { className: 'edu-wb-btn sm plain', onClick: () => openEdit(rec) }, '编辑'),
          rec.status === '登记'
            ? h('button', { className: 'edu-wb-btn sm plain', onClick: () => mark([rec.id]) }, '销假')
            : null,
          h('button', { className: 'edu-wb-btn sm danger', onClick: () => remove([rec.id]) }, '删除'),
        );
        return h('tr', { key: rec.id },
          h('td', { style: { width: '34px' } }, h('input', { type: 'checkbox', checked, onChange: () => toggleOne(rec.id) })),
          h('td', { style: { width: '96px' } }, h('strong', null, rec.studentName)),
          h('td', { style: { width: '104px' } }, rec.startDate),
          h('td', { style: { width: '104px' } }, rec.endDate),
          h('td', null, rec.reason),
          h('td', { style: { width: '66px', textAlign: 'center' } }, photo),
          h('td', { style: { width: '140px' } }, rec.remark || h('span', { className: 'edu-wb-muted' }, '—')),
          h('td', { style: { width: '86px' } }, tag),
          h('td', { style: { width: '148px' } }, ops),
        );
      };

      const head = h('div', { className: 'edu-wb-card', key: 'head' },
        h('div', { style: { display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' } },
          h(Field, { label: '状态' },
            h('select', {
              value: statusFilter,
              onChange: (e) => { setStatusFilter(e.target.value); setPage(1); },
            },
            h('option', { value: '' }, '全部'),
            h('option', { value: '登记' }, '登记'),
            h('option', { value: '已销假' }, '已销假'))),
          h('div', { style: { flex: 1 } }),
          selected.length ? h('button', { key: 'm', className: 'edu-wb-btn sm', onClick: () => mark(selected) }, '批量销假（' + selected.length + '）') : null,
          selected.length ? h('button', { key: 'd', className: 'edu-wb-btn sm danger', onClick: () => remove(selected) }, '批量删除（' + selected.length + '）') : null,
          h('button', {
            key: 'tpl',
            className: 'edu-wb-btn sm plain',
            title: '复制对话模板，在对话框里发出去即可自动登记 / 销假 / 取消请假',
            onClick: () => setTplOpen(true),
          }, '对话模板'),
          h('button', { key: 'c', className: 'edu-wb-btn sm', disabled: !classId, title: classId ? '' : '先在左侧选择一个班级再登记', onClick: openCreate }, '登记请假'),
        ),
        h('div', { className: 'edu-filter-row' },
          h('span', { className: 'edu-wb-muted' }, '姓名'),
          h('div', { className: 'edu-filter-bar' },
            h('input', {
              className: 'edu-filter-name',
              value: nameFilter,
              placeholder: '按姓名筛选',
              onChange: (e) => setNameFilter(e.target.value),
            }),
            nameFilter
              ? h('button', { className: 'edu-filter-clear', title: '清空姓名', onClick: () => setNameFilter('') }, '✕')
              : null),
          h('span', { className: 'edu-wb-muted', style: { marginLeft: '6px' } }, '请假日期'),
          h('div', { className: 'edu-filter-bar' },
            h('input', {
              type: 'date',
              className: 'edu-filter-date',
              value: fromDate,
              max: toDate || '',
              title: '起始日期（可只填一端）',
              onChange: (e) => setFromDate(e.target.value),
            }),
            h('span', { className: 'edu-wb-muted' }, '至'),
            h('input', {
              type: 'date',
              className: 'edu-filter-date',
              value: toDate,
              min: fromDate || '',
              title: '结束日期（可只填一端）',
              onChange: (e) => setToDate(e.target.value),
            }),
            filterChip('今天', fromDate === leaveToday && toDate === leaveToday, () => { setFromDate(leaveToday); setToDate(leaveToday); }),
            filterChip('近 7 天', fromDate === localShift(-6) && toDate === leaveToday, () => { setFromDate(localShift(-6)); setToDate(leaveToday); }),
            filterChip('全部', !fromDate && !toDate, () => { setFromDate(''); setToDate(''); })),
          filterLabel
            ? h('button', {
              className: 'edu-wb-btn sm plain',
              onClick: () => { setNameFilter(''); setStatusFilter(''); setFromDate(''); setToDate(''); },
            }, '清空筛选')
            : null,
        ),
        h('p', { className: 'edu-wb-note', style: { marginTop: '10px' } },
          '登记后状态为「登记」，学生返校点「销假」变「已销假」；可上传一张请假条照片留档。',
          h('br'),
          '也可以直接在对话里发请假条（班级 / 姓名 / 日期 / 原因，含电话、体温更好），AI 会调用 edu_leave_register 自动登记到本页。'),
        h('p', { className: 'edu-wb-note', style: { marginTop: '4px' } },
          '点右上「对话模板」可复制登记 / 销假 / 取消请假三种模板，改好班级姓名发出去即可，不用回面板点按钮。'),
      );

      let tableBody;
      if (!classes.length) tableBody = h('p', { className: 'edu-wb-muted' }, '请先在「班级」页签建立班级。');
      else if (rows === null) tableBody = h('p', { className: 'edu-wb-muted' }, '加载中…');
      else if (!total) tableBody = (rows && rows.length)
        ? h('p', { className: 'edu-rec-empty' }, '没有符合筛选条件的请假记录，可点「清空筛选」查看全部。')
        : h('p', { className: 'edu-rec-empty' }, '该班级还没有请假记录。');
      else tableBody = [
        h('table', { className: 'edu-wb-table', key: 't' },
          h('thead', null, h('tr', null,
            h('th', { style: { width: '34px' } }, h('input', { type: 'checkbox', checked: allChecked, onChange: toggleAll })),
            h('th', null, '学生'),
            h('th', null, '开始日期'),
            h('th', null, '结束日期'),
            h('th', null, '请假事由'),
            h('th', { style: { textAlign: 'center' } }, '附件'),
            h('th', null, '备注'),
            h('th', null, '状态'),
            h('th', null, '操作'))),
          h('tbody', null, visible.map(rowOf))),
        h('div', { key: 'pg', className: 'edu-rec-pager' },
          h('span', { className: 'edu-wb-muted' },
            '共 ' + total + ' 条 · 第 ' + current + ' / ' + maxPage + ' 页' + (filterLabel ? ' · ' + filterLabel : '')),
          h('button', { className: 'edu-wb-btn sm plain', disabled: current <= 1, onClick: () => setPage(current - 1) }, '上一页'),
          h('button', { className: 'edu-wb-btn sm plain', disabled: current >= maxPage, onClick: () => setPage(current + 1) }, '下一页')),
      ];

      const table = h('div', { className: 'edu-wb-card', key: 'table' },
        h('h2', null, '请假记录'),
        err ? h('p', { className: 'edu-wb-note', style: { color: '#d93026' } }, err) : null,
        tableBody,
      );

      const existingPhoto = draft ? (draft.image || (draft.id && draft.hasPhoto
        ? API + '/leaves/photo?id=' + encodeURIComponent(draft.id) + '&t=' + Date.now()
        : '')) : '';

      const photoRow = draft
        ? h('div', { className: 'edu-wb-field' },
          h('label', null, '请假条照片'),
          h('input', { type: 'file', accept: 'image/*', onChange: (e) => pickPhoto(e.target.files && e.target.files[0]) }),
          existingPhoto ? h('div', { style: { marginTop: '6px' } },
            h('img', { className: 'edu-leave-thumb', style: { width: '80px', height: '80px' }, src: existingPhoto })) : null,
          h('p', { className: 'edu-wb-note' }, '支持上传一张请假条照片（JPG / PNG 等），大小不超过 3MB。'))
        : null;

      const modal = draft ? h('div', { className: 'edu-backdrop', onClick: () => setDraft(null) },
        h('div', { className: 'edu-modal', onClick: (e) => e.stopPropagation() },
          h('h3', null, draft.id ? '编辑请假' : '登记请假'),
          h('div', { className: 'edu-wb-row' },
            h(Field, { label: '学生（必填）' },
              h('select', {
                value: draft.studentId,
                onChange: (e) => setDraft({ ...draft, studentId: e.target.value }),
              },
              h('option', { value: '' }, '请选择学生'),
              roster.map((s) => h('option', { key: s.id, value: s.id }, (s.no ? s.no + ' ' : '') + s.name))))),
          h('div', { className: 'edu-wb-row' },
            h(Field, { label: '开始日期（必填）' },
              h('input', { type: 'date', value: draft.startDate, onChange: (e) => setDraft({ ...draft, startDate: e.target.value }) })),
            h(Field, { label: '结束日期' },
              h('input', { type: 'date', value: draft.endDate, onChange: (e) => setDraft({ ...draft, endDate: e.target.value }) }))),
          h('div', { className: 'edu-wb-row' },
            h(Field, { label: '请假事由（必填）' },
              h('input', {
                value: draft.reason,
                onChange: (e) => setDraft({ ...draft, reason: e.target.value }),
                placeholder: '如：感冒发烧，需居家休息',
              }))),
          photoRow,
          h('div', { className: 'edu-wb-row' },
            h(Field, { label: '备注' },
              h('textarea', {
                value: draft.remark,
                onChange: (e) => setDraft({ ...draft, remark: e.target.value }),
                placeholder: '可选，如：补交材料说明等',
              }))),
          h('div', { className: 'edu-modal-foot' },
            h('button', { className: 'edu-wb-btn sm plain', onClick: () => setDraft(null) }, '取消'),
            h('button', { className: 'edu-wb-btn sm', disabled: saving, onClick: save }, saving ? '保存中…' : '确定')),
        )) : null;

      const previewModal = preview ? h('div', { className: 'edu-backdrop', onClick: () => setPreview(null) },
        h('div', {
          className: 'edu-modal',
          style: { width: 'auto', maxWidth: '86vw', textAlign: 'center' },
          onClick: (e) => e.stopPropagation(),
        },
        h('h3', null, preview.studentName + ' · ' + preview.startDate + ' 请假条'),
        h('img', { className: 'edu-leave-photo', src: API + '/leaves/photo?id=' + encodeURIComponent(preview.id) }),
        )) : null;

      const tplModal = tplOpen
        ? h(TemplateModal, {
          key: 'tpl',
          items: LEAVE_TEMPLATES,
          note: '复制后发到对话框，把班级、姓名、日期换成真实值即可：登记→新增一条，销假→改成「已销假」保留记录，取消→删除该条（不可逆）。',
          onClose: () => setTplOpen(false),
          onToast: say,
        })
        : null;

      return [head, table, modal, previewModal, tplModal, toast ? h(Toast, { key: 'toast', msg: toast, onDone: () => setToast(null) }) : null];
    }

    /* ---------------- 发起记录（备课 / 命题 / 学情共用） ---------------- */
    function RecordList({ module, tick }) {
      const [rows, setRows] = useState(null);
      const [err, setErr] = useState('');
      const [toast, setToast] = useState(null);
      const [page, setPage] = useState(1);
      const PAGE_SIZE = 10;

      const load = useCallback(async () => {
        try {
          const r = await getJSON(API + '/records?module=' + encodeURIComponent(module));
          setRows(r.records || []);
          setErr('');
        } catch (e) { setRows([]); setErr(errText(e)); }
      }, [module]);
      useEffect(() => { setPage(1); load(); }, [load, tick]);

      const say = (text, isErr) => setToast({ key: Date.now(), text, err: !!isErr });

      /* 进入会话：客户端 uiWorkspace.openSession（与左侧会话列表同一条链路） */
      const openSession = (rec) => {
        const w = hosts.uiWorkspace;
        if (!rec.sessionId) { say('这条记录没有关联会话（当时未能自动开对话）', true); return; }
        if (w && typeof w.openSession === 'function') {
          try { w.openSession(rec.sessionId); return; } catch (e) { /* 降级到提示 */ }
        }
        say('当前环境无法切换会话，请在左侧会话列表里选择', true);
      };

      /* 打开产物目录：① remote.session.openWorkspacePath（官方通道）② 宿主 reveal 兜底 */
      const openDir = async (rec) => {
        const remote = hosts.remote;
        const sess = remote && remote.session;
        if (sess && typeof sess.openWorkspacePath === 'function' && rec.absDir) {
          try {
            const r = await sess.openWorkspacePath({ path: rec.absDir, action: 'reveal' });
            if (r && (r.ok || r.opened)) return;
          } catch (e) { /* 落到宿主兜底 */ }
        }
        try {
          const r = await postJSON(API + '/records/reveal', { id: rec.id });
          if (!r || !r.ok) say((r && r.reason) || '无法打开产物目录', true);
        } catch (e) { say(errText(e), true); }
      };

      const remove = async (rec) => {
        try {
          const ok = typeof window === 'undefined' || !window.confirm
            ? true
            : window.confirm('删除这条发起记录？（产物文件不会被删除）');
          if (!ok) return;
          await postJSON(API + '/records/delete', { id: rec.id });
          await load();
        } catch (e) { say(errText(e), true); }
      };

      /* 打开课堂素材：交给系统默认浏览器（html 双击即开，无需起服务） */
      const openMaterial = async (rec, m) => {
        try {
          const r = await postJSON(API + '/records/material/open', { id: rec.id, name: m.name });
          if (!r || !r.ok) say((r && r.reason) || '无法打开素材', true);
        } catch (e) { say(errText(e), true); }
      };

      const fmtTime = (iso) => {
        const d = new Date(iso);
        if (isNaN(d.getTime())) return String(iso || '');
        const p = (n) => String(n).padStart(2, '0');
        return (d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
      };

      const total = rows ? rows.length : 0;
      const maxPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
      const current = Math.min(page, maxPage);
      const visible = rows ? rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE) : [];

      const rowOf = (rec) => {
        const info = h('td', null,
          h('div', { style: { fontWeight: 500 } }, rec.title || rec.action),
          rec.summary ? h('div', { className: 'edu-rec-sub' }, rec.summary) : null,
          rec.relDir ? h('div', { className: 'edu-rec-path' },
            rec.relDir + (rec.dirExists ? '' : '（目录已删除）')) : null,
          rec.materialDir ? h('div', { className: 'edu-rec-path' },
            '材料：' + rec.materialDir + (rec.materialExists ? '' : '（已不存在）')) : null,
          (rec.materials && rec.materials.length) ? h('div', { className: 'edu-rec-mats' },
            h('span', { className: 'edu-rec-mats-label' }, '课堂素材'),
            rec.materials.map((m) => h('button', {
              className: 'edu-rec-mat',
              key: m.name,
              title: m.rel,
              onClick: () => openMaterial(rec, m),
            }, m.name))) : null,
        );
        const ops = h('div', { className: 'edu-rec-ops' },
          h('button', {
            className: 'edu-wb-btn sm plain',
            disabled: !rec.sessionId,
            title: rec.sessionId ? '打开这次任务的会话' : '该记录没有关联会话',
            onClick: () => openSession(rec),
          }, '会话'),
          h('button', { className: 'edu-wb-btn sm plain', onClick: () => openDir(rec) }, '产物目录'),
          h('button', { className: 'edu-wb-btn sm danger', onClick: () => remove(rec) }, '删除'),
        );
        return h('tr', { key: rec.id },
          h('td', { className: 'edu-rec-time' }, fmtTime(rec.createdAt)),
          info,
          h('td', { style: { width: '196px' } }, ops),
        );
      };

      let body;
      if (rows === null) body = h('p', { className: 'edu-wb-muted' }, '加载中…');
      else if (!rows.length) body = h('p', { className: 'edu-rec-empty' }, '还没有记录：点上面的按钮交给 AI，每次发起都会在这里留一条。');
      else body = [
        /* 表格与分页条必须是同级节点：div 不能作为 table 的子元素，否则浏览器会打乱布局 */
        h('table', { className: 'edu-wb-table edu-rec', key: 't' },
          h('thead', null, h('tr', null,
            h('th', { style: { width: '86px' } }, '时间'),
            h('th', null, '记录'),
            h('th', { style: { width: '196px' } }, '操作'))),
          h('tbody', null, visible.map(rowOf))),
        h('div', { key: 'pg', className: 'edu-rec-pager' },
          h('span', { className: 'edu-wb-muted' }, '共 ' + total + ' 条 · 第 ' + current + ' / ' + maxPage + ' 页'),
          h('button', { className: 'edu-wb-btn sm plain', disabled: current <= 1, onClick: () => setPage(current - 1) }, '上一页'),
          h('button', { className: 'edu-wb-btn sm plain', disabled: current >= maxPage, onClick: () => setPage(current + 1) }, '下一页')),
      ];

      return h('div', { className: 'edu-wb-card' },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
          h('h2', { style: { flex: 1, margin: 0 } }, '发起记录'),
          h('button', { className: 'edu-wb-btn sm plain', onClick: load }, '刷新')),
        err ? h('p', { className: 'edu-wb-note', style: { color: '#d93026' } }, err) : null,
        body,
        toast ? h(Toast, { msg: toast, onDone: () => setToast(null) }) : null,
      );
    }

    /* ---------------- 未就绪页 ---------------- */
    function NotReady({ onRetry }) {
      return h('div', { className: 'edu-wb-empty' },
        h('h2', null, '工作台未就绪'),
        h('p', { className: 'edu-wb-note' }, '宿主接口暂不可达（可能插件刚安装、宿主未重启）。'),
        h('button', { className: 'edu-wb-btn ghost', onClick: onRetry }, '重试'),
      );
    }

    /* ---------------- 主面板 ---------------- */
    function PanelApp() {
      const [tab, setTab] = useState('today');
      const [status, setStatus] = useState(null);
      const [ready, setReady] = useState('probing');
      const [meta, setMeta] = useState(null);
      const [ui, setUi] = useState({ hiddenTabs: [] });
      /* 全局班级：今日 / 座位 / 提问器 / 离堂条 / 课程表 / 请假 共用，切换后各自重新拉数据 */
      const [classes, setClasses] = useState([]);
      const [classId, setClassId] = useState(() => {
        try { return localStorage.getItem('edu-wb-class') || ''; } catch (e) { return ''; }
      });
      const { busy, msg, run } = useSubmit();
      const [recordsTick, setRecordsTick] = useState(0);

      const loadClasses = useCallback(async () => {
        try {
          const r = await getJSON(API + '/classes');
          const list = (r.classes || []).filter((c) => !c.archived);
          setClasses(list);
          setClassId((cur) => (cur && list.some((c) => c.id === cur) ? cur : (list[0] ? list[0].id : '')));
        } catch (e) { /* 各页自带错误提示，这里静默 */ }
      }, []);
      const pickClass = (cid) => {
        setClassId(cid);
        try { localStorage.setItem('edu-wb-class', cid); } catch (e) { /* ignore */ }
      };
      useEffect(() => { loadClasses(); }, [loadClasses]);
      /* 切到用到班级的页签时刷新一次名单（班级页新增/归档后能立刻反映） */
      useEffect(() => {
        if (['today', 'classes', 'seats', 'quiz', 'exit', 'schedule', 'leaves'].includes(tab)) loadClasses();
      }, [tab, loadClasses]);

      const probe = useCallback(async () => {
        try {
          const [s, m, st] = await Promise.all([
            getJSON(API + '/status'), getJSON(API + '/meta'), getJSON(API + '/settings'),
          ]);
          setStatus(s); setMeta(m); setReady('ready');
          setUi({ hiddenTabs: (st && st.ui && st.ui.hiddenTabs) || [] });
        } catch (e) { setReady('down'); }
      }, []);
      useEffect(() => { probe(); }, [probe]);

      const submit = (body) => run(async () => {
        const r = await postJSON(API + '/handoff', body);
        setRecordsTick((n) => n + 1);
        if (r.ok && r.sessionId) return '已开新对话并下发「' + (r.actionLabel || '任务') + '」，记录已生成';
        return r.prompt ? '无法自动开对话：请把任务文本手动粘贴到对话框。' : String(r.reason || '已提交');
      });

      /* 顺序：今日 → 座位 → 课程表 → 请假 → 备课 → 命题 → 学情 → 班级 → 设置；
         其中座位/课程表/请假/备课/命题/学情可在「设置 → 功能入口」里隐藏 */
      const ALL_TABS = [
        ['today', '今日'], ['tasks', '任务'], ['seats', '座位'], ['quiz', '提问器'], ['exit', '离堂条'], ['schedule', '课程表'], ['leaves', '请假'],
        ['lesson', '备课'], ['exam', '命题'], ['analysis', '学情'], ['classes', '班级'], ['settings', '设置'],
      ];
      const hidden = ui.hiddenTabs || [];
      const TABS = ALL_TABS.filter(([id]) => !hidden.includes(id));

      /* 当前页签被隐藏时回到「今日」 */
      useEffect(() => {
        if (!TABS.some(([id]) => id === tab)) setTab('today');
      }, [ui.hiddenTabs]);

      let body;
      if (ready === 'probing') body = h('div', { className: 'edu-wb-empty' }, h('p', null, '正在连接工作台…'));
      else if (ready === 'down') body = h(NotReady, { onRetry: probe });
      else body = [
        tab === 'today' ? h(TodayView, { key: 't', status, ui, onGoTab: setTab, onRefresh: probe, classId, classes }) : null,
        tab === 'tasks' ? h(TasksView, { key: 'tk' }) : null,
        tab === 'classes' ? h(ClassView, { key: 'c' }) : null,
        tab === 'seats' ? h(SeatView, { key: 's', classId, classes }) : null,
        tab === 'quiz' ? h(QuizView, { key: 'q', classId, classes }) : null,
        tab === 'exit' ? h(ExitView, { key: 'ex', classId, classes }) : null,
        tab === 'schedule' ? h(ScheduleView, { key: 'sc', classId, classes }) : null,
        tab === 'leaves' ? h(LeaveView, { key: 'lv', classId, classes }) : null,
        tab === 'lesson' ? h(LessonView, { key: 'l', busy, onSubmit: submit, tick: recordsTick }) : null,
        tab === 'exam' ? h(ExamView, { key: 'e', busy, onSubmit: submit, tick: recordsTick }) : null,
        tab === 'analysis' ? h(AnalysisView, { key: 'a', busy, onSubmit: submit, tick: recordsTick }) : null,
        tab === 'settings' ? h(SettingsView, { key: 'st', ui, onUiChange: setUi }) : null,
      ];

      return h('div', { className: 'edu-wb' },
        h('div', { className: 'edu-wb-header' },
          h('select', {
            className: 'edu-wb-classpick',
            value: classId,
            title: '全局班级：今日 / 座位 / 提问器 / 离堂条 / 课程表 / 请假 都按这个班显示',
            onChange: (e) => pickClass(e.target.value),
          },
          classes.length
            ? classes.map((c) => h('option', { key: c.id, value: c.id }, c.name))
            : h('option', { value: '' }, '（暂无班级）')),
          h('h1', null, '教学工作台'),
          h('span', { className: 'sub' }, (meta && meta.version) ? ('v' + meta.version) : ''),
        ),
        h('div', { className: 'edu-wb-tabs' },
          TABS.map(([id, label]) => h('button', {
            key: id, className: tab === id ? 'active' : '', onClick: () => setTab(id),
          }, label)),
        ),
        body,
        msg ? h(Toast, { msg, onDone: () => setMsg(null) }) : null,
      );
    }

    /* ---------------- 侧边栏图标 ---------------- */
    const Icon = function (props) {
      const size = props && Number(props.size) > 0 ? Number(props.size) : 16;
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true',
        stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
      },
        /* 打开的书本 */
        h('path', { d: 'M12 6c-1.8-1.6-4.4-2-7-2v13c2.6 0 5.2.4 7 2 1.8-1.6 4.4-2 7-2V4c-2.6 0-5.2.4-7 2z' }),
        h('path', { d: 'M12 6v13' }));
    };

    return {
      /* 必须声明依赖：apply 早于 slots 就绪时面板会注册失败 */
      inject: ['slots'],
      apply(ctx) {
        const svc = (n) => {
          try { const v = ctx[n]; if (v !== undefined && v !== null) return v; } catch (e) { /* ignore */ }
          try { return ctx.get ? ctx.get(n) : undefined; } catch (e) { return undefined; }
        };
        const slots = svc('slots');
        hosts.uiWorkspace = svc('uiWorkspace');
        hosts.remote = svc('remote');
        let styleEl = null;
        try {
          styleEl = document.createElement('style');
          styleEl.setAttribute('data-plugin', 'edu-workbench');
          styleEl.textContent = CSS;
          document.head.appendChild(styleEl);
        } catch (e) { /* ignore */ }
        const disposeStyle = () => {
          try { if (styleEl && styleEl.parentNode) styleEl.parentNode.removeChild(styleEl); } catch (e) { /* ignore */ }
        };

        try {
          if (slots && typeof slots.inject === 'function') {
            slots.inject('sidebar.panellist', function () {
              return slots.register({ name: 'sidebar.panellist', id: 'eduworkbench', order: 34, label: function () { return '教学工作台'; } }, Icon);
            });
            slots.inject('main', function () {
              return slots.register({ name: 'main', key: 'eduworkbench' }, function () { return h(PanelApp, null); });
            });
          } else {
            try { console.error('[edu-workbench] slots 服务不可用，面板未注册'); } catch (e) { /* ignore */ }
          }
        } catch (e) {
          try { console.error('[edu-workbench] 面板注册失败', e); } catch (e2) { /* ignore */ }
        }
        try { if (ctx.effect) ctx.effect(function () { return disposeStyle; }, 'edu-workbench: styles'); } catch (e) { /* ignore */ }
      },
    };
  },
});
