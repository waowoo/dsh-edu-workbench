/**
 * 教学工作台（dsh-edu-workbench）· 宿主半
 *
 * 能力
 * - HTTP 路由 /edu-workbench/api/*：status · meta · today · handoff
 * - agent 工具：edu_workbench_status 等对话式教学工具
 * - 系统提示词注入：教学工作台编排声明 + 教学助手约定
 * - 10 个教学技能（skills/）随包注册，不依赖外部技能包
 * - 「交给 AI」：按任务模板（备课 / 命题 / 学情）开新会话并下发结构化任务
 *
 * 约束（对齐 dsh-fde 的兼容策略）：
 * - 硬依赖只有 tools 与 systemPrompt（dsh-base 自带，所有载体都有）；
 * - webServer / sessionController / workspaceRegistry / skills 等懒取，缺失就降级；
 * - 运行时不 import @deepseek-ai/*，一律 ctx.get(...) / ctx.<svc> 取服务。
 */
import { existsSync, readdirSync, mkdirSync, writeFileSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, resolve, basename } from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { registerEduSkills } from './skills-provider.js';

const name = 'edu-workbench';
const inject = ['tools', 'systemPrompt'];

/** 版本号以 package.json 为唯一真源，避免发版时多处手工同步。 */
const PKG_VERSION = (() => {
  try { return createRequire(import.meta.url)('./package.json').version; }
  catch { return '0.24.0'; }
})();

const text = (t) => [{ type: 'text', text: t }];

function json(res, status, payload, headers) {
  try {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (headers) for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
    res.end(JSON.stringify(payload));
  } catch { /* 已发送 */ }
}

function qs(req) {
  const u = new URL(req.url || '/', 'http://localhost');
  const o = {};
  for (const [k, v] of u.searchParams) o[k] = v;
  return o;
}

function readJsonBody(req, maxBytes = 200000) {
  return new Promise((resolveBody, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) { reject(new Error('请求体过大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) { resolveBody({}); return; }
      try { resolveBody(JSON.parse(raw)); } catch { reject(new Error('JSON 解析失败')); }
    });
    req.on('error', reject);
  });
}

function svcOfImpl(ctx, n) {
  try { if (ctx[n] && typeof ctx[n] === 'object') return ctx[n]; } catch { /* 忽略 */ }
  try { return typeof ctx.get === 'function' ? ctx.get(n) : undefined; } catch { return undefined; }
}

const LOCAL_HOST_RE = /^(127\.0\.0\.1|localhost|\[?::1\]?)$/i;
const LOCAL_SCHEME_RE = /^(dsh-app|app):/i; /* Electron 桌面壳自定义协议 */

/** 无 connection 服务（或服务不可注入）时的最小来源护栏（桌面 / 本机场景）。 */
function fallbackFence(req) {
  const h = (req && req.headers) || {};
  const hostRaw = String(h.host || '').trim().toLowerCase();
  if (hostRaw && !LOCAL_HOST_RE.test(hostRaw.split(':')[0].replace(/^\[|\]$/g, ''))) return 403;
  if (String(h['sec-fetch-site'] || '').toLowerCase() === 'cross-site') return 403;
  const origin = String(h.origin || '').trim();
  if (origin && !LOCAL_SCHEME_RE.test(origin)) {
    try {
      const o = new URL(origin);
      if (!LOCAL_HOST_RE.test(o.hostname.toLowerCase())) return 403;
      if (hostRaw && o.host.toLowerCase() !== hostRaw) return 403;
    } catch { return 403; }
  }
  return 0;
}

function makeGuard(ctx) {
  let warned = false;
  return function guard(req, res, opts = {}) {
    const methods = Array.isArray(opts.methods) && opts.methods.length ? opts.methods : ['GET'];
    const method = String((req && req.method) || 'GET').toUpperCase();
    if (!methods.includes(method)) {
      json(res, 405, { ok: false, reason: 'Method Not Allowed' }, { Allow: methods.join(', ') });
      return false;
    }
    const conn = svcOfImpl(ctx, 'connection');
    if (conn && typeof conn.admit === 'function') {
      let admission = null;
      let admitThrew = false;
      try { admission = conn.admit(req); } catch { admitThrew = true; }
      if (!admitThrew && admission && typeof admission === 'object' && 'rejection' in admission) {
        const code = admission.rejection === 401 ? 401 : 403;
        json(res, code, { ok: false, reason: code === 401 ? '未授权：需要浏览器会话' : '来源不可信' });
        return false;
      }
      if (admitThrew && fallbackFence(req)) {
        /* connection 未声明 inject 时属性访问受限：降级为本地来源护栏。
         * 本载体（webServer）已在上游对未认证请求返回 401，此处只补来源校验。 */
        json(res, 403, { ok: false, reason: '来源不可信' });
        return false;
      }
    } else {
      if (!warned) {
        warned = true;
        try { ctx.logger?.warn?.('edu-workbench: 未挂载 connection，路由处于无鉴权 fallback（仅 Host/Origin fence）'); } catch { /* 忽略 */ }
      }
      if (fallbackFence(req)) { json(res, 403, { ok: false, reason: '来源不可信' }); return false; }
    }
    if (opts.json && method === 'POST') {
      const ct = String(((req && req.headers) || {})['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (ct !== 'application/json') {
        json(res, 415, { ok: false, reason: 'Content-Type 必须为 application/json' });
        return false;
      }
    }
    return true;
  };
}

/* ---------------- 工作区与教学目录 ---------------- */

/** 工作区根探测：当前会话工作区 → 注册表首个工作区 → cwd。 */
function workspaceRoot(ctx) {
  const reg = svcOfImpl(ctx, 'workspaceRegistry');
  /* 1) 当前会话所属工作区（面板外的会话场景） */
  try {
    const sc = svcOfImpl(ctx, 'sessionController');
    const cur = sc && typeof sc.current === 'function' ? sc.current() : undefined;
    const wid = cur && (cur.workspaceId || cur.workspace?.id);
    if (wid && reg && typeof reg.get === 'function') {
      const w = reg.get(wid);
      if (w && w.path) return { root: w.path, how: '当前会话工作区' };
    }
    const p = cur && (cur.workspacePath || cur.workspace?.path);
    if (p) return { root: p, how: '当前会话' };
  } catch { /* 下一个 */ }
  /* 2) 注册表顺序（默认工作区在最前） */
  try {
    const list = reg && typeof reg.list === 'function' ? reg.list() : [];
    const hit = list.find((w) => w && w.path);
    if (hit) return { root: hit.path, how: '默认工作区' };
  } catch { /* 忽略 */ }
  return { root: process.cwd(), how: 'cwd 兜底' };
}

const TEACHING_DIR = 'teaching';

/** 教学目录统计：<工作区>/teaching/ 下的课次文件夹与文件数。 */
function teachingStats(root) {
  const dir = join(root, TEACHING_DIR);
  if (!existsSync(dir)) return { dir, exists: false, courses: 0, files: 0 };
  let courses = 0;
  let files = 0;
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    if (name.isDirectory()) courses += 1;
    else if (name.isFile()) files += 1;
  }
  return { dir, exists: true, courses, files };
}

/* ---------------- 班级数据库（node:sqlite，零依赖） ---------------- */

const require_ = createRequire(import.meta.url);
let SqliteCtor = null;
try { ({ DatabaseSync: SqliteCtor } = require_('node:sqlite')); } catch { SqliteCtor = null; }

const DB_DIR = join('teaching', '.workbench');
const DB_FILE = 'edu-workbench.db';
const dbCache = new Map(); /* 绝对路径 → DatabaseSync */

function dbPathOf(root) { return join(root, DB_DIR, DB_FILE); }

function nowIso() { return new Date().toISOString(); }

function newId(prefix) {
  return prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

/** 打开（并按需初始化）工作区数据库；同一路径复用连接。 */
function openDb(root) {
  if (!SqliteCtor) throw new Error('当前运行时没有 node:sqlite（需要 Node 22.5+）');
  const file = dbPathOf(root);
  const cached = dbCache.get(file);
  if (cached) return cached;
  mkdirSync(dirname(file), { recursive: true });
  const db = new SqliteCtor(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS classes (
      id TEXT PRIMARY KEY,
      class_no TEXT NOT NULL DEFAULT '',
      enroll_year TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS students (
      id TEXT PRIMARY KEY,
      class_id TEXT NOT NULL,
      no TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      sex TEXT NOT NULL DEFAULT '',
      birth_date TEXT NOT NULL DEFAULT '',
      guardian TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_students_class ON students(class_id);
    CREATE TABLE IF NOT EXISTS seat_layouts (
      class_id TEXT PRIMARY KEY,
      columns INTEGER NOT NULL DEFAULT 4,
      target_rows INTEGER NOT NULL DEFAULT 8,
      layout TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS schedule_items (
      id TEXT PRIMARY KEY,
      class_id TEXT NOT NULL,
      week_day INTEGER NOT NULL,
      period INTEGER NOT NULL,
      subject TEXT NOT NULL DEFAULT '',
      teacher TEXT NOT NULL DEFAULT '',
      room TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '#409eff',
      remark TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      UNIQUE(class_id, week_day, period)
    );
    CREATE TABLE IF NOT EXISTS schedule_configs (
      class_id TEXT PRIMARY KEY,
      morning INTEGER NOT NULL DEFAULT 4,
      afternoon INTEGER NOT NULL DEFAULT 3,
      remark TEXT NOT NULL DEFAULT '',
      times TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS handoff_records (
      id TEXT PRIMARY KEY,
      module TEXT NOT NULL,
      action TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      session_id TEXT NOT NULL DEFAULT '',
      rel_dir TEXT NOT NULL DEFAULT '',
      payload TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_handoff_module ON handoff_records(module, created_at DESC);
    CREATE TABLE IF NOT EXISTS leave_records (
      id TEXT PRIMARY KEY,
      class_id TEXT NOT NULL,
      student_id TEXT NOT NULL DEFAULT '',
      student_name TEXT NOT NULL DEFAULT '',
      start_date TEXT NOT NULL DEFAULT '',
      end_date TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL DEFAULT '',
      remark TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT '登记',
      image_path TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_leaves_class ON leave_records(class_id, start_date DESC);
    CREATE TABLE IF NOT EXISTS quiz_records (
      id TEXT PRIMARY KEY,
      class_id TEXT NOT NULL,
      student_id TEXT NOT NULL DEFAULT '',
      student_name TEXT NOT NULL DEFAULT '',
      asked_at TEXT NOT NULL,
      remark TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_quiz_class ON quiz_records(class_id, asked_at DESC);
    CREATE TABLE IF NOT EXISTS exit_tickets (
      id TEXT PRIMARY KEY,
      class_id TEXT NOT NULL,
      student_id TEXT NOT NULL DEFAULT '',
      student_name TEXT NOT NULL DEFAULT '',
      clear_text TEXT NOT NULL DEFAULT '',
      unclear_text TEXT NOT NULL DEFAULT '',
      level TEXT NOT NULL DEFAULT '懂了',
      ticket_date TEXT NOT NULL DEFAULT '',
      remark TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_exit_class ON exit_tickets(class_id, ticket_date DESC);
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      priority TEXT NOT NULL DEFAULT 'medium',
      status TEXT NOT NULL DEFAULT 'pending',
      due_date TEXT NOT NULL DEFAULT '',
      completed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tasks_state ON tasks(status, due_date);
  `);
  migrateClasses(db);
  migrateStudents(db);
  migrateHandoffRecords(db);
  dbCache.set(file, db);
  return db;
}

/** 学生字段扩展：出生日期 / 家长姓名 / 联系电话（v4）。 */
/** 发起记录扩展：材料数据目录（v0.13）。存在旧库时补列。 */
function migrateHandoffRecords(db) {
  const cols = db.prepare('PRAGMA table_info(handoff_records)').all().map((c) => c.name);
  if (!cols.includes('material_dir')) db.exec("ALTER TABLE handoff_records ADD COLUMN material_dir TEXT NOT NULL DEFAULT ''");
}

function migrateStudents(db) {
  const cols = db.prepare('PRAGMA table_info(students)').all().map((c) => c.name);
  if (!cols.includes('birth_date')) db.exec("ALTER TABLE students ADD COLUMN birth_date TEXT NOT NULL DEFAULT ''");
  if (!cols.includes('guardian')) db.exec("ALTER TABLE students ADD COLUMN guardian TEXT NOT NULL DEFAULT ''");
  if (!cols.includes('phone')) db.exec("ALTER TABLE students ADD COLUMN phone TEXT NOT NULL DEFAULT ''");
  const meta = db.prepare('SELECT value FROM meta WHERE key = ?').get('schema_version');
  if (!meta) db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('schema_version', '4');
  else if (Number(meta.value) < 4) db.prepare('UPDATE meta SET value = ? WHERE key = ?').run('4', 'schema_version');
}

/** 迁移到 v3：班级名称不再落库（读取时按 类型+入学年份+班级 实时计算）。 */
function migrateClasses(db) {
  const cols = db.prepare('PRAGMA table_info(classes)').all().map((c) => c.name);
  if (!cols.includes('class_no')) db.exec("ALTER TABLE classes ADD COLUMN class_no TEXT NOT NULL DEFAULT ''");
  if (!cols.includes('enroll_year')) db.exec("ALTER TABLE classes ADD COLUMN enroll_year TEXT NOT NULL DEFAULT ''");
  if (!cols.includes('kind')) db.exec("ALTER TABLE classes ADD COLUMN kind TEXT NOT NULL DEFAULT ''");
  if (!cols.includes('note')) db.exec("ALTER TABLE classes ADD COLUMN note TEXT NOT NULL DEFAULT ''");
  if (!cols.includes('archived_at')) db.exec("ALTER TABLE classes ADD COLUMN archived_at TEXT NOT NULL DEFAULT ''");
  if (cols.includes('name')) {
    /* 重建表：去掉 name 列与 grade/subject 残留列；名称一律由字段计算。 */
    db.exec(`
      CREATE TABLE classes_v3 (
        id TEXT PRIMARY KEY,
        class_no TEXT NOT NULL DEFAULT '',
        enroll_year TEXT NOT NULL DEFAULT '',
        kind TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO classes_v3 (id, class_no, enroll_year, kind, note, created_at, updated_at)
        SELECT id, class_no, enroll_year, kind, note, created_at, updated_at FROM classes;
      DROP TABLE classes;
      ALTER TABLE classes_v3 RENAME TO classes;
    `);
  }
  const meta = db.prepare('SELECT value FROM meta WHERE key = ?').get('schema_version');
  if (!meta) db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('schema_version', '3');
  else if (Number(meta.value) < 3) db.prepare('UPDATE meta SET value = ? WHERE key = ?').run('3', 'schema_version');
}

function closeDbs() {
  for (const db of dbCache.values()) { try { db.close(); } catch { /* 忽略 */ } }
  dbCache.clear();
}

/* ---- 班级命名（类型 + 入学年份 → 年级；学年以 9 月为界） ---- */

const CLASS_KINDS = {
  '幼儿园': ['小班', '中班', '大班'],
  '小学': ['一年级', '二年级', '三年级', '四年级', '五年级', '六年级'],
  '初中': ['一年级', '二年级', '三年级'],
  '高中': ['一年级', '二年级', '三年级'],
};

function currentSchoolYear() {
  const d = new Date();
  return d.getMonth() >= 8 ? d.getFullYear() : d.getFullYear() - 1;
}

function normalizeClassNo(v) {
  return String(v === undefined || v === null ? '' : v).trim().replace(/[()（）\s]/g, '').replace(/班$/, '');
}

function normalizeKind(v) {
  const k = String(v || '').trim();
  return Object.prototype.hasOwnProperty.call(CLASS_KINDS, k) ? k : '';
}

function gradeLabelOf(kind, enrollYear) {
  const steps = CLASS_KINDS[kind];
  if (!steps) return '';
  const y = Number(enrollYear);
  if (!Number.isFinite(y) || y <= 0) return '';
  const offset = currentSchoolYear() - y;
  if (offset < 0) return steps[0];
  if (offset >= steps.length) return '已毕业';
  return steps[offset];
}

/** 名称规则：类型 + 年级 + (班级号) + 班，如「小学一年级(13)班」。 */
function classNameOf(kind, enrollYear, classNo) {
  const grade = gradeLabelOf(kind, enrollYear);
  const no = normalizeClassNo(classNo);
  return `${kind}${grade}${no ? '(' + no + ')' : ''}班`;
}

/* ---- 班级 / 学生操作 ---- */

function classView(r, studentCount) {
  const kind = r.kind || '';
  const enrollYear = r.enroll_year || '';
  const classNo = r.class_no || '';
  /* 名称不落库：每次读取按当前学年计算（跨年后自动升级） */
  const name = (kind && enrollYear)
    ? classNameOf(kind, enrollYear, classNo)
    : (classNo ? '班级(' + classNo + ')' : '未命名班级');
  return {
    id: r.id,
    name,
    kind, enrollYear, classNo,
    note: r.note || '',
    archived: !!r.archived_at,
    archivedAt: r.archived_at || '',
    ...(studentCount === undefined ? {} : { studentCount }),
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

/**
 * 班级列表。
 * @param options.includeArchived 默认 true（班级页需要看到归档班级以便恢复）；下拉/匹配用 false。
 */
function listClasses(db, options = {}) {
  const includeArchived = options.includeArchived !== false;
  const rows = db.prepare(`
    SELECT c.*, (SELECT COUNT(*) FROM students s WHERE s.class_id = c.id) AS student_count
    FROM classes c ${includeArchived ? '' : "WHERE c.archived_at = ''"} ORDER BY c.created_at DESC
  `).all();
  return rows.map((r) => classView(r, Number(r.student_count) || 0));
}

/** 未归档班级（下拉选项、对话匹配都只看这些）。 */
function activeClasses(db) {
  return listClasses(db, { includeArchived: false });
}

/** 归档 / 恢复班级。 */
function setClassArchived(db, id, archived) {
  const cls = findClass(db, id);
  if (!cls) throw new Error('班级不存在');
  const now = nowIso();
  db.prepare('UPDATE classes SET archived_at = ?, updated_at = ? WHERE id = ?')
    .run(archived ? now : '', now, cls.id);
  return findClass(db, cls.id);
}

function findClass(db, id) {
  const r = db.prepare('SELECT * FROM classes WHERE id = ?').get(String(id || ''));
  return r ? classView(r) : null;
}

function createClass(db, input = {}) {
  const kind = normalizeKind(input.kind);
  const enrollYear = String(input.enrollYear || '').trim();
  const classNo = normalizeClassNo(input.classNo);
  const note = String(input.note || '').trim();
  if (!kind) throw new Error('请选择类型（幼儿园 / 小学 / 初中 / 高中）');
  if (!/^\d{4}$/.test(enrollYear)) throw new Error('入学年份需为 4 位数字，如 2026');
  if (!classNo) throw new Error('请填写班级（如 13）');
  const now = nowIso();
  const id = newId('cls');
  db.prepare('INSERT INTO classes (id, class_no, enroll_year, kind, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, classNo, enrollYear, kind, note, now, now);
  return findClass(db, id);
}

function updateClass(db, id, patch = {}) {
  const cur = findClass(db, id);
  if (!cur) throw new Error('班级不存在');
  const kind = patch.kind === undefined ? cur.kind : normalizeKind(patch.kind);
  const enrollYear = patch.enrollYear === undefined ? cur.enrollYear : String(patch.enrollYear).trim();
  const classNo = patch.classNo === undefined ? cur.classNo : normalizeClassNo(patch.classNo);
  const note = patch.note === undefined ? cur.note : String(patch.note).trim();
  if (!kind) throw new Error('请选择类型（幼儿园 / 小学 / 初中 / 高中）');
  if (!/^\d{4}$/.test(enrollYear)) throw new Error('入学年份需为 4 位数字，如 2026');
  if (!classNo) throw new Error('请填写班级（如 13）');
  db.prepare('UPDATE classes SET class_no = ?, enroll_year = ?, kind = ?, note = ?, updated_at = ? WHERE id = ?')
    .run(classNo, enrollYear, kind, note, nowIso(), cur.id);
  return findClass(db, cur.id);
}

function deleteClass(db, id) {
  const cur = findClass(db, id);
  if (!cur) throw new Error('班级不存在');
  db.prepare('DELETE FROM students WHERE class_id = ?').run(cur.id);
  db.prepare('DELETE FROM classes WHERE id = ?').run(cur.id);
  return { id: cur.id, name: cur.name };
}

function listStudents(db, classId) {
  return db.prepare('SELECT * FROM students WHERE class_id = ? ORDER BY no, name').all(String(classId || '')).map((r) => ({
    id: r.id, classId: r.class_id, no: r.no, name: r.name, sex: r.sex,
    birthDate: r.birth_date || '', guardian: r.guardian || '', phone: r.phone || '',
    note: r.note,
    createdAt: r.created_at, updatedAt: r.updated_at,
  }));
}

function addStudent(db, classId, s = {}) {
  if (!findClass(db, classId)) throw new Error('班级不存在');
  const name = String(s.name || '').trim();
  if (!name) throw new Error('请填写学生姓名');
  const now = nowIso();
  const id = newId('stu');
  db.prepare(`INSERT INTO students (id, class_id, no, name, sex, birth_date, guardian, phone, note, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, String(classId), String(s.no || '').trim(), name, String(s.sex || '').trim(),
      String(s.birthDate || '').trim(), String(s.guardian || '').trim(), String(s.phone || '').trim(),
      String(s.note || '').trim(), now, now);
  db.prepare('UPDATE classes SET updated_at = ? WHERE id = ?').run(now, String(classId));
  return listStudents(db, classId).find((x) => x.id === id);
}

function updateStudent(db, id, patch = {}) {
  const cur = db.prepare('SELECT * FROM students WHERE id = ?').get(String(id || ''));
  if (!cur) throw new Error('学生不存在');
  const name = patch.name === undefined ? cur.name : String(patch.name).trim() || cur.name;
  db.prepare(`UPDATE students SET no = ?, name = ?, sex = ?, birth_date = ?, guardian = ?, phone = ?, note = ?, updated_at = ?
    WHERE id = ?`).run(
    patch.no === undefined ? cur.no : String(patch.no).trim(),
    name,
    patch.sex === undefined ? cur.sex : String(patch.sex).trim(),
    patch.birthDate === undefined ? (cur.birth_date || '') : String(patch.birthDate).trim(),
    patch.guardian === undefined ? (cur.guardian || '') : String(patch.guardian).trim(),
    patch.phone === undefined ? (cur.phone || '') : String(patch.phone).trim(),
    patch.note === undefined ? cur.note : String(patch.note).trim(),
    nowIso(), cur.id,
  );
  return listStudents(db, cur.class_id).find((x) => x.id === cur.id);
}

function removeStudent(db, id) {
  const cur = db.prepare('SELECT * FROM students WHERE id = ?').get(String(id || ''));
  if (!cur) throw new Error('学生不存在');
  db.prepare('DELETE FROM students WHERE id = ?').run(cur.id);
  return { id: cur.id, name: cur.name };
}

/* ---- 座位表 ---- */

const SEAT_MIN_COLUMNS = 3;
const SEAT_MAX_COLUMNS = 10;
const SEAT_MAX_ROWS = 15;

function clampInt(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

/** 读取某班座位表（含学生名单）；无记录时给出默认 4 列 × 8 排空表。 */
function getSeatLayout(db, classId) {
  const cls = findClass(db, classId);
  if (!cls) throw new Error('班级不存在');
  const row = db.prepare('SELECT * FROM seat_layouts WHERE class_id = ?').get(cls.id);
  const students = listStudents(db, cls.id);
  let layout = [];
  if (row) {
    try { layout = JSON.parse(row.layout); } catch { layout = []; }
  }
  return {
    class: cls,
    students,
    columns: row ? Number(row.columns) : 4,
    targetRows: row ? Number(row.target_rows) : 8,
    layout: Array.isArray(layout) ? layout : [],
    updatedAt: row ? row.updated_at : null,
  };
}

/** 保存座位表：layout = [{ studentId, row, col }]。 */
function saveSeatLayout(db, classId, input = {}) {
  const cls = findClass(db, classId);
  if (!cls) throw new Error('班级不存在');
  const columns = clampInt(input.columns, SEAT_MIN_COLUMNS, SEAT_MAX_COLUMNS, 4);
  const targetRows = clampInt(input.targetRows, 1, SEAT_MAX_ROWS, 8);
  const roster = new Set(listStudents(db, cls.id).map((s) => s.id));
  const seen = new Set();
  const layout = [];
  for (const item of Array.isArray(input.layout) ? input.layout : []) {
    const studentId = String(item && item.studentId || '');
    const row = Number(item && item.row);
    const col = Number(item && item.col);
    if (!roster.has(studentId) || seen.has(studentId)) continue;
    if (!Number.isInteger(row) || !Number.isInteger(col)) continue;
    if (row < 0 || row >= targetRows || col < 0 || col >= columns) continue;
    seen.add(studentId);
    layout.push({ studentId, row, col });
  }
  db.prepare(`
    INSERT INTO seat_layouts (class_id, columns, target_rows, layout, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(class_id) DO UPDATE SET
      columns = excluded.columns, target_rows = excluded.target_rows,
      layout = excluded.layout, updated_at = excluded.updated_at
  `).run(cls.id, columns, targetRows, JSON.stringify(layout), nowIso());
  return { class: cls, columns, targetRows, placed: layout.length, total: roster.size };
}

/** 座位表 → 文本网格（供 AI 读，如「第一排：张三 李四 …」）。 */
function renderSeatText(data) {
  const grid = Array.from({ length: data.targetRows }, () => new Array(data.columns).fill(null));
  const byId = new Map(data.students.map((s) => [s.id, s]));
  for (const it of data.layout) {
    const s = byId.get(it.studentId);
    if (!s || it.row >= data.targetRows || it.col >= data.columns) continue;
    grid[it.row][it.col] = s;
  }
  const lines = [`${data.class.name}｜${data.columns} 列 × ${data.targetRows} 排｜已排 ${data.layout.length}/${data.students.length} 人`];
  grid.forEach((row, i) => {
    const cells = row.map((s) => (s ? `${s.name}${s.sex === '女' ? '(女)' : ''}` : '空'));
    lines.push(`第${i + 1}排：${cells.join(' | ')}`);
  });
  return lines.join('\n');
}

/* ---- 设置（使用者信息 / 智能体指令） ---- */

const DEFAULT_SETTINGS = {
  teacher: { name: '', school: '', subject: '', grade: '', years: '' },
  instructions: { common: '', lesson: '', exam: '', analysis: '' },
  /* 功能入口：可隐藏的页签（今日 / 班级 / 设置 固定显示，不在此列） */
  ui: { hiddenTabs: [] },
};

/** 允许在「设置 → 功能入口」里隐藏的页签 id。 */
const HIDEABLE_TABS = ['tasks', 'seats', 'quiz', 'exit', 'schedule', 'leaves', 'lesson', 'exam', 'analysis'];

function readSetting(db, key, fallback) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (!row) return { ...fallback };
  try {
    const parsed = JSON.parse(row.value);
    return parsed && typeof parsed === 'object' ? { ...fallback, ...parsed } : { ...fallback };
  } catch { return { ...fallback }; }
}

function getWorkbenchSettings(db) {
  return {
    teacher: readSetting(db, 'teacher', DEFAULT_SETTINGS.teacher),
    instructions: readSetting(db, 'instructions', DEFAULT_SETTINGS.instructions),
    ui: readSetting(db, 'ui', DEFAULT_SETTINGS.ui),
  };
}

function saveWorkbenchSettings(db, input = {}) {
  const now = nowIso();
  const upsert = (key, value) => db.prepare(`
    INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(key, JSON.stringify(value), now);
  if (input.teacher && typeof input.teacher === 'object') {
    const cur = readSetting(db, 'teacher', DEFAULT_SETTINGS.teacher);
    const next = { ...cur };
    for (const k of Object.keys(DEFAULT_SETTINGS.teacher)) {
      if (input.teacher[k] !== undefined) next[k] = String(input.teacher[k]).trim();
    }
    upsert('teacher', next);
  }
  if (input.instructions && typeof input.instructions === 'object') {
    const cur = readSetting(db, 'instructions', DEFAULT_SETTINGS.instructions);
    const next = { ...cur };
    for (const k of Object.keys(DEFAULT_SETTINGS.instructions)) {
      if (input.instructions[k] !== undefined) next[k] = String(input.instructions[k]).trim();
    }
    upsert('instructions', next);
  }
  if (input.ui && typeof input.ui === 'object') {
    const raw = Array.isArray(input.ui.hiddenTabs) ? input.ui.hiddenTabs : [];
    const hiddenTabs = [...new Set(raw.map((x) => String(x || '').trim()).filter((x) => HIDEABLE_TABS.includes(x)))];
    upsert('ui', { hiddenTabs });
  }
  return getWorkbenchSettings(db);
}

/** 教师信息 → 一行文本（设置页/展示用，含姓名、学校、教龄）。 */
function teacherLine(teacher) {
  const parts = [
    teacher.name ? '教师：' + teacher.name : '',
    teacher.school ? '学校：' + teacher.school : '',
    teacher.subject ? '任教学科：' + teacher.subject : '',
    teacher.grade ? '任教年级：' + teacher.grade : '',
    teacher.years ? '教龄：' + teacher.years : '',
  ].filter(Boolean);
  return parts.join('；');
}

/**
 * 注入会话用的精简身份：只带任教学科与年级。
 * 教师姓名、学校、教龄不进入任务文本与系统提示词（2026-12-01 需求）。
 */
function teacherBriefLine(teacher) {
  const parts = [
    teacher.subject ? '任教学科：' + teacher.subject : '',
    teacher.grade ? '任教年级：' + teacher.grade : '',
  ].filter(Boolean);
  return parts.join('；');
}

/** 「交给 AI」任务里的使用者上下文块。 */
function contextBlock(settings, moduleKey) {
  const lines = [];
  const tl = teacherBriefLine(settings.teacher);
  if (tl) lines.push(tl);
  const common = settings.instructions.common;
  const specific = settings.instructions[moduleKey] || '';
  if (common) lines.push('通用教学要求：' + common);
  if (specific) lines.push('本任务额外要求：' + specific);
  return lines;
}


/* ---- 发起记录（每次「交给 AI」一条，含会话与产物目录） ---- */

/** 模块 → 产物子目录名（teaching/ 下）。 */
const MODULE_DIRS = { lesson: 'lessons', exam: 'exams', analysis: 'analysis' };

/** 目录名安全化：去掉模块前缀，只留中文/字母/数字，其余折成 '-'，并限长。 */
function slugOf(input, max = 40) {
  const clean = String(input || '')
    .replace(/^(备课|命题|学情)\s*·\s*/, '')
    .replace(/[^\u4e00-\u9fa5A-Za-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return (clean || '未命名').slice(0, max);
}

function stampOf(d = new Date()) {
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}`;
}

/**
 * 为一次发起准备产物目录：<工作区>/teaching/<模块目录>/<时间戳-标题>/。
 * @returns 相对路径（/ 分隔，便于展示）与绝对路径。
 */
function makeRecordDir(root, module, title) {
  const rel = ['teaching', MODULE_DIRS[module] || module, `${stampOf()}-${slugOf(title, 28)}`].join('/');
  const abs = join(root, ...rel.split('/'));
  try { mkdirSync(abs, { recursive: true }); } catch { /* 目录已存在或不可写时继续，AI 端仍会尝试写入 */ }
  return { rel, abs };
}

/** 宿主侧兜底：交给操作系统文件管理器打开目录（客户端 remote 不可用时）。 */
function openInFileManager(abs) {
  try {
    const cmd = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    const child = spawn(cmd, [abs], { detached: true, stdio: 'ignore' });
    child.unref();
    return true;
  } catch { return false; }
}

function insertRecord(db, rec) {
  db.prepare(`
    INSERT INTO handoff_records (id, module, action, title, summary, session_id, rel_dir, material_dir, payload, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    rec.id, rec.module, rec.action, rec.title, rec.summary,
    rec.sessionId || '', rec.relDir || '', rec.materialDir || '', JSON.stringify(rec.payload || {}), nowIso(),
  );
  return rec.id;
}

/** 本次产物目录下 materials/ 里的 html 素材（预览用）。 */
function lessonMaterialsOf(root, relDir) {
  if (!relDir) return [];
  const dir = join(root, ...String(relDir).split('/'), 'materials');
  try {
    if (!existsSync(dir)) return [];
    return readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isFile() && /\.html?$/i.test(d.name))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((d) => ({ name: d.name, rel: String(relDir) + '/materials/' + d.name }));
  } catch { return []; }
}

function recordView(row, root) {
  const abs = row.rel_dir ? join(root, ...row.rel_dir.split('/')) : '';
  return {
    id: row.id,
    module: row.module,
    action: row.action,
    title: row.title,
    summary: row.summary,
    sessionId: row.session_id || '',
    relDir: row.rel_dir || '',
    absDir: abs,
    dirExists: !!abs && existsSync(abs),
    materialDir: row.material_dir || '',
    materialExists: !!row.material_dir && existsSync(row.material_dir),
    materials: lessonMaterialsOf(root, row.rel_dir),
    createdAt: row.created_at,
  };
}

function listRecords(db, module, limit = 100) {
  const rows = module
    ? db.prepare('SELECT * FROM handoff_records WHERE module = ? ORDER BY created_at DESC LIMIT ?').all(String(module), limit)
    : db.prepare('SELECT * FROM handoff_records ORDER BY created_at DESC LIMIT ?').all(limit);
  return rows;
}

function findRecord(db, id) {
  return db.prepare('SELECT * FROM handoff_records WHERE id = ?').get(String(id || '')) || null;
}

function removeRecord(db, id) {
  const row = findRecord(db, id);
  if (!row) return false;
  db.prepare('DELETE FROM handoff_records WHERE id = ?').run(row.id);
  return true;
}

/* ---- 请假 ---- */

const LEAVE_STATUSES = ['登记', '已销假'];

function leaveView(row) {
  return {
    id: row.id,
    classId: row.class_id,
    studentId: row.student_id,
    studentName: row.student_name,
    startDate: row.start_date,
    endDate: row.end_date,
    reason: row.reason,
    remark: row.remark,
    status: LEAVE_STATUSES.includes(row.status) ? row.status : '登记',
    hasPhoto: !!row.image_path,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** 某班（或全部）请假记录，按开始日期倒序。 */
function listLeaves(db, classId) {
  const rows = classId
    ? db.prepare('SELECT * FROM leave_records WHERE class_id = ? ORDER BY start_date DESC, created_at DESC').all(String(classId))
    : db.prepare('SELECT * FROM leave_records ORDER BY start_date DESC, created_at DESC').all();
  return rows.map(leaveView);
}

function studentNameOf(db, studentId) {
  const row = db.prepare('SELECT name FROM students WHERE id = ?').get(String(studentId || ''));
  return row ? row.name : '';
}

/** data URL → uploads 目录文件，返回相对工作区路径（失败返回空串）。 */
function saveLeavePhoto(root, leaveId, dataUrl) {
  const m = /^data:image\/([a-zA-Z+]+);base64,([\s\S]+)$/.exec(String(dataUrl || ''));
  if (!m) return '';
  const kind = m[1].toLowerCase();
  const ext = kind === 'jpeg' ? 'jpg' : (kind === 'png' || kind === 'webp' || kind === 'gif') ? kind : '';
  if (!ext) return '';
  let buf;
  try { buf = Buffer.from(m[2], 'base64'); } catch { return ''; }
  if (!buf.length || buf.length > 3 * 1024 * 1024) return '';
  const rel = ['teaching', '.workbench', 'uploads', leaveId + '.' + ext].join('/');
  const abs = join(root, ...rel.split('/'));
  try {
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, buf);
  } catch { return ''; }
  return rel;
}

function leavePhotoAbs(db, root, id) {
  const row = db.prepare('SELECT image_path FROM leave_records WHERE id = ?').get(String(id || ''));
  if (!row || !row.image_path) return '';
  const abs = join(root, ...row.image_path.split('/'));
  return existsSync(abs) ? abs : '';
}

/** 新增或更新一条请假记录（校验班级、学生、起止日期、事由）。 */
function saveLeave(db, input = {}) {
  const classId = String(input.classId || '').trim();
  if (!findClass(db, classId)) throw new Error('班级不存在');
  const studentId = String(input.studentId || '').trim();
  if (!studentId) throw new Error('请选择学生');
  const studentName = studentNameOf(db, studentId);
  if (!studentName) throw new Error('该学生不在所选班级名单中');
  const startDate = String(input.startDate || '').trim();
  const endDate = String(input.endDate || '').trim() || startDate;
  const reason = String(input.reason || '').trim();
  if (!startDate) throw new Error('请选择开始日期');
  if (!reason) throw new Error('请填写请假事由');
  if (endDate < startDate) throw new Error('结束日期不能早于开始日期');
  const remark = String(input.remark || '').trim();
  const now = nowIso();
  const id = String(input.id || '').trim();
  if (id) {
    const cur = db.prepare('SELECT * FROM leave_records WHERE id = ?').get(id);
    if (!cur) throw new Error('请假记录不存在');
    db.prepare('UPDATE leave_records SET student_id = ?, student_name = ?, start_date = ?, end_date = ?, reason = ?, remark = ?, updated_at = ? WHERE id = ?')
      .run(studentId, studentName, startDate, endDate, reason, remark, now, id);
    return { id };
  }
  const created = newId('leave');
  db.prepare(`INSERT INTO leave_records (id, class_id, student_id, student_name, start_date, end_date, reason, remark, status, image_path, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, '登记', '', ?, ?)`)
    .run(created, classId, studentId, studentName, startDate, endDate, reason, remark, now, now);
  return { id: created };
}

/** 销假 / 恢复登记（单条或批量）。 */
function setLeavesStatus(db, ids, status) {
  const list = (Array.isArray(ids) ? ids : [ids]).map((x) => String(x || '')).filter(Boolean);
  const now = nowIso();
  let changed = 0;
  for (const id of list) {
    const r = db.prepare('UPDATE leave_records SET status = ?, updated_at = ? WHERE id = ?').run(status, now, id);
    changed += Number(r.changes) || 0;
  }
  return changed;
}

function deleteLeaves(db, ids) {
  const list = (Array.isArray(ids) ? ids : [ids]).map((x) => String(x || '')).filter(Boolean);
  let changed = 0;
  for (const id of list) {
    const row = db.prepare('SELECT image_path FROM leave_records WHERE id = ?').get(id);
    if (!row) continue;
    try { if (row.image_path) { /* 保留附件文件，避免误删 */ } } catch { /* 忽略 */ }
    const r = db.prepare('DELETE FROM leave_records WHERE id = ?').run(id);
    changed += Number(r.changes) || 0;
  }
  return changed;
}

/** 各种写法的日期 → YYYY-MM-DD（2026-12-03 / 2026年12月3日 / 12月3日 均可）。 */
function normalizeDateText(input, fallbackYear) {
  const s = String(input || '').trim();
  if (!s) return '';
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) return m[1] + '-' + pad2(m[2]) + '-' + pad2(m[3]);
  m = /^(\d{4})\s*[年\/.]\s*(\d{1,2})\s*[月\/.]\s*(\d{1,2})\s*日?$/.exec(s);
  if (m) return m[1] + '-' + pad2(m[2]) + '-' + pad2(m[3]);
  m = /^(\d{1,2})\s*[月\/.]\s*(\d{1,2})\s*日?$/.exec(s);
  if (m) return String(fallbackYear || new Date().getFullYear()) + '-' + pad2(m[1]) + '-' + pad2(m[2]);
  return '';
}

/** 班级名归一：去空格、全角括号转半角并去掉括号，便于「初中一年级(1)班」与「初中一年级1班」互认。 */
function normalizeClassName(input) {
  return String(input || '')
    .replace(/\s+/g, '')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/[()]/g, '');
}

/** 按名称匹配班级，返回候选（精确优先，其次包含关系）。 */
function matchClassesByName(db, name) {
  const key = normalizeClassName(name);
  if (!key) return [];
  const all = activeClasses(db);
  const exact = all.filter((c) => normalizeClassName(c.name) === key);
  if (exact.length) return exact;
  return all.filter((c) => {
    const cn = normalizeClassName(c.name);
    return cn.includes(key) || key.includes(cn);
  });
}

/** 按姓名匹配学生：先精确，再包含；返回 { student } 或 { candidates }。 */
function matchStudentByName(db, classId, name) {
  const key = String(name || '').replace(/\s+/g, '');
  if (!key) return { candidates: [] };
  const roster = listStudents(db, classId);
  const exact = roster.filter((s) => s.name.replace(/\s+/g, '') === key);
  if (exact.length === 1) return { student: exact[0] };
  if (exact.length > 1) return { candidates: exact };
  const partial = roster.filter((s) => s.name.includes(key) || key.includes(s.name));
  if (partial.length === 1) return { student: partial[0] };
  return { candidates: partial };
}

/**
 * 对话式请假登记：匹配班级/学生、规范化日期、附加信息入备注，同人同日「登记」则更新。
 * @returns {ok, text, id?, updated?, class?, student?}
 */
function registerLeaveFromChat(db, args = {}) {
  const className = String(args.className || '').trim();
  let cls = args.classId ? findClass(db, args.classId) : null;
  if (!cls && className) {
    const hits = matchClassesByName(db, className);
    if (hits.length === 1) cls = hits[0];
    else if (hits.length > 1) {
      return { ok: false, text: '班级有多个候选：' + hits.map((c) => c.name).join('、') + '，请确认是哪一班。', candidates: hits.map((c) => c.name) };
    }
  }
  if (!cls) {
    const names = listClasses(db).map((c) => c.name).join('、') || '（暂无班级）';
    return { ok: false, text: '未匹配到班级「' + (className || args.classId || '') + '」。现有班级：' + names, candidates: [] };
  }
  const nameKey = String(args.studentName || '').trim();
  if (!nameKey) return { ok: false, text: '缺少学生姓名，无法登记。' };
  const hit = matchStudentByName(db, cls.id, nameKey);
  if (!hit.student) {
    const roster = listStudents(db, cls.id).map((s) => s.name);
    if (hit.candidates && hit.candidates.length) {
      return { ok: false, text: '「' + cls.name + '」里匹配到多个学生：' + hit.candidates.map((s) => s.name).join('、') + '，请确认姓名。', candidates: hit.candidates.map((s) => s.name) };
    }
    return { ok: false, text: '「' + cls.name + '」名单里没有「' + nameKey + '」。现有名单：' + (roster.join('、') || '（空）'), candidates: roster };
  }
  const year = new Date().getFullYear();
  const start = normalizeDateText(args.startDate || args.date, year);
  if (!start) {
    return { ok: false, text: '日期无法识别：「' + String(args.startDate || args.date || '') + '」，请给 YYYY-MM-DD 或「2026年12月3日」这类写法。' };
  }
  const end = normalizeDateText(args.endDate, year) || start;
  const reason = String(args.reason || '').trim() || '未填写事由';
  const extra = [];
  if (args.phone) extra.push('电话 ' + String(args.phone).trim());
  if (args.temperature) extra.push('体温 ' + String(args.temperature).trim());
  const remark = [String(args.remark || '').trim(), extra.join('；')].filter(Boolean).join('；');
  const student = hit.student;

  const dup = db.prepare("SELECT * FROM leave_records WHERE class_id = ? AND student_id = ? AND start_date = ? AND status = '登记' ORDER BY created_at DESC").get(cls.id, student.id, start);
  if (dup) {
    db.prepare('UPDATE leave_records SET end_date = ?, reason = ?, remark = ?, updated_at = ? WHERE id = ?')
      .run(end, reason, remark, nowIso(), dup.id);
    return {
      ok: true, updated: true, id: dup.id, class: cls, student,
      text: '已更新请假记录：' + cls.name + ' ' + student.name + ' ' + start + (end !== start ? '~' + end : '') + '｜' + reason + (remark ? '｜' + remark : '') + '（同人同日已有登记，已更新）',
    };
  }
  const created = saveLeave(db, { classId: cls.id, studentId: student.id, startDate: start, endDate: end, reason, remark });
  return {
    ok: true, id: created.id, class: cls, student,
    text: '已登记请假：' + cls.name + ' ' + student.name + ' ' + start + (end !== start ? '~' + end : '') + '｜' + reason + (remark ? '｜' + remark : ''),
  };
}

/**
 * 对话式销假：按班级 + 学生（可选日期）定位请假记录并置为「已销假」。
 * 日期可省：该生仅一条「登记」时直接销假；多条则让调用方（AI）反问日期。
 */
function markLeaveReturned(db, args = {}) {
  const className = String(args.className || '').trim();
  let cls = args.classId ? findClass(db, args.classId) : null;
  if (!cls && className) {
    const hits = matchClassesByName(db, className);
    if (hits.length === 1) cls = hits[0];
    else if (hits.length > 1) {
      return { ok: false, text: '班级有多个候选：' + hits.map((c) => c.name).join('、') + '，请确认是哪一班。', candidates: hits.map((c) => c.name) };
    }
  }
  if (!cls) {
    const names = listClasses(db).map((c) => c.name).join('、') || '（暂无班级）';
    return { ok: false, text: '未匹配到班级「' + (className || args.classId || '') + '」。现有班级：' + names, candidates: [] };
  }
  const nameKey = String(args.studentName || '').trim();
  if (!nameKey) return { ok: false, text: '销假需要学生姓名。' };
  const hit = matchStudentByName(db, cls.id, nameKey);
  if (!hit.student) {
    const roster = listStudents(db, cls.id).map((s) => s.name);
    if (hit.candidates && hit.candidates.length) {
      return { ok: false, text: '「' + cls.name + '」里匹配到多个学生：' + hit.candidates.map((s) => s.name).join('、') + '，请确认姓名。', candidates: hit.candidates.map((s) => s.name) };
    }
    return { ok: false, text: '「' + cls.name + '」名单里没有「' + nameKey + '」。现有名单：' + (roster.join('、') || '（空）'), candidates: roster };
  }
  const student = hit.student;
  const rows = listLeaves(db, cls.id).filter((r) => r.studentId === student.id);
  const pending = rows.filter((r) => r.status === '登记');
  const day = normalizeDateText(args.startDate || args.date, new Date().getFullYear());

  let target = null;
  if (day) {
    target = pending.find((r) => r.startDate === day)
      || rows.find((r) => r.startDate === day)
      || rows.find((r) => r.startDate <= day && day <= r.endDate)
      || null;
    if (!target) {
      return { ok: false, text: '未找到 ' + cls.name + ' ' + student.name + ' 在 ' + day + ' 的请假记录' + (rows.length ? '（该生共 ' + rows.length + ' 条，可用 edu_leaves 查看）' : '（该生没有请假记录）') + '。' };
    }
  } else if (pending.length === 1) {
    target = pending[0];
  } else if (pending.length === 0) {
    const done = rows.filter((r) => r.status === '已销假');
    return {
      ok: false,
      text: done.length
        ? cls.name + ' ' + student.name + ' 没有待销假的记录（最近一条已是「已销假」）。'
        : cls.name + ' ' + student.name + ' 没有任何请假记录。',
    };
  } else {
    return {
      ok: false,
      text: cls.name + ' ' + student.name + ' 有 ' + pending.length + ' 条待销假记录，请指定日期：' + pending.map((r) => r.startDate + '~' + r.endDate).join('、'),
      candidates: pending.map((r) => r.startDate + '~' + r.endDate),
    };
  }

  if (target.status === '已销假') {
    return {
      ok: true, already: true, id: target.id, class: cls, student,
      text: cls.name + ' ' + student.name + ' ' + target.startDate + ' 的记录已是「已销假」，无需重复操作。',
    };
  }
  setLeavesStatus(db, [target.id], '已销假');
  const span = target.endDate && target.endDate !== target.startDate ? target.startDate + '~' + target.endDate : target.startDate;
  return {
    ok: true, id: target.id, class: cls, student,
    text: '已销假：' + cls.name + ' ' + student.name + ' ' + span + '｜' + target.reason,
  };
}

/**
 * 对话式取消请假：定位请假记录并删除（销假是改状态，这里是删记录）。
 * 日期可省：该生仅一条记录时直接删除；多条则返回候选让调用方反问。
 */
function cancelLeaveFromChat(db, args = {}) {
  const className = String(args.className || '').trim();
  let cls = args.classId ? findClass(db, args.classId) : null;
  if (!cls && className) {
    const hits = matchClassesByName(db, className);
    if (hits.length === 1) cls = hits[0];
    else if (hits.length > 1) {
      return { ok: false, text: '班级有多个候选：' + hits.map((c) => c.name).join('、') + '，请确认是哪一班。', candidates: hits.map((c) => c.name) };
    }
  }
  if (!cls) {
    const names = listClasses(db).map((c) => c.name).join('、') || '（暂无班级）';
    return { ok: false, text: '未匹配到班级「' + (className || args.classId || '') + '」。现有班级：' + names, candidates: [] };
  }
  const nameKey = String(args.studentName || '').trim();
  if (!nameKey) return { ok: false, text: '取消请假需要学生姓名。' };
  const hit = matchStudentByName(db, cls.id, nameKey);
  if (!hit.student) {
    const roster = listStudents(db, cls.id).map((s) => s.name);
    if (hit.candidates && hit.candidates.length) {
      return { ok: false, text: '「' + cls.name + '」里匹配到多个学生：' + hit.candidates.map((s) => s.name).join('、') + '，请确认姓名。', candidates: hit.candidates.map((s) => s.name) };
    }
    return { ok: false, text: '「' + cls.name + '」名单里没有「' + nameKey + '」。现有名单：' + (roster.join('、') || '（空）'), candidates: roster };
  }
  const student = hit.student;
  const rows = listLeaves(db, cls.id).filter((r) => r.studentId === student.id);
  if (!rows.length) {
    return { ok: false, text: cls.name + ' ' + student.name + ' 没有任何请假记录，无需取消。' };
  }
  const day = normalizeDateText(args.startDate || args.date, new Date().getFullYear());
  let target = null;
  if (day) {
    target = rows.find((r) => r.startDate === day)
      || rows.find((r) => r.startDate <= day && day <= r.endDate)
      || null;
    if (!target) {
      return { ok: false, text: '未找到 ' + cls.name + ' ' + student.name + ' 在 ' + day + ' 的请假记录（该生共 ' + rows.length + ' 条）。' };
    }
  } else if (rows.length === 1) {
    target = rows[0];
  } else {
    return {
      ok: false,
      text: cls.name + ' ' + student.name + ' 有 ' + rows.length + ' 条请假记录，请指定要取消哪一条：' + rows.map((r) => r.startDate + '~' + r.endDate + '（' + r.reason + '）').join('、'),
      candidates: rows.map((r) => r.startDate + '~' + r.endDate),
    };
  }
  deleteLeaves(db, [target.id]);
  const span = target.endDate && target.endDate !== target.startDate ? target.startDate + '~' + target.endDate : target.startDate;
  return {
    ok: true, id: target.id, class: cls, student,
    text: '已取消请假（记录已删除）：' + cls.name + ' ' + student.name + ' ' + span + '｜' + target.reason,
  };
}

function mimeOfImage(abs) {
  const ext = String(abs || '').toLowerCase().split('.').pop();
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  return 'image/jpeg';
}

/* ---- 提问器 ---- */

function quizView(row) {
  return {
    id: row.id,
    classId: row.class_id,
    studentId: row.student_id,
    studentName: row.student_name,
    askedAt: row.asked_at,
    remark: row.remark || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** YYYY-MM-DD → 本地这一天的 [startUtc, endUtc) 区间（asked_at 存的是 UTC ISO）。 */
function localDayRange(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim());
  if (!m) return null;
  const start = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0);
  if (Number.isNaN(start.getTime())) return null;
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start: start.toISOString(), end: end.toISOString() };
}

/**
 * 某班提问记录（按提问时间倒序）。
 * @param date 可选 YYYY-MM-DD，按本地日期只取当天。
 */
function listQuizRecords(db, classId, date, limit = 500) {
  const range = date ? localDayRange(date) : null;
  if (range) {
    const rows = classId
      ? db.prepare('SELECT * FROM quiz_records WHERE class_id = ? AND asked_at >= ? AND asked_at < ? ORDER BY asked_at DESC LIMIT ?')
        .all(String(classId), range.start, range.end, limit)
      : db.prepare('SELECT * FROM quiz_records WHERE asked_at >= ? AND asked_at < ? ORDER BY asked_at DESC LIMIT ?')
        .all(range.start, range.end, limit);
    return rows.map(quizView);
  }
  const rows = classId
    ? db.prepare('SELECT * FROM quiz_records WHERE class_id = ? ORDER BY asked_at DESC LIMIT ?').all(String(classId), limit)
    : db.prepare('SELECT * FROM quiz_records ORDER BY asked_at DESC LIMIT ?').all(limit);
  return rows.map(quizView);
}

function addQuizRecord(db, { classId, studentId, studentName, askedAt }) {
  const now = nowIso();
  const id = newId('quiz');
  const at = askedAt || now;
  db.prepare(`INSERT INTO quiz_records (id, class_id, student_id, student_name, asked_at, remark, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, '', ?, ?)`).run(id, String(classId), String(studentId || ''), String(studentName || ''), at, now, now);
  return quizView(db.prepare('SELECT * FROM quiz_records WHERE id = ?').get(id));
}

function updateQuizRemark(db, id, remark) {
  const row = db.prepare('SELECT id FROM quiz_records WHERE id = ?').get(String(id || ''));
  if (!row) throw new Error('提问记录不存在');
  db.prepare('UPDATE quiz_records SET remark = ?, updated_at = ? WHERE id = ?')
    .run(String(remark || '').trim(), nowIso(), row.id);
  return quizView(db.prepare('SELECT * FROM quiz_records WHERE id = ?').get(row.id));
}

function deleteQuizRecord(db, id) {
  const r = db.prepare('DELETE FROM quiz_records WHERE id = ?').run(String(id || ''));
  return Number(r.changes) || 0;
}

/**
 * 随机点一名学生并落库。
 * 规则：默认避开「上一位被抽到的人」（班级人数 > 1 时），减少连续重复。
 * @returns {ok, student?, record?, reason?}
 */
function drawQuizStudent(db, classId) {
  const cls = findClass(db, classId);
  if (!cls) return { ok: false, reason: '班级不存在' };
  if (cls.archived) return { ok: false, reason: '该班级已归档，无法提问' };
  const roster = listStudents(db, cls.id);
  if (!roster.length) return { ok: false, reason: '该班级还没有学生，请先在「班级」里添加名单' };
  const last = db.prepare('SELECT student_id FROM quiz_records WHERE class_id = ? ORDER BY asked_at DESC LIMIT 1').get(cls.id);
  let pool = roster;
  if (last && roster.length > 1) {
    const filtered = roster.filter((s) => s.id !== last.student_id);
    if (filtered.length) pool = filtered;
  }
  const student = pool[Math.floor(Math.random() * pool.length)];
  const record = addQuizRecord(db, { classId: cls.id, studentId: student.id, studentName: student.name });
  return { ok: true, student, record, class: cls, poolSize: pool.length, rosterSize: roster.length };
}

/* ---- 离堂条（课堂出门条：明白什么 / 还不懂什么 / 理解程度） ---- */

const EXIT_LEVELS = ['懂了', '有一点模糊', '需要帮助'];

function exitView(row) {
  return {
    id: row.id,
    classId: row.class_id,
    studentId: row.student_id,
    studentName: row.student_name,
    clearText: row.clear_text || '',
    unclearText: row.unclear_text || '',
    level: EXIT_LEVELS.includes(row.level) ? row.level : EXIT_LEVELS[0],
    ticketDate: row.ticket_date || '',
    remark: row.remark || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** 日期串归一：只认 YYYY-MM-DD（空串表示不限）。 */
function ymdOrEmpty(v) {
  const s = String(v || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

/**
 * 某班离堂条（按反馈日期倒序，同日按提交时间倒序）。
 * 筛选条件：date 精确某天；或 from / to 反馈日期区间（任意一端可缺省）；都空为不限。
 */
function listExitTickets(db, classId, filter, limit = 500) {
  const opts = typeof filter === 'string' ? { date: filter } : (filter || {});
  const day = ymdOrEmpty(opts.date);
  const from = ymdOrEmpty(opts.from);
  const to = ymdOrEmpty(opts.to);
  const where = [];
  const args = [];
  const cid = String(classId || '').trim();
  if (cid) { where.push('class_id = ?'); args.push(cid); }
  if (day) { where.push('ticket_date = ?'); args.push(day); }
  else {
    if (from) { where.push('ticket_date >= ?'); args.push(from); }
    if (to) { where.push('ticket_date <= ?'); args.push(to); }
  }
  const sql = 'SELECT * FROM exit_tickets'
    + (where.length ? ' WHERE ' + where.join(' AND ') : '')
    + ' ORDER BY ticket_date DESC, created_at DESC LIMIT ?';
  args.push(limit);
  return db.prepare(sql).all(...args).map(exitView);
}

/** 反馈日期筛选条件回显（前端展示用）。 */
function exitFilterEcho(filter) {
  const opts = typeof filter === 'string' ? { date: filter } : (filter || {});
  const date = ymdOrEmpty(opts.date);
  const from = ymdOrEmpty(opts.from);
  const to = ymdOrEmpty(opts.to);
  return { date, from, to, label: date || (from || to ? [from || '…', to || '…'].join(' ~ ') : '全部日期') };
}

/** 本地今天 YYYY-MM-DD。 */
function todayLocal() {
  const d = new Date();
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

/** 新增或更新一条离堂条。 */
function saveExitTicket(db, input = {}) {
  const classId = String(input.classId || '').trim();
  if (!findClass(db, classId)) throw new Error('班级不存在');
  const studentId = String(input.studentId || '').trim();
  if (!studentId) throw new Error('请选择学生');
  const studentName = studentNameOf(db, studentId);
  if (!studentName) throw new Error('该学生不在所选班级名单中');
  const clearText = String(input.clearText || '').trim();
  if (!clearText) throw new Error('请填写「今天我最明白的是」');
  const unclearText = String(input.unclearText || '').trim();
  const level = String(input.level || '').trim();
  if (!EXIT_LEVELS.includes(level)) throw new Error('理解程度只能是：' + EXIT_LEVELS.join(' / '));
  const ticketDate = normalizeDateText(input.ticketDate, new Date().getFullYear()) || todayLocal();
  const remark = String(input.remark || '').trim();
  const now = nowIso();
  const id = String(input.id || '').trim();
  if (id) {
    const cur = db.prepare('SELECT id FROM exit_tickets WHERE id = ?').get(id);
    if (!cur) throw new Error('离堂条不存在');
    db.prepare(`UPDATE exit_tickets SET student_id = ?, student_name = ?, clear_text = ?, unclear_text = ?,
      level = ?, ticket_date = ?, remark = ?, updated_at = ? WHERE id = ?`)
      .run(studentId, studentName, clearText, unclearText, level, ticketDate, remark, now, id);
    return { id };
  }
  const created = newId('exit');
  db.prepare(`INSERT INTO exit_tickets (id, class_id, student_id, student_name, clear_text, unclear_text,
    level, ticket_date, remark, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(created, classId, studentId, studentName, clearText, unclearText, level, ticketDate, remark, now, now);
  return { id: created };
}

function deleteExitTickets(db, ids) {
  const list = (Array.isArray(ids) ? ids : [ids]).map((x) => String(x || '')).filter(Boolean);
  let changed = 0;
  for (const id of list) changed += Number(db.prepare('DELETE FROM exit_tickets WHERE id = ?').run(id).changes) || 0;
  return changed;
}

/* ---- 离堂条：对话模板入口用的归一与执行 ---- */

/** 「懂 / 明白」→ 懂了；「有点模糊 / 半懂」→ 有一点模糊；「不懂 / 需要帮助」→ 需要帮助。 */
function parseExitLevel(v) {
  const s = String(v || '').trim();
  if (!s) return '懂了';
  if (/需要(帮助|帮忙|辅导|支持)|不会|不懂|完全不懂|跟不上/.test(s)) return '需要帮助';
  if (/模糊|半懂|不太懂|有点|一般|部分/.test(s)) return '有一点模糊';
  if (/懂|明白|掌握|会了|清楚|没问题/.test(s)) return '懂了';
  return '';
}

/** 班级定位（离堂条/请假共用）：classId 优先，其次按名称匹配。 */
function resolveClassForChat(db, args = {}) {
  const className = String(args.className || '').trim();
  let cls = args.classId ? findClass(db, args.classId) : null;
  if (!cls && className) {
    const hits = matchClassesByName(db, className);
    if (hits.length === 1) cls = hits[0];
    else if (hits.length > 1) {
      return { error: '班级有多个候选：' + hits.map((c) => c.name).join('、') + '，请确认是哪一班。', candidates: hits.map((c) => c.name) };
    }
  }
  if (!cls) {
    const names = listClasses(db).map((c) => c.name).join('、') || '（暂无班级）';
    return { error: '未匹配到班级「' + (className || args.classId || '') + '」。现有班级：' + names, candidates: [] };
  }
  if (cls.archived) return { error: '「' + cls.name + '」已归档，不能登记。可先在「班级」页恢复该班。' };
  return { cls };
}

function exitLine(t) {
  return t.studentName + '｜' + t.level + '｜' + t.ticketDate + '｜明白：' + (t.clearText || '—')
    + (t.unclearText ? '｜不懂：' + t.unclearText : '')
    + (t.remark ? '｜' + t.remark : '');
}

/** 登记一条离堂条（同班同学生同日已有则更新）。 */
function registerOneExit(db, cls, args = {}) {
  const studentName = String(args.studentName || '').trim();
  if (!studentName) return { ok: false, text: '缺少学生姓名。' };
  const hit = matchStudentByName(db, cls.id, studentName);
  if (!hit.student) {
    const roster = listStudents(db, cls.id).map((s) => s.name);
    if (hit.candidates && hit.candidates.length) {
      return { ok: false, text: '「' + cls.name + '」里匹配到多个学生：' + hit.candidates.map((s) => s.name).join('、') + '，请确认姓名。', candidates: hit.candidates.map((s) => s.name) };
    }
    return { ok: false, text: '「' + cls.name + '」名单里没有「' + studentName + '」。现有名单：' + (roster.join('、') || '（空）'), candidates: roster };
  }
  const clearText = String(args.clearText || args.text || '').trim();
  if (!clearText) return { ok: false, text: '缺少「今天我最明白的是」，请补上这一项。' };
  const level = parseExitLevel(args.level);
  if (!level) return { ok: false, text: '理解程度只能是：懂了 / 有一点模糊 / 需要帮助。' };
  const unclearText = String(args.unclearText || '').trim();
  const remark = String(args.remark || '').trim();
  const year = new Date().getFullYear();
  const rawDate = String(args.ticketDate || args.date || '').trim();
  const date = rawDate ? normalizeDateText(rawDate, year) : todayLocal();
  if (!date) return { ok: false, text: '日期无法识别：「' + rawDate + '」，请给 YYYY-MM-DD 或「12月3日」这类写法。' };
  const student = hit.student;
  const dup = db.prepare('SELECT id FROM exit_tickets WHERE class_id = ? AND student_id = ? AND ticket_date = ?')
    .get(cls.id, student.id, date);
  if (dup) {
    saveExitTicket(db, {
      id: dup.id, classId: cls.id, studentId: student.id,
      clearText, unclearText, level, ticketDate: date, remark,
    });
    return {
      ok: true, updated: true, id: dup.id, class: cls, student, level, date,
      text: '已更新离堂条：' + cls.name + ' ' + exitLine({ studentName: student.name, level, ticketDate: date, clearText, unclearText, remark }) + '（同人同日已有，已更新）',
    };
  }
  const saved = saveExitTicket(db, {
    classId: cls.id, studentId: student.id,
    clearText, unclearText, level, ticketDate: date, remark,
  });
  return {
    ok: true, id: saved.id, class: cls, student, level, date,
    text: '已登记离堂条：' + cls.name + ' ' + exitLine({ studentName: student.name, level, ticketDate: date, clearText, unclearText, remark }),
  };
}

/**
 * 离堂条对话入口：register 登记（支持 items 批量整班）/ list 查询 / delete 删除。
 */
function exitFromChat(db, args = {}) {
  const action = String(args.action || 'register').trim().toLowerCase();

  if (action === 'list') {
    let classId = '';
    if (args.classId || args.className) {
      const r = resolveClassForChat(db, args);
      if (r.error) return { ok: false, text: r.error, candidates: r.candidates };
      classId = r.cls.id;
    }
    const year = new Date().getFullYear();
    const date = args.date ? normalizeDateText(args.date, year) : '';
    const from = args.from ? normalizeDateText(args.from, year) : '';
    const to = args.to ? normalizeDateText(args.to, year) : '';
    let rows = listExitTickets(db, classId, { date, from, to });
    if (args.level) {
      const lv = parseExitLevel(args.level);
      rows = rows.filter((r) => r.level === lv);
    }
    const where = date ? ' ' + date : (from || to ? ' ' + [from || '最早', to || '至今'].join('~') : '');
    const lines = ['离堂条｜' + rows.length + ' 条' + where];
    for (const r of rows) lines.push('- ' + r.ticketDate + '｜' + exitLine(r));
    if (!rows.length) lines.push('（没有符合条件的离堂条）');
    return { ok: true, text: lines.join('\n'), count: rows.length };
  }

  const r = resolveClassForChat(db, args);
  if (r.error) return { ok: false, text: r.error, candidates: r.candidates };
  const cls = r.cls;

  if (action === 'delete' || action === 'remove' || action === 'cancel') {
    if (args.id) {
      const changed = deleteExitTickets(db, [String(args.id)]);
      return changed ? { ok: true, text: '已删除离堂条 1 条。', count: 1 } : { ok: false, text: '没找到这条离堂条。' };
    }
    const studentName = String(args.studentName || '').trim();
    if (!studentName) return { ok: false, text: '删除要指明学生姓名或离堂条 id。' };
    const hit = matchStudentByName(db, cls.id, studentName);
    if (!hit.student) return { ok: false, text: '「' + cls.name + '」名单里没有「' + studentName + '」。' };
    const year = new Date().getFullYear();
    const date = args.ticketDate || args.date ? normalizeDateText(args.ticketDate || args.date, year) : '';
    const rows = listExitTickets(db, cls.id, { date }).filter((t) => t.studentId === hit.student.id);
    if (!rows.length) return { ok: false, text: '没找到 ' + cls.name + ' ' + hit.student.name + (date ? ' ' + date : '') + ' 的离堂条。' };
    if (rows.length > 1) {
      return {
        ok: false,
        candidates: rows.map((t) => t.ticketDate + '｜' + t.level + '｜' + (t.clearText || '')),
        text: hit.student.name + ' 有 ' + rows.length + ' 条离堂条，请指明日期：\n'
          + rows.map((t) => '- ' + t.ticketDate + '｜' + t.level + '｜' + (t.clearText || '')).join('\n'),
      };
    }
    deleteExitTickets(db, [rows[0].id]);
    return { ok: true, text: '已删除：' + hit.student.name + ' ' + rows[0].ticketDate + ' 的离堂条。', count: 1 };
  }

  /* 批量：整班一次贴多条 */
  const items = Array.isArray(args.items) ? args.items.filter((it) => it && String(it.studentName || '').trim()) : [];
  if (items.length) {
    const done = [];
    const failed = [];
    for (const it of items) {
      const one = registerOneExit(db, cls, { ...it, ticketDate: it.ticketDate || args.ticketDate || args.date });
      if (one.ok) done.push((one.updated ? '（更新）' : '') + one.student.name + '｜' + one.level);
      else failed.push(String(it.studentName) + '：' + one.text);
    }
    const lines = ['离堂条批量登记：成功 ' + done.length + ' 条' + (failed.length ? '，失败 ' + failed.length + ' 条' : '')];
    if (done.length) lines.push('已登记：' + done.join('；'));
    if (failed.length) lines.push('未登记：\n- ' + failed.join('\n- '));
    return { ok: !failed.length, text: lines.join('\n'), count: done.length, ...(failed.length ? { candidates: failed } : {}) };
  }

  const one = registerOneExit(db, cls, args);
  if (!one.ok) return one;
  return { ok: true, id: one.id, updated: !!one.updated, text: one.text, class: one.class, student: one.student };
}

/* ---- 任务（个人待办；对齐教师工作台 /teacher/tasks 的能力） ---- */

const TASK_PRIORITIES = ['high', 'medium', 'low'];
const TASK_STATUSES = ['pending', 'in_progress', 'completed'];

function taskView(row) {
  return {
    id: row.id,
    title: row.title || '',
    description: row.description || '',
    priority: TASK_PRIORITIES.includes(row.priority) ? row.priority : 'medium',
    status: TASK_STATUSES.includes(row.status) ? row.status : 'pending',
    dueDate: row.due_date || '',
    completedAt: row.completed_at || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** 全部任务，最新创建的在前（与参考实现一致）。 */
function listTasks(db) {
  return db.prepare('SELECT * FROM tasks ORDER BY created_at DESC').all().map(taskView);
}

function findTask(db, id) {
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(String(id || ''));
  return row ? taskView(row) : null;
}

/** 新增或更新一条任务。 */
function saveTask(db, input = {}) {
  const title = String(input.title || '').trim();
  if (!title) throw new Error('请输入任务标题');
  const description = String(input.description || '').trim();
  const priority = TASK_PRIORITIES.includes(String(input.priority || ''))
    ? String(input.priority) : 'medium';
  const status = TASK_STATUSES.includes(String(input.status || ''))
    ? String(input.status) : 'pending';
  const dueDate = normalizeDateText(input.dueDate, new Date().getFullYear()) || '';
  const now = nowIso();
  const id = String(input.id || '').trim();
  if (id) {
    const cur = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
    if (!cur) throw new Error('任务不存在');
    /* 状态切到已完成时补完成时间；切回未完成时清空 */
    let completedAt = cur.completed_at || null;
    if (status === 'completed') completedAt = completedAt || now;
    else completedAt = null;
    db.prepare(`UPDATE tasks SET title = ?, description = ?, priority = ?, status = ?,
      due_date = ?, completed_at = ?, updated_at = ? WHERE id = ?`)
      .run(title, description, priority, status, dueDate, completedAt, now, id);
    return findTask(db, id);
  }
  const created = newId('task');
  db.prepare(`INSERT INTO tasks (id, title, description, priority, status, due_date,
    completed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(created, title, description, priority, status, dueDate,
      status === 'completed' ? now : null, now, now);
  return findTask(db, created);
}

/** 标记完成。 */
function completeTask(db, id) {
  const cur = db.prepare('SELECT * FROM tasks WHERE id = ?').get(String(id || ''));
  if (!cur) throw new Error('任务不存在');
  const now = nowIso();
  db.prepare('UPDATE tasks SET status = ?, completed_at = ?, updated_at = ? WHERE id = ?')
    .run('completed', now, now, cur.id);
  return findTask(db, cur.id);
}

function deleteTasks(db, ids) {
  const list = (Array.isArray(ids) ? ids : [ids]).map((x) => String(x || '')).filter(Boolean);
  let changed = 0;
  for (const id of list) changed += Number(db.prepare('DELETE FROM tasks WHERE id = ?').run(id).changes) || 0;
  return changed;
}

/* ---- 任务：对话模板入口用的归一与匹配 ---- */

const TASK_PRIORITY_CN = { high: '高', medium: '中', low: '低' };
const TASK_STATUS_CN = { pending: '待处理', in_progress: '进行中', completed: '已完成' };

/** 「高/中/低」「紧急/普通」等中文写法 → high/medium/low；无法识别返回空串。 */
function parseTaskPriority(v) {
  const s = String(v || '').trim().toLowerCase();
  if (!s) return '';
  if (['high', 'h', '高', '紧急', '重要', '高优先级'].includes(s)) return 'high';
  if (['low', 'l', '低', '不急', '低优先级'].includes(s)) return 'low';
  if (['medium', 'mid', 'm', '中', '普通', '一般', '中优先级'].includes(s)) return 'medium';
  return '';
}

/** 「待处理/进行中/已完成」等中文写法 → pending/in_progress/completed；无法识别返回空串。 */
function parseTaskStatus(v) {
  const s = String(v || '').trim().toLowerCase();
  if (!s) return '';
  if (['pending', 'todo', '待处理', '待办', '未开始', '未完成'].includes(s)) return 'pending';
  if (['in_progress', 'inprogress', 'doing', '进行中', '进行', '在做'].includes(s)) return 'in_progress';
  if (['completed', 'done', 'finished', '已完成', '完成', '已办结'].includes(s)) return 'completed';
  return '';
}

/** 「无 / 空 / 清除 / 不设」等表示清空截止日期。 */
function isClearDateText(v) {
  const s = String(v || '').trim();
  return ['', '无', '空', '清除', '清空', '不设', '取消', 'none', 'null', '-'].includes(s);
}

/** 按标题（精确 → 包含）定位任务；多条命中时返回候选留给用户选。 */
function matchTasksByTitle(db, keyword) {
  const key = String(keyword || '').trim();
  const all = listTasks(db);
  if (!key) return { task: null, candidates: [] };
  const exact = all.filter((t) => t.title === key);
  if (exact.length === 1) return { task: exact[0], candidates: exact };
  const part = all.filter((t) => t.title.includes(key) || (t.title && key.includes(t.title)));
  if (part.length === 1) return { task: part[0], candidates: part };
  return { task: null, candidates: part.length ? part : exact };
}

/** 一行任务摘要（对话里回报用）。 */
function taskLine(t) {
  const bits = [t.title, TASK_PRIORITY_CN[t.priority], TASK_STATUS_CN[t.status], t.dueDate || '无截止'];
  return bits.join('｜');
}

/**
 * 「任务」对话模板的执行器：把模板解析出来的字段落成增删改。
 * 返回 { ok, text, id?, task?, candidates? }，只放有值的字段（undefined 会破坏输出序列化）。
 */
function taskFromChat(db, args = {}) {
  const action = String(args.action || 'create').trim().toLowerCase();
  const nowYear = new Date().getFullYear();
  const readDue = (v) => (isClearDateText(v) ? '' : (normalizeDateText(v, nowYear) || ''));

  if (action === 'list') {
    const status = parseTaskStatus(args.status);
    const priority = parseTaskPriority(args.priority);
    let rows = listTasks(db);
    if (status) rows = rows.filter((t) => t.status === status);
    if (priority) rows = rows.filter((t) => t.priority === priority);
    if (args.onlyOpen) rows = rows.filter((t) => t.status !== 'completed');
    const today = todayLocal();
    const lines = ['任务清单｜' + rows.length + ' 条'];
    for (const t of rows) {
      const late = t.status !== 'completed' && t.dueDate && t.dueDate < today ? '（已逾期）' : '';
      lines.push('- ' + taskLine(t) + late + (t.description ? '｜' + t.description : ''));
    }
    if (!rows.length) lines.push('（没有符合条件的任务）');
    return { ok: true, text: lines.join('\n'), count: rows.length };
  }

  if (action === 'create' || action === 'add' || action === 'new') {
    const items = Array.isArray(args.items)
      ? args.items.filter((it) => it && String(it.title || '').trim())
      : [];
    if (items.length) {
      const made = items.map((it) => saveTask(db, {
        title: it.title,
        description: it.description,
        priority: parseTaskPriority(it.priority) || 'medium',
        status: parseTaskStatus(it.status) || 'pending',
        dueDate: readDue(it.dueDate),
      }));
      return {
        ok: true,
        text: '已新建 ' + made.length + ' 条任务：\n' + made.map((t) => '- ' + taskLine(t)).join('\n'),
        ids: made.map((t) => t.id),
      };
    }
    const title = String(args.title || '').trim();
    if (!title) return { ok: false, text: '缺少任务标题：请按模板填「标题：…」。' };
    const rawDue = String(args.dueDate || '').trim();
    const dueDate = readDue(rawDue);
    if (rawDue && !isClearDateText(rawDue) && !dueDate) {
      return { ok: false, text: '截止日期没看懂：' + rawDue + '（请用 2026-12-05 或 12月5日）' };
    }
    const task = saveTask(db, {
      title,
      description: args.description,
      priority: parseTaskPriority(args.priority) || 'medium',
      status: parseTaskStatus(args.status) || 'pending',
      dueDate,
    });
    return { ok: true, text: '已新建任务：' + taskLine(task), id: task.id, task };
  }

  /* 其余动作都要先定位到具体任务 */
  let target = null;
  if (args.id) target = findTask(db, String(args.id));
  if (!target) {
    const key = String(args.title || args.keyword || '').trim();
    if (!key) return { ok: false, text: '缺少任务标题：请用「标题：…」指明是哪条任务。' };
    const hit = matchTasksByTitle(db, key);
    if (hit.task) target = hit.task;
    else if (hit.candidates.length) {
      return {
        ok: false,
        candidates: hit.candidates.map(taskLine),
        text: '匹配到多条任务，请指明是哪一条：\n'
          + hit.candidates.map((t, i) => (i + 1) + '. ' + taskLine(t)).join('\n'),
      };
    } else {
      const all = listTasks(db);
      return {
        ok: false,
        text: '没找到任务「' + key + '」'
          + (all.length ? '。当前任务：\n' + all.slice(0, 10).map((t) => '- ' + taskLine(t)).join('\n') : '（当前没有任务）'),
      };
    }
  }

  if (action === 'complete' || action === 'done' || action === 'finish') {
    const task = completeTask(db, target.id);
    return { ok: true, text: '已完成：' + taskLine(task), id: task.id, task };
  }

  if (action === 'delete' || action === 'remove' || action === 'cancel') {
    deleteTasks(db, [target.id]);
    return { ok: true, text: '已删除任务：' + target.title, id: target.id };
  }

  if (action === 'update' || action === 'edit' || action === 'modify') {
    const rawDue = String(args.dueDate || '').trim();
    const nextDue = rawDue ? readDue(rawDue) : target.dueDate;
    const patch = {
      id: target.id,
      title: String(args.newTitle || '').trim() || target.title,
      description: args.description != null ? String(args.description) : target.description,
      priority: parseTaskPriority(args.priority) || target.priority,
      status: parseTaskStatus(args.status) || target.status,
      dueDate: nextDue,
    };
    const task = saveTask(db, patch);
    const changed = [];
    if (task.title !== target.title) changed.push('标题→' + task.title);
    if (task.priority !== target.priority) changed.push('优先级→' + TASK_PRIORITY_CN[task.priority]);
    if (task.status !== target.status) changed.push('状态→' + TASK_STATUS_CN[task.status]);
    if (task.dueDate !== target.dueDate) changed.push('截止→' + (task.dueDate || '无'));
    if (task.description !== target.description) changed.push('描述已更新');
    return {
      ok: true,
      text: '已更新：' + taskLine(task) + (changed.length ? '（' + changed.join('，') + '）' : '（没有变化）'),
      id: task.id,
      task,
    };
  }

  return { ok: false, text: '未知操作：' + action + '（可用 create / update / complete / delete / list）' };
}

/* ---- 今日看板：把各模块「今天」的数据聚合成一屏 ---- */

/** ISO 时间 → 本地 YYYY-MM-DD（completedAt 等存的是 UTC ISO）。 */
function localDayOf(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso).slice(0, 10);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

/** 天数差（dateStr - today，按本地日算）。 */
function dayDiff(dateStr, today) {
  const a = new Date(dateStr + 'T00:00:00');
  const b = new Date(today + 'T00:00:00');
  if (isNaN(a.getTime()) || isNaN(b.getTime())) return 9999;
  return Math.round((a - b) / 86400000);
}

/**
 * 今日看板数据：任务 / 今日课程 / 请假 / 离堂条 / 提问 / 教学推进 + 目录状态。
 * 是否展示某块由前端按「设置 → 功能入口」的 hiddenTabs 决定，这里一律返回全量。
 */
function buildTodayOverview(db, root, opts = {}) {
  const today = todayLocal();
  const now = new Date();
  const weekday = (now.getDay() + 6) % 7; /* 0=周一，与 WEEK_NAMES 对齐 */
  const active = activeClasses(db);
  const cid = String(opts.classId || '').trim();
  const picked = cid ? findClass(db, cid) : (active[0] || null);
  const scoped = picked && !picked.archived ? picked : null;
  /* 班级范围：给了全局班级就只统计这个班，否则退回全部未归档班级 */
  const scopeList = scoped ? [scoped] : active;
  const students = scopeList.reduce((n, c) => n + listStudents(db, c.id).length, 0);
  const nameOfClass = new Map(active.map((c) => [c.id, c.name]));

  /* 任务 */
  const tasks = listTasks(db);
  const openTasks = tasks.filter((t) => t.status !== 'completed');
  const taskPrioRank = { high: 0, medium: 1, low: 2 };
  const taskStats = {
    total: tasks.length,
    open: openTasks.length,
    overdue: openTasks.filter((t) => t.dueDate && t.dueDate < today).length,
    dueToday: openTasks.filter((t) => t.dueDate === today).length,
    dueSoon: openTasks.filter((t) => t.dueDate && dayDiff(t.dueDate, today) >= 1 && dayDiff(t.dueDate, today) <= 3).length,
    doneToday: tasks.filter((t) => t.status === 'completed' && localDayOf(t.completedAt) === today).length,
    top: openTasks.slice()
      .sort((a, b) => {
        const ra = a.dueDate || '9999-12-31';
        const rb = b.dueDate || '9999-12-31';
        if (ra !== rb) return ra < rb ? -1 : 1;
        return (taskPrioRank[a.priority] ?? 1) - (taskPrioRank[b.priority] ?? 1);
      })
      .slice(0, 5)
      .map((t) => ({
        id: t.id, title: t.title, priority: t.priority, status: t.status, dueDate: t.dueDate,
        overdue: !!(t.dueDate && t.dueDate < today),
      })),
  };

  /* 请假：今天在假 + 超期未销假 */
  const leaveItems = [];
  let pendingReturn = 0;
  for (const c of scopeList) {
    for (const r of listLeaves(db, c.id)) {
      const end = r.endDate || r.startDate;
      if (r.status === '登记' && end && end < today) pendingReturn += 1;
      if (r.status === '登记' && r.startDate <= today && today <= end) {
        leaveItems.push({
          studentName: r.studentName, className: c.name,
          startDate: r.startDate, endDate: r.endDate, reason: r.reason, status: r.status,
        });
      }
    }
  }

  /* 离堂条：今天 + 理解程度分布 */
  const exits = listExitTickets(db, scoped ? scoped.id : '', { date: today });
  const exitLevels = { '懂了': 0, '有一点模糊': 0, '需要帮助': 0 };
  for (const t of exits) exitLevels[t.level] = (exitLevels[t.level] || 0) + 1;
  const exitHelp = exits
    .filter((t) => t.level === '需要帮助')
    .slice(0, 5)
    .map((t) => ({
      studentName: t.studentName, className: nameOfClass.get(t.classId) || '',
      clearText: t.clearText, unclearText: t.unclearText,
    }));

  /* 提问器：今天抽了几次 + 最近一位 */
  let quizCount = 0;
  let quizLast = null;
  for (const c of scopeList) {
    const rows = listQuizRecords(db, c.id, today);
    quizCount += rows.length;
    if (rows.length) {
      const first = rows[0];
      if (!quizLast || String(first.askedAt) > String(quizLast.askedAt)) {
        quizLast = { studentName: first.studentName, className: c.name, askedAt: first.askedAt };
      }
    }
  }

  /* 教学推进：备课 / 命题 / 学情近 7 天发起次数 + 最近一条 */
  const weekAgo = new Date(now.getTime() - 7 * 86400000).toISOString();
  const handoff = ['lesson', 'exam', 'analysis'].map((m) => {
    const rows = listRecords(db, m, 50);
    const latest = rows[0] || null;
    return {
      module: m,
      week: rows.filter((r) => String(r.created_at) >= weekAgo).length,
      latest: latest
        ? { title: latest.title || '', createdAt: latest.created_at, relDir: latest.rel_dir || '', sessionId: latest.session_id || '' }
        : null,
    };
  });

  /* 今日课程（跟随全局班级） */
  let schedule = null;
  if (scoped) {
    const config = getScheduleConfig(db, scoped.id);
    const timeOf = (p) => (config.times || []).find((t) => t.period === p) || null;
    const items = listScheduleItems(db, scoped.id)
      .filter((it) => it.weekDay === weekday && it.period > 0)
      .map((it) => {
        const tm = timeOf(it.period);
        return {
          period: it.period, start: tm ? tm.start : '', end: tm ? tm.end : '',
          subject: it.subject, room: it.room, teacher: it.teacher, remark: it.remark,
        };
      })
      .sort((a, b) => a.period - b.period);
    schedule = { classId: scoped.id, className: scoped.name, items, remark: config.remark || '' };
  }

  return {
    date: today,
    weekday,
    weekdayName: WEEK_NAMES[weekday] || '',
    root,
    teaching: teachingStats(root),
    scope: { classId: scoped ? scoped.id : '', className: scoped ? scoped.name : '' },
    classes: { total: active.length, students, list: active.map((c) => ({ id: c.id, name: c.name })) },
    tasks: taskStats,
    leaves: { today: leaveItems.length, pendingReturn, items: leaveItems.slice(0, 6) },
    exits: { count: exits.length, levels: exitLevels, help: exitHelp },
    quiz: { count: quizCount, last: quizLast },
    handoff,
    schedule,
  };
}

/* ---- 课程表 ---- */

const WEEK_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

function pad2(n) { return String(n).padStart(2, '0'); }
function minutesToHhmm(m) { return pad2(Math.floor(m / 60) % 24) + ':' + pad2(m % 60); }

/** 默认作息：上午 8:00 起每节 45 分钟、课间 10 分钟；午休 12:00–13:30；下午 13:40 起。 */
function defaultTimes(morning, afternoon) {
  const out = [];
  const total = morning + afternoon;
  for (let p = 1; p <= total; p += 1) {
    const base = p <= morning ? 8 * 60 + (p - 1) * 55 : 13 * 60 + 40 + (p - morning - 1) * 55;
    out.push({ period: p, start: minutesToHhmm(base), end: minutesToHhmm(base + 45) });
  }
  out.push({ period: 0, start: '12:00', end: '13:30' });
  return out.sort((a, b) => a.period - b.period);
}

function getScheduleConfig(db, classId) {
  const row = db.prepare('SELECT * FROM schedule_configs WHERE class_id = ?').get(classId);
  if (!row) {
    const morning = 4;
    const afternoon = 3;
    return { morning, afternoon, remark: '', times: defaultTimes(morning, afternoon) };
  }
  let times = [];
  try { times = JSON.parse(row.times); } catch { times = []; }
  if (!Array.isArray(times) || !times.length) times = defaultTimes(row.morning, row.afternoon);
  return { morning: row.morning, afternoon: row.afternoon, remark: row.remark || '', times };
}

function listScheduleItems(db, classId) {
  return db.prepare('SELECT * FROM schedule_items WHERE class_id = ? ORDER BY week_day, period').all(classId).map((r) => ({
    id: r.id,
    weekDay: r.week_day,
    period: r.period,
    subject: r.subject,
    teacher: r.teacher,
    room: r.room,
    color: r.color,
    remark: r.remark,
  }));
}

function saveScheduleItem(db, classId, input = {}) {
  if (!findClass(db, classId)) throw new Error('班级不存在');
  const weekDay = clampInt(input.weekDay, 0, 6, 0);
  const period = clampInt(input.period, 0, 20, 1);
  const subject = String(input.subject || '').trim();
  if (!subject && period !== 0) throw new Error('请填写科目');
  const payload = {
    subject: subject || '午休',
    teacher: String(input.teacher || '').trim(),
    room: String(input.room || '').trim(),
    color: String(input.color || '#409eff'),
    remark: String(input.remark || '').trim(),
  };
  const existing = db.prepare('SELECT id FROM schedule_items WHERE class_id = ? AND week_day = ? AND period = ?')
    .get(classId, weekDay, period);
  const now = nowIso();
  if (existing) {
    db.prepare('UPDATE schedule_items SET subject = ?, teacher = ?, room = ?, color = ?, remark = ?, updated_at = ? WHERE id = ?')
      .run(payload.subject, payload.teacher, payload.room, payload.color, payload.remark, now, existing.id);
    return { id: existing.id, ...payload };
  }
  const id = newId('sch');
  db.prepare('INSERT INTO schedule_items (id, class_id, week_day, period, subject, teacher, room, color, remark, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, classId, weekDay, period, payload.subject, payload.teacher, payload.room, payload.color, payload.remark, now);
  return { id, ...payload };
}

function deleteScheduleItem(db, id) {
  const row = db.prepare('SELECT * FROM schedule_items WHERE id = ?').get(String(id || ''));
  if (!row) throw new Error('课程不存在');
  db.prepare('DELETE FROM schedule_items WHERE id = ?').run(row.id);
  return { id: row.id };
}

function saveScheduleConfig(db, classId, input = {}) {
  if (!findClass(db, classId)) throw new Error('班级不存在');
  const cur = getScheduleConfig(db, classId);
  const morning = clampInt(input.morning, 1, 6, cur.morning);
  const afternoon = clampInt(input.afternoon, 0, 4, cur.afternoon);
  const remark = input.remark === undefined ? cur.remark : String(input.remark).trim();
  let times = Array.isArray(input.times) ? input.times : defaultTimes(morning, afternoon);
  times = times
    .filter((t) => t && Number.isFinite(Number(t.period)))
    .map((t) => ({ period: Number(t.period), start: String(t.start || ''), end: String(t.end || '') }));
  /* 节数变化后：保留已有自定义时间，补齐缺失节次，丢弃超出当前总节数的项 */
  const total = morning + afternoon;
  const merged = new Map(times.map((t) => [t.period, t]));
  for (const t of defaultTimes(morning, afternoon)) if (!merged.has(t.period)) merged.set(t.period, t);
  times = [...merged.values()]
    .filter((t) => t.period === 0 || (t.period >= 1 && t.period <= total))
    .sort((a, b) => a.period - b.period);
  if (!times.length) times = defaultTimes(morning, afternoon);
  db.prepare(`
    INSERT INTO schedule_configs (class_id, morning, afternoon, remark, times, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(class_id) DO UPDATE SET
      morning = excluded.morning, afternoon = excluded.afternoon,
      remark = excluded.remark, times = excluded.times, updated_at = excluded.updated_at
  `).run(classId, morning, afternoon, remark, JSON.stringify(times), nowIso());
  return getScheduleConfig(db, classId);
}

function renderScheduleText(cls, config, items) {
  const lines = [`${cls.name}｜上午 ${config.morning} 节、下午 ${config.afternoon} 节`];
  if (config.remark) lines.push('备注提醒：' + config.remark);
  const byKey = new Map(items.map((it) => [String(it.weekDay) + ':' + String(it.period), it]));
  const total = config.morning + config.afternoon;
  for (let day = 0; day < 7; day += 1) {
    const parts = [];
    for (let p = 1; p <= total; p += 1) {
      const it = byKey.get(day + ':' + p);
      if (it) parts.push(`第${p}节 ${it.subject}${it.teacher ? '(' + it.teacher + ')' : ''}${it.room ? '@' + it.room : ''}`);
    }
    const noon = byKey.get(day + ':0');
    lines.push(`${WEEK_NAMES[day]}：${parts.length ? parts.join('；') : '无课'}`);
    if (noon && noon.remark) lines.push(`  午休：${noon.remark}`);
  }
  return lines.join('\n');
}



/** 极简 CSV 解析：支持引号转义、逗号 / 制表符分隔、CRLF。 */
function parseCsv(text) {
  const s = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const firstLine = s.split('\n')[0] || '';
  const delim = (firstLine.split('\t').length > firstLine.split(',').length) ? '\t' : ',';
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i += 1; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
  return rows.map((r) => r.map((x) => String(x).trim())).filter((r) => r.some((x) => x !== ''));
}

const HEADER_ALIASES = {
  no: ['学号', '学籍号', '编号', '序号', 'no', 'id', 'number', 'studentno', 'student_no'],
  name: ['姓名', '名字', '学生姓名', 'name', 'student', 'studentname'],
  sex: ['性别', 'sex', 'gender'],
  birthDate: ['出生日期', '生日', '出生年月', 'birth', 'birthdate', 'birth_date', 'birthday'],
  guardian: ['家长', '家长姓名', '家长名', '监护人', 'guardian', 'parent'],
  phone: ['电话', '联系电话', '手机', '手机号', 'phone', 'tel', 'mobile'],
  note: ['备注', '备注信息', 'note', 'remark', 'comment'],
};

function headerKey(cell) {
  const v = String(cell || '').trim().toLowerCase();
  for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
    if (aliases.includes(v)) return key;
  }
  return '';
}

/** CSV → 学生数组；无表头时按「姓名」单列处理。 */
function parseRoster(csv) {
  const rows = parseCsv(csv);
  if (!rows.length) return [];
  const head = rows[0].map(headerKey);
  const hasHeader = head.some((k) => k !== '');
  const cols = hasHeader ? head : ['name'];
  const body = hasHeader ? rows.slice(1) : rows;
  const out = [];
  for (const r of body) {
    const rec = { no: '', name: '', sex: '', birthDate: '', guardian: '', phone: '', note: '' };
    cols.forEach((key, i) => { if (key && r[i] !== undefined) rec[key] = r[i]; });
    if (!rec.name) continue;
    out.push(rec);
  }
  return out;
}

function csvCell(v) {
  const s = String(v === undefined || v === null ? '' : v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function toCsv(students) {
  const lines = [['学号', '姓名', '性别', '出生日期', '家长姓名', '联系电话', '备注'].join(',')];
  for (const s of students) {
    lines.push([s.no, s.name, s.sex, s.birthDate, s.guardian, s.phone, s.note].map(csvCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}


/* ---- 材料数据（备课 / 命题 / 学情的参考文档文件夹） ---- */

const MATERIAL_EXTS = [
  'md', 'markdown', 'txt', 'pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx', 'csv',
  'png', 'jpg', 'jpeg', 'webp',
];

/**
 * 校验并盘点材料目录：绝对化 → 存在性 → 目录判定 → 文件计数（深度 ≤2，上限 200）。
 * @returns {ok, path?, reason?, fileCount?, files?}
 */
function inspectMaterialDir(input) {
  const raw = String(input || '').trim();
  if (!raw) return { ok: false, reason: '未填写文件夹路径', path: '' };
  const abs = resolve(raw);
  if (!existsSync(abs)) return { ok: false, reason: '文件夹不存在：' + abs, path: abs };
  let stat;
  try { stat = statSync(abs); } catch (e) { return { ok: false, reason: '无法读取该路径：' + String((e && e.message) || e), path: abs }; }
  if (!stat.isDirectory()) return { ok: false, reason: '这不是文件夹：' + abs, path: abs };
  const files = [];
  const walk = (dir, prefix, depth) => {
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      if (files.length >= 200) return;
      const name = ent.name;
      if (name.startsWith('.')) continue;
      const rel = prefix ? prefix + '/' + name : name;
      if (ent.isDirectory()) {
        if (depth < 2) walk(join(dir, name), rel, depth + 1);
        continue;
      }
      const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
      if (MATERIAL_EXTS.includes(ext)) files.push(rel);
    }
  };
  walk(abs, '', 0);
  return { ok: true, path: abs, fileCount: files.length, files };
}

/* ---------------- 任务模板（面板「交给 AI」的唯一事实源） ---------------- */

/** 备课可挂的课堂素材（key → 技能 / 展示名 / 产物文件名 / 需要的题目类型）。 */
const LESSON_MATERIALS = {
  'solid-geometry': { skill: 'edu-solid-geometry', label: '立体几何 3D 演示页', file: '3d-solid-geometry.html', need: '一道立体几何题' },
  'analytic-geometry': { skill: 'edu-analytic-geometry', label: '圆锥曲线交互页', file: 'analytic-geometry.html', need: '一道解析几何题' },
  'chem-reaction': { skill: 'edu-chem-reaction', label: '化学反应微观动画', file: 'chem-reaction.html', need: '一个化学反应或方程式' },
  'math-book': { skill: 'edu-math-book', label: '互动习题册页', file: 'math-book.html', need: '一道数学题' },
};

const ACTIONS = {
  'lesson-plan': {
    label: '备课 · 教学设计',
    module: 'lesson',
    title: (a) => '备课 · ' + (String(a.topic || '').trim() || '未命名课题'),
    summary: (a) => {
      const mats = (Array.isArray(a.materials) ? a.materials : []).filter((k) => LESSON_MATERIALS[k]);
      return [String(a.subject || '').trim(), String(a.grade || '').trim(), (String(a.period || '1').trim() || '1') + '课时',
        mats.length ? '素材 ' + mats.length + ' 项' : ''].filter(Boolean).join(' · ');
    },
    build(a) {
      const subject = String(a.subject || '').trim() || '未填写学科';
      const grade = String(a.grade || '').trim() || '未填写年级';
      const topic = String(a.topic || '').trim();
      const period = String(a.period || '').trim() || '1';
      const materials = (Array.isArray(a.materials) ? a.materials : []).filter((k) => LESSON_MATERIALS[k]);
      const sample = String(a.sample || '').trim();
      if (!topic) return { error: '请填写课题' };
      const lines = [
        `请为一次${period}课时的课做教学设计。`,
        `学科：${subject}；年级：${grade}；课题：${topic}。`,
        '',
        '执行要求：',
        '1. 先用 generate_lesson_plan 工具生成结构化教学设计文件（存入本次产物目录），然后**把内容写完整**——不允许留「（待填充）」占位；',
        '2. 按 lesson-design 技能的方法论补充：学情假设、教学目标（三维）、重难点、教学过程、板书设计、作业分层；',
      ];
      if (materials.length) {
        lines.push('3. 教案**写完并保存**之后，再按【课堂素材】清单调用对应技能生成课堂演示素材（教案优先，素材其次，别为了素材把教案留在骨架状态）；');
        lines.push('4. 完成后把教案与素材的文件路径、设计要点摘要一并回报，等待我的修改意见。');
        lines.push('', '【课堂素材】逐个生成，写到【本次产物目录】下的 materials/ 子目录（不存在先 mkdir -p）：');
        for (const key of materials) {
          const m = LESSON_MATERIALS[key];
          lines.push(`- ${m.skill} → materials/${m.file}（${m.label}，需要${m.need}）`);
        }
        lines.push(
          '',
          '素材硬性要求：',
          '- 中文界面；自包含单页 HTML（样式/脚本内联或本地文件），不依赖外网 CDN；',
          '- 答案与图示数值必须由技能自带的 kernel（sympy）算出来，不要心算，也不要只写静态结论；',
          '- 文件名严格用上面给的英文名；',
          '- 依赖缺失（如 ImportError）时在回复里明确写出缺哪个库，跳过该素材继续做教案，不要停下来问是否安装；',
          '- 自检**最多两轮**：起一次静态服务或无头截图确认「无控制台报错、公式/3D 正常」即可交付；不要反复调样式、截图不要超过 2 轮；',
          '- 临时构建脚本、模板副本、截图等中间文件统一放 materials/_build/，交付前删掉，只保留最终 .html；',
          '- 若宿主因沙箱限制弹出写入授权（approval），在回复里说明「请在会话里点允许后我继续」，不要静默失败。',
        );
        if (sample) {
          lines.push('', '素材题目原文（按此生成，不要自行换题）：', '"""', sample, '"""');
        } else {
          lines.push('', '素材题目：教师未提供。先从材料数据目录与本课课题里找可用例题；确实没有时，用技能自带的随机出题入口生成，并在回报里注明「素材题目为随机生成」。');
        }
      } else {
        lines.push('3. 完成后把文件路径与设计要点摘要回报给我，等待我的修改意见。');
      }
      return { text: lines.join('\n') };
    },
  },
  'exam-questions': {
    label: '命题 · 组卷',
    module: 'exam',
    title: (a) => '命题 · ' + (String(a.chapter || '').trim() || '未命名章节'),
    summary: (a) => {
      const types = Array.isArray(a.types) && a.types.length ? a.types.join('、') : '默认题型';
      const count = Number(a.count) > 0 ? Math.floor(Number(a.count)) : 10;
      return [types, count + '题', String(a.difficulty || '中等')].join(' · ');
    },
    build(a) {
      const chapter = String(a.chapter || '').trim();
      const types = Array.isArray(a.types) && a.types.length ? a.types.join('、') : '选择题、填空题、解答题';
      const count = Number(a.count) > 0 ? Math.floor(Number(a.count)) : 10;
      const difficulty = String(a.difficulty || '中等');
      if (!chapter) return { error: '请填写章节或知识点' };
      return {
        text: [
          `请围绕「${chapter}」出一组练习题。`,
          `题型：${types}；总题量：${count} 题；难度：${difficulty}。`,
          '',
          '执行要求：',
          '1. 按 exam-questions 技能的命题规范执行（知识点覆盖、梯度、答案与解析齐全）；',
          '2. 产出写入 teaching/ 目录下的组卷 md 文件；',
          '3. 回报文件路径与题目分布概览，等我在面板里验收。',
        ].join('\n'),
      };
    },
  },
  'learning-analysis': {
    label: '学情分析',
    module: 'analysis',
    title: (a) => '学情 · ' + (String(a.focus || '').trim() || '整体分析'),
    summary: (a) => {
      const material = String(a.material || '').trim().replace(/\s+/g, ' ');
      return material.length > 42 ? material.slice(0, 42) + '…' : material;
    },
    build(a) {
      const material = String(a.material || '').trim();
      const focus = String(a.focus || '').trim();
      if (!material) return { error: '请粘贴成绩数据或学情描述' };
      return {
        text: [
          '请做一次学情分析。原始材料如下：',
          '---',
          material,
          '---',
          focus ? `关注点：${focus}` : '',
          '',
          '执行要求：',
          '1. 按 learning-analysis 技能的方法执行：整体分布 → 分层归因 → 干预建议；',
          '2. 分析报告写入 teaching/ 目录；',
          '3. 回报核心结论（≤300 字）与文件路径。',
        ].filter(Boolean).join('\n'),
      };
    },
  },
};

/* ---------------- handoff：开新会话下发任务 ---------------- */

async function handoff(ctx, promptText) {
  const sc = svcOfImpl(ctx, 'sessionController');
  if (!sc || typeof sc.create !== 'function' || typeof sc.prompt !== 'function') {
    return { ok: false, reason: '当前环境无法自动开新对话，请把任务文本粘贴到对话框继续。', prompt: promptText };
  }
  try {
    const created = await sc.create({});
    const sessionId = created && created.sessionId;
    if (!sessionId) return { ok: false, reason: '没能开出新对话，请手动粘贴任务文本。', prompt: promptText };
    await sc.prompt({
      requestId: `edu-wb-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      sessionId,
      mode: 'queue',
      content: [{ type: 'text', text: promptText }],
    }, new AbortController().signal);
    return { ok: true, sessionId };
  } catch (e) {
    return { ok: false, reason: String((e && e.message) || e), prompt: promptText };
  }
}

/* ============================ 插件主体 ============================ */

export function apply(ctx) {
  const log = (m) => { try { ctx.logger?.info?.('edu-workbench: ' + m); } catch { /* 忽略 */ } };
  const guard = makeGuard(ctx);

  /* ---------------- HTTP 路由 ---------------- */
  const registerRoutes = () => {
    const ws = svcOfImpl(ctx, 'webServer');
    if (!ws || typeof ws.register !== 'function') { log('webServer 不可用，面板接口未注册'); return; }
    const disposers = [];
    const add = (path, opts, handler) => disposers.push(ws.register({
      kind: 'exact',
      path,
      handler: (req, res) => (guard(req, res, opts) ? handler(req, res) : undefined),
    }));

    add('/edu-workbench/api/meta', { methods: ['GET'] }, (req, res) => {
      json(res, 200, {
        ok: true,
        name,
        version: PKG_VERSION,
        actions: Object.entries(ACTIONS).map(([id, a]) => ({ id, label: a.label })),
      });
    });

    /* ---------------- 今日看板 ---------------- */

    add('/edu-workbench/api/today', { methods: ['GET'] }, (req, res) => {
      const classId = String(qs(req).classId || '').trim();
      const { root } = workspaceRoot(ctx);
      withDb(res, (db) => json(res, 200, { ok: true, today: buildTodayOverview(db, root, { classId }) }));
    });

    add('/edu-workbench/api/status', { methods: ['GET'] }, (req, res) => {
      const { root, how } = workspaceRoot(ctx);
      const stats = teachingStats(root);
      const sc = svcOfImpl(ctx, 'sessionController');
      json(res, 200, {
        ok: true,
        root,
        rootHow: how,
        teaching: stats,
        hasSession: !!(sc && typeof sc.create === 'function'),
      });
    });

    add('/edu-workbench/api/settings', { methods: ['GET'] }, (req, res) => {
      withDb(res, (db) => json(res, 200, { ok: true, ...getWorkbenchSettings(db) }));
    });

    add('/edu-workbench/api/settings/save', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db) => json(res, 200, { ok: true, ...saveWorkbenchSettings(db, body) }));
    });

    add('/edu-workbench/api/handoff', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      const actionId = String(body.action || '');
      const action = ACTIONS[actionId];
      if (!action) { json(res, 400, { ok: false, reason: '未知任务类型：' + actionId }); return; }
      const built = action.build(body || {});
      if (built.error) { json(res, 400, { ok: false, reason: built.error }); return; }

      const moduleKey = action.module || 'lesson';
      const title = typeof action.title === 'function' ? action.title(body || {}) : action.label;
      const summary = typeof action.summary === 'function' ? action.summary(body || {}) : '';
      const record = { id: newId('rec'), module: moduleKey, action: actionId, title, summary, payload: body || {}, relDir: '', sessionId: '', materialDir: '' };

      /* 材料数据（可选）：三个模块统一的参考文档文件夹，先校验再落库 */
      let material = null;
      const materialInput = String((body || {}).materialDir || '').trim();
      if (materialInput) {
        material = inspectMaterialDir(materialInput);
        if (!material.ok) { json(res, 400, { ok: false, reason: '材料数据目录不可用：' + material.reason }); return; }
        record.materialDir = material.path;
      }

      /* 本次产物目录 + 使用者与要求，一起注入任务文本 */
      let promptText = built.text;
      try {
        const { root } = workspaceRoot(ctx);
        const db = openDb(root);
        const dir = makeRecordDir(root, moduleKey, title);
        record.relDir = dir.rel;
        const head = [];
        const ctxLines = contextBlock(getWorkbenchSettings(db), moduleKey);
        if (ctxLines.length) head.push('【使用者与要求】', ...ctxLines, '');
        if (material) {
          head.push(
            '【参考材料】' + material.path,
            '该文件夹是教师自己存放的参考基础文档（共 ' + material.fileCount + ' 个可读文件'
              + (material.files.length ? '，例如：' + material.files.slice(0, 12).join('、') : '')
              + '）。动笔前先浏览该目录，必要时逐个读取相关文档，把其中的事实、要求与素材作为依据；引用时注明来源文件名。',
            '注意：材料目录是**只读参考**，不要在其中新建、修改或删除任何文件，也不要把它当作产物输出位置。',
            '',
          );
        }
        head.push('【本次产物目录】' + dir.abs, '请把本次任务的全部产物写入该目录（不要写到别处），回报时给出完整文件路径。', '');
        promptText = head.join('\n') + built.text.split('teaching/ 目录').join(dir.rel + ' 目录');
      } catch { /* 目录或设置不可用时按原任务下发 */ }

      const r = await handoff(ctx, promptText);
      if (r.ok && r.sessionId) record.sessionId = r.sessionId;
      let recordId = '';
      try {
        const { root } = workspaceRoot(ctx);
        recordId = insertRecord(openDb(root), record);
      } catch { /* 记录失败不影响任务下发 */ }
      json(res, 200, { ok: true, actionLabel: action.label, recordId, outputDir: record.relDir, materialDir: record.materialDir, ...r });
    });

    /* ---------------- 材料数据（目录校验/盘点，三个模块共用） ---------------- */

    add('/edu-workbench/api/materials/check', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      const info = inspectMaterialDir(body.path);
      json(res, 200, {
        ok: !!info.ok,
        reason: info.reason || '',
        path: info.path || '',
        fileCount: info.fileCount || 0,
        files: (info.files || []).slice(0, 30),
      });
    });

    /* ---------------- 发起记录（备课 / 命题 / 学情） ---------------- */

    add('/edu-workbench/api/records', { methods: ['GET'] }, (req, res) => {
      const module = String(qs(req).module || '').trim();
      const limit = Math.min(Number(qs(req).limit) || 100, 300);
      withDb(res, (db, root) => {
        json(res, 200, { ok: true, records: listRecords(db, module, limit).map((r) => recordView(r, root)) });
      });
    });

    add('/edu-workbench/api/records/delete', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db) => {
        const ok = removeRecord(db, body.id);
        json(res, ok ? 200 : 404, ok ? { ok: true } : { ok: false, reason: '记录不存在' });
      });
    });

    /* ---------------- 离堂条 ---------------- */

    add('/edu-workbench/api/exit', { methods: ['GET'] }, (req, res) => {
      const query = qs(req);
      const classId = String(query.classId || '').trim();
      const filter = {
        date: String(query.date || '').trim(),
        from: String(query.from || '').trim(),
        to: String(query.to || '').trim(),
      };
      withDb(res, (db) => json(res, 200, {
        ok: true,
        filter: exitFilterEcho(filter),
        tickets: listExitTickets(db, classId, filter),
      }));
    });

    add('/edu-workbench/api/exit/save', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db) => {
        const saved = saveExitTicket(db, body);
        const filter = { date: body.date, from: body.from, to: body.to };
        json(res, 200, {
          ok: true,
          id: saved.id,
          filter: exitFilterEcho(filter),
          tickets: listExitTickets(db, String(body.classId || '').trim(), filter),
        });
      });
    });

    add('/edu-workbench/api/exit/delete', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db) => json(res, 200, { ok: true, changed: deleteExitTickets(db, body.ids) }));
    });

    /* ---------------- 任务 ---------------- */

    add('/edu-workbench/api/tasks', { methods: ['GET'] }, (req, res) => {
      withDb(res, (db) => json(res, 200, { ok: true, tasks: listTasks(db) }));
    });

    add('/edu-workbench/api/tasks/save', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db) => {
        const task = saveTask(db, body);
        json(res, 200, { ok: true, id: task.id, task, tasks: listTasks(db) });
      });
    });

    add('/edu-workbench/api/tasks/complete', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db) => {
        const task = completeTask(db, body.id);
        json(res, 200, { ok: true, task, tasks: listTasks(db) });
      });
    });

    add('/edu-workbench/api/tasks/delete', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db) => json(res, 200, { ok: true, changed: deleteTasks(db, body.ids || [body.id]) }));
    });

    /* ---------------- 提问器 ---------------- */

    add('/edu-workbench/api/quiz', { methods: ['GET'] }, (req, res) => {
      const classId = String(qs(req).classId || '').trim();
      const date = String(qs(req).date || '').trim();
      withDb(res, (db) => json(res, 200, { ok: true, date, records: listQuizRecords(db, classId, date) }));
    });

    add('/edu-workbench/api/quiz/draw', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db) => {
        const r = drawQuizStudent(db, body.classId);
        if (!r.ok) { json(res, 200, { ok: false, reason: r.reason }); return; }
        json(res, 200, { ok: true, student: r.student, record: r.record, class: r.class, rosterSize: r.rosterSize });
      });
    });

    add('/edu-workbench/api/quiz/remark', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db) => json(res, 200, { ok: true, record: updateQuizRemark(db, body.id, body.remark) }));
    });

    add('/edu-workbench/api/quiz/delete', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db) => json(res, 200, { ok: true, removed: deleteQuizRecord(db, body.id) }));
    });

    /* ---------------- 请假 ---------------- */

    add('/edu-workbench/api/leaves', { methods: ['GET'] }, (req, res) => {
      const classId = String(qs(req).classId || '').trim();
      withDb(res, (db) => json(res, 200, { ok: true, leaves: listLeaves(db, classId) }));
    });

    add('/edu-workbench/api/leaves/save', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db, root) => {
        const saved = saveLeave(db, body);
        if (body.image) {
          const rel = saveLeavePhoto(root, saved.id, body.image);
          if (rel) db.prepare('UPDATE leave_records SET image_path = ?, updated_at = ? WHERE id = ?').run(rel, nowIso(), saved.id);
        }
        json(res, 200, {
          ok: true,
          id: saved.id,
          leaves: listLeaves(db, String(body.classId || '').trim()),
        });
      });
    });

    add('/edu-workbench/api/leaves/status', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      const status = String(body.status || '已销假');
      if (!LEAVE_STATUSES.includes(status)) { json(res, 400, { ok: false, reason: '状态只能是 登记 / 已销假' }); return; }
      withDb(res, (db) => json(res, 200, { ok: true, changed: setLeavesStatus(db, body.ids, status) }));
    });

    add('/edu-workbench/api/leaves/delete', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db) => json(res, 200, { ok: true, changed: deleteLeaves(db, body.ids) }));
    });

    add('/edu-workbench/api/leaves/photo', { methods: ['GET'] }, (req, res) => {
      withDb(res, (db, root) => {
        const abs = leavePhotoAbs(db, root, qs(req).id);
        if (!abs) { json(res, 404, { ok: false, reason: '没有请假条照片' }); return; }
        try {
          const buf = readFileSync(abs);
          res.statusCode = 200;
          res.setHeader('Content-Type', mimeOfImage(abs));
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('Content-Length', String(buf.length));
          res.end(buf);
        } catch (e) {
          json(res, 500, { ok: false, reason: String((e && e.message) || e) });
        }
      });
    });

    add('/edu-workbench/api/records/reveal', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db, root) => {
        const row = findRecord(db, body.id);
        if (!row) { json(res, 404, { ok: false, reason: '记录不存在' }); return; }
        const abs = row.rel_dir ? join(root, ...row.rel_dir.split('/')) : '';
        if (!abs || !existsSync(abs)) { json(res, 404, { ok: false, reason: '产物目录不存在（可能已被删除）' }); return; }
        const ok = openInFileManager(abs);
        json(res, ok ? 200 : 500, ok ? { ok: true, path: abs } : { ok: false, reason: '宿主无法打开文件管理器' });
      });
    });

    add('/edu-workbench/api/records/material/open', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db, root) => {
        const row = findRecord(db, body.id);
        if (!row) { json(res, 404, { ok: false, reason: '记录不存在' }); return; }
        const name = String(body.name || '').trim();
        if (!name || name !== basename(name) || name.includes('..') || !/\.html?$/i.test(name)) {
          json(res, 400, { ok: false, reason: '素材文件名不合法' });
          return;
        }
        const dir = join(root, ...String(row.rel_dir || '').split('/'), 'materials');
        const abs = join(dir, name);
        if (!row.rel_dir || !existsSync(abs)) { json(res, 404, { ok: false, reason: '素材文件不存在（可能还没生成）' }); return; }
        const ok = openInFileManager(abs);
        json(res, ok ? 200 : 500, ok ? { ok: true, path: abs } : { ok: false, reason: '宿主无法打开文件' });
      });
    });

    /* ---------------- 班级与学生（SQLite） ---------------- */

    const withDb = (res, fn) => {
      try {
        const { root } = workspaceRoot(ctx);
        const db = openDb(root);
        fn(db, root);
      } catch (e) {
        json(res, 500, { ok: false, reason: String((e && e.message) || e) });
      }
    };

    add('/edu-workbench/api/classes', { methods: ['GET'] }, (req, res) => {
      withDb(res, (db) => json(res, 200, { ok: true, classes: listClasses(db) }));
    });

    add('/edu-workbench/api/classes/roster', { methods: ['GET'] }, (req, res) => {
      withDb(res, (db) => {
        const id = qs(req).id;
        const cls = findClass(db, id);
        if (!cls) { json(res, 404, { ok: false, reason: '班级不存在' }); return; }
        json(res, 200, { ok: true, class: cls, students: listStudents(db, cls.id) });
      });
    });

    add('/edu-workbench/api/classes/create', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db) => json(res, 200, { ok: true, class: createClass(db, body) }));
    });

    add('/edu-workbench/api/classes/update', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db) => json(res, 200, { ok: true, class: updateClass(db, body.id, body) }));
    });

    add('/edu-workbench/api/classes/archive', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db) => {
        const cls = setClassArchived(db, body.id, body.archived !== false);
        json(res, 200, { ok: true, class: cls });
      });
    });

    add('/edu-workbench/api/classes/delete', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db) => json(res, 200, { ok: true, removed: deleteClass(db, body.id) }));
    });

    add('/edu-workbench/api/classes/students/add', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db) => json(res, 200, { ok: true, student: addStudent(db, body.classId, body) }));
    });

    add('/edu-workbench/api/classes/students/update', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db) => json(res, 200, { ok: true, student: updateStudent(db, body.id, body) }));
    });

    add('/edu-workbench/api/classes/students/remove', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db) => json(res, 200, { ok: true, removed: removeStudent(db, body.id) }));
    });

    /* 导入：给了 classId 追加到该班；否则用 name/grade/subject 新建班级再导入 */
    add('/edu-workbench/api/classes/import', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db) => {
        const roster = parseRoster(body.csv);
        if (!roster.length) { json(res, 400, { ok: false, reason: '没有解析到学生（需包含「姓名」列，或单列姓名）' }); return; }
        const cls = body.classId
          ? findClass(db, body.classId)
          : createClass(db, { name: body.name || ('导入班级 ' + new Date().toLocaleDateString('zh-CN')), grade: body.grade, subject: body.subject });
        if (!cls) { json(res, 404, { ok: false, reason: '班级不存在' }); return; }
        let added = 0;
        for (const s of roster) { addStudent(db, cls.id, s); added += 1; }
        json(res, 200, { ok: true, class: cls, added, total: listStudents(db, cls.id).length });
      });
    });

    add('/edu-workbench/api/classes/export', { methods: ['GET'] }, (req, res) => {
      withDb(res, (db) => {
        const cls = findClass(db, qs(req).id);
        if (!cls) { json(res, 404, { ok: false, reason: '班级不存在' }); return; }
        const csv = toCsv(listStudents(db, cls.id));
        const filename = encodeURIComponent(cls.name.replace(/[\\/:*?"<>|]/g, '_') + '-学生名单.csv');
        try {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/csv; charset=utf-8');
          res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${filename}`);
          res.setHeader('Cache-Control', 'no-store');
          res.end(csv);
        } catch { /* 已发送 */ }
      });
    });

    /* ---------------- 座位表 ---------------- */

    add('/edu-workbench/api/seats', { methods: ['GET'] }, (req, res) => {
      withDb(res, (db) => {
        const id = qs(req).classId;
        if (!id) { json(res, 400, { ok: false, reason: '缺少 classId' }); return; }
        json(res, 200, { ok: true, ...getSeatLayout(db, id) });
      });
    });

    add('/edu-workbench/api/seats/save', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db) => {
        if (!body.classId) { json(res, 400, { ok: false, reason: '缺少 classId' }); return; }
        json(res, 200, { ok: true, ...saveSeatLayout(db, body.classId, body) });
      });
    });

    /* ---------------- 课程表 ---------------- */

    add('/edu-workbench/api/schedule', { methods: ['GET'] }, (req, res) => {
      withDb(res, (db) => {
        const id = qs(req).classId;
        if (!id) { json(res, 400, { ok: false, reason: '缺少 classId' }); return; }
        const cls = findClass(db, id);
        if (!cls) { json(res, 404, { ok: false, reason: '班级不存在' }); return; }
        json(res, 200, { ok: true, class: cls, config: getScheduleConfig(db, cls.id), items: listScheduleItems(db, cls.id) });
      });
    });

    add('/edu-workbench/api/schedule/item/save', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db) => {
        if (!body.classId) { json(res, 400, { ok: false, reason: '缺少 classId' }); return; }
        json(res, 200, { ok: true, item: saveScheduleItem(db, body.classId, body) });
      });
    });

    add('/edu-workbench/api/schedule/item/delete', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db) => json(res, 200, { ok: true, removed: deleteScheduleItem(db, body.id) }));
    });

    add('/edu-workbench/api/schedule/config', { methods: ['POST'], json: true }, async (req, res) => {
      let body = {};
      try { body = await readJsonBody(req); } catch (e) { json(res, 400, { ok: false, reason: String(e.message) }); return; }
      withDb(res, (db) => {
        if (!body.classId) { json(res, 400, { ok: false, reason: '缺少 classId' }); return; }
        json(res, 200, { ok: true, config: saveScheduleConfig(db, body.classId, body) });
      });
    });

    ctx.effect?.(() => disposers, 'edu-workbench: routes');
    log('路由已注册（/edu-workbench/api/*）');
  };
  /* ---------------- agent 工具 ---------------- */
  const registerTools = () => {
    const toolsSvc = svcOfImpl(ctx, 'tools');
    if (!toolsSvc || typeof toolsSvc.register !== 'function') { log('tools 服务不可用'); return; }

    toolsSvc.register({
      name: 'edu_workbench_status',
      description: '教学工作台：查看当前工作区教学目录（teaching/）的状态——课次文件夹数、文件数、工作区根。回答"教学工作台里有什么/备课材料在哪"时使用。',
      parameters: { type: 'object', properties: {} },
      output: { schema: { type: 'object' }, render: (_a, v) => text(v.text) },
      execute() {
        const { root, how } = workspaceRoot(ctx);
        const s = teachingStats(root);
        const lines = [
          `教学工作台｜工作区：${root}（探测方式：${how}）`,
          `教学目录：${s.dir} ${s.exists ? '' : '（尚未创建）'}`,
          `课次文件夹：${s.courses} 个｜散置文件：${s.files} 个`,
        ];
        return Promise.resolve({ text: lines.join('\n'), root, teaching: s });
      },
      presentCall: () => ({ card: 'generic', title: '教学工作台状态', kind: 'read' }),
    });

    toolsSvc.register({
      name: 'edu_classes',
      description: '教学工作台·班级库：查看/新建班级、查看学生名单、按 CSV 文本导入学生。班级名称由 类型+入学年份+班级 自动生成（如 小学/2026/13 → 小学一年级(13)班）。action=list 列班级；roster 看某班名单（需 classId）；create 新建（需 kind、enrollYear、classNo，可选 note）；import 导入（csv；给 classId 追加，否则用 kind/enrollYear/classNo 建班）。做学情分析前先用 roster 取名单。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', description: 'list | roster | create | import' },
          classId: { type: 'string', description: '班级 id（roster / import 追加时必填）' },
          kind: { type: 'string', description: '类型：幼儿园 | 小学 | 初中 | 高中' },
          enrollYear: { type: 'string', description: '入学年份，4 位数字，如 2026' },
          classNo: { type: 'string', description: '班级号，如 13（生成 (13)班）' },
          note: { type: 'string', description: '备注（可选）' },
          csv: { type: 'string', description: 'import 时的 CSV 文本（含表头：学号,姓名,性别,备注）' },
          includeArchived: { type: 'boolean', description: 'action=list 时是否包含已归档班级（默认 false）' },
        },
        required: ['action'],
      },
      output: { schema: { type: 'object' }, render: (_a, v) => text(v.text) },
      execute(rawArgs) {
        const args = rawArgs || {};
        const action = String(args.action || 'list');
        try {
          const { root } = workspaceRoot(ctx);
          const db = openDb(root);
          if (action === 'list') {
            const includeArchived = args.includeArchived === true;
            const classes = listClasses(db, { includeArchived });
            const archivedCount = listClasses(db).filter((c) => c.archived).length;
            const lines = [`班级库｜工作区：${root}`, `班级数：${classes.length}${includeArchived ? '（含归档 ' + archivedCount + '）' : archivedCount ? '（已归档 ' + archivedCount + ' 个，默认不列）' : ''}`];
            for (const c of classes) lines.push(`- ${c.name}｜${c.studentCount} 人｜类型 ${c.kind || '未填'}｜入学 ${c.enrollYear || '未填'}${c.archived ? '｜已归档' : ''}${c.note ? '｜' + c.note : ''}｜id=${c.id}`);
            if (!classes.length) lines.push('（还没有班级；在「教学工作台 → 班级」里新建，或用 create / import）');
            return Promise.resolve({ text: lines.join('\n'), classes });
          }
          if (action === 'roster') {
            const cls = findClass(db, args.classId);
            if (!cls) return Promise.resolve({ text: '班级不存在：' + String(args.classId || ''), ok: false });
            const students = listStudents(db, cls.id);
            const lines = [`${cls.name}｜${students.length} 人`];
            for (const s of students) {
              const extra = [s.sex, s.birthDate, s.guardian, s.phone, s.note].filter(Boolean);
              lines.push(`- ${s.no ? s.no + ' ' : ''}${s.name}${extra.length ? '｜' + extra.join('｜') : ''}`);
            }
            if (!students.length) lines.push('（名单为空）');
            return Promise.resolve({ text: lines.join('\n'), class: cls, students });
          }
          if (action === 'create') {
            const cls = createClass(db, args);
            return Promise.resolve({ text: `已创建班级：${cls.name}｜id=${cls.id}`, class: cls });
          }
          if (action === 'import') {
            const roster = parseRoster(args.csv);
            if (!roster.length) return Promise.resolve({ text: '没有解析到学生（需包含「姓名」列，或单列姓名）', ok: false });
            const cls = args.classId ? findClass(db, args.classId) : createClass(db, args);
            if (!cls) return Promise.resolve({ text: '班级不存在：' + String(args.classId || ''), ok: false });
            for (const s of roster) addStudent(db, cls.id, s);
            return Promise.resolve({ text: `已导入 ${roster.length} 人到「${cls.name}」，当前共 ${listStudents(db, cls.id).length} 人`, class: cls, added: roster.length });
          }
          return Promise.resolve({ text: '未知 action：' + action + '（可用 list / roster / create / import）', ok: false });
        } catch (e) {
          return Promise.resolve({ text: '班级库操作失败：' + String((e && e.message) || e), ok: false });
        }
      },
      presentCall: (a) => ({ card: 'generic', title: '班级库：' + String((a && a.action) || 'list'), kind: a && a.action !== 'list' && a.action !== 'roster' ? 'edit' : 'read' }),
    });

    toolsSvc.register({
      name: 'edu_seats',
      description: '教学工作台·座位表：读取某班当前座位排布（讲台在前，按排/列返回姓名）。action=get（默认）需 classId；classId 省略时可传 className 关键字模糊匹配。回答「某班座位怎么排 / 谁坐第几排」或需要按座位点名时使用。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', description: 'get（默认）' },
          classId: { type: 'string', description: '班级 id' },
          className: { type: 'string', description: '班级名称关键字（未给 classId 时用于匹配）' },
        },
      },
      output: { schema: { type: 'object' }, render: (_a, v) => text(v.text) },
      execute(rawArgs) {
        const args = rawArgs || {};
        try {
          const { root } = workspaceRoot(ctx);
          const db = openDb(root);
          let cls = args.classId ? findClass(db, args.classId) : null;
          if (!cls && args.className) {
            const key = String(args.className).trim();
            cls = listClasses(db).find((c) => c.name.includes(key)) || null;
          }
          if (!cls) {
            const names = activeClasses(db).map((c) => c.name).join('、') || '（暂无班级）';
            return Promise.resolve({ text: '未找到班级。现有班级：' + names, ok: false });
          }
          const data = getSeatLayout(db, cls.id);
          return Promise.resolve({ text: renderSeatText(data), class: data.class, columns: data.columns, targetRows: data.targetRows, placed: data.layout.length });
        } catch (e) {
          return Promise.resolve({ text: '座位表读取失败：' + String((e && e.message) || e), ok: false });
        }
      },
      presentCall: () => ({ card: 'generic', title: '座位表', kind: 'read' }),
    });

    toolsSvc.register({
      name: 'edu_schedule',
      description: '教学工作台·课程表：读取某班一周课表（周一~周日、上下午节次、科目/教师/教室、午休备注、备注提醒）。classId 或 className 关键字任选其一。回答「某班周几第几节上什么」「这周课表怎么排」时使用。',
      parameters: {
        type: 'object',
        properties: {
          classId: { type: 'string', description: '班级 id' },
          className: { type: 'string', description: '班级名称关键字（未给 classId 时模糊匹配）' },
        },
      },
      output: { schema: { type: 'object' }, render: (_a, v) => text(v.text) },
      execute(rawArgs) {
        const args = rawArgs || {};
        try {
          const { root } = workspaceRoot(ctx);
          const db = openDb(root);
          let cls = args.classId ? findClass(db, args.classId) : null;
          if (!cls && args.className) {
            const key = String(args.className).trim();
            cls = listClasses(db).find((c) => c.name.includes(key)) || null;
          }
          if (!cls) {
            const names = listClasses(db).map((c) => c.name).join('、') || '（暂无班级）';
            return Promise.resolve({ text: '未找到班级。已有班级：' + names, ok: false });
          }
          const config = getScheduleConfig(db, cls.id);
          const items = listScheduleItems(db, cls.id);
          return Promise.resolve({ text: renderScheduleText(cls, config, items), class: cls, config, items });
        } catch (e) {
          return Promise.resolve({ text: '课程表读取失败：' + String((e && e.message) || e), ok: false });
        }
      },
      presentCall: () => ({ card: 'generic', title: '课程表', kind: 'read' }),
    });
    toolsSvc.register({
      name: 'edu_leaves',
      description: '教学工作台·请假：读取某班请假记录（学生、起止日期、请假事由、状态 登记/已销假）。可按日期筛选当天在请假区间内的记录。回答「今天谁请假」「某人请了几天」时使用。',
      parameters: {
        type: 'object',
        properties: {
          classId: { type: 'string', description: '班级 id' },
          className: { type: 'string', description: '班级名称关键字（未给 classId 时模糊匹配）' },
          date: { type: 'string', description: '只看这一天（YYYY-MM-DD），留空看全部' },
          status: { type: 'string', description: '登记 / 已销假，留空看全部' },
        },
      },
      output: { schema: { type: 'object' }, render: (_a, v) => text(v.text) },
      execute(rawArgs) {
        const args = rawArgs || {};
        try {
          const { root } = workspaceRoot(ctx);
          const db = openDb(root);
          let cls = args.classId ? findClass(db, args.classId) : null;
          if (!cls && args.className) {
            const key = String(args.className).trim();
            cls = listClasses(db).find((c) => c.name.includes(key)) || null;
          }
          if (!cls) {
            const names = listClasses(db).map((c) => c.name).join('、') || '（暂无班级）';
            return Promise.resolve({ text: '未找到班级。已有班级：' + names, ok: false });
          }
          const date = String(args.date || '').trim();
          const status = String(args.status || '').trim();
          let rows = listLeaves(db, cls.id);
          if (date) rows = rows.filter((r) => r.startDate <= date && date <= r.endDate);
          if (status) rows = rows.filter((r) => r.status === status);
          const lines = [`${cls.name} 请假记录｜${rows.length} 条${date ? '（' + date + '）' : ''}`];
          for (const r of rows) {
            lines.push(`- ${r.studentName}｜${r.startDate}~${r.endDate}｜${r.reason}｜${r.status}${r.remark ? '｜' + r.remark : ''}`);
          }
          if (!rows.length) lines.push('（没有符合条件的请假记录）');
          return Promise.resolve({ text: lines.join('\n'), class: cls, leaves: rows });
        } catch (e) {
          return Promise.resolve({ text: '请假记录读取失败：' + String((e && e.message) || e), ok: false });
        }
      },
      presentCall: () => ({ card: 'generic', title: '请假记录', kind: 'read' }),
    });
    toolsSvc.register({
      name: 'edu_leave_register',
      description: '教学工作台「请假」模块的对话入口：action=register 登记请假；action=return 销假（学生返校/复课，把记录改为「已销假」）；action=cancel 取消请假（用户明确说「取消/撤销/删掉这条请假」时，直接删除该条记录）。自动匹配班级与学生、日期规范成 YYYY-MM-DD、登记时电话与体温写入备注；同班同学生同日已有「登记」记录时改为更新。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', description: 'register=登记（默认）；return=销假（状态改为「已销假」，保留记录）；cancel=取消请假（删除该条记录）' },
          className: { type: 'string', description: '班级名称，如 初中一年级(1)班（与 classId 二选一，优先 classId）' },
          classId: { type: 'string', description: '班级 id' },
          studentName: { type: 'string', description: '学生姓名，按该班名单匹配' },
          startDate: { type: 'string', description: '日期：登记时为开始日期；销假/取消时用来定位是哪一条；均接受「2026年12月3日」' },
          endDate: { type: 'string', description: '结束日期，YYYY-MM-DD；单日请假留空' },
          reason: { type: 'string', description: '请假事由' },
          phone: { type: 'string', description: '联系电话（可空）' },
          temperature: { type: 'string', description: '体温（可空）' },
          remark: { type: 'string', description: '其他备注（可空）' },
        },
        required: ['studentName'],
      },
      output: { schema: { type: 'object' }, render: (_a, v) => text(v.text) },
      execute(rawArgs) {
        try {
          const { root } = workspaceRoot(ctx);
          const db = openDb(root);
          const args = rawArgs || {};
          const action = String(args.action || 'register').trim().toLowerCase();
          const r = action === 'return' || action === 'checkout'
            ? markLeaveReturned(db, args)
            : (action === 'cancel' || action === 'delete' || action === 'remove')
              ? cancelLeaveFromChat(db, args)
              : registerLeaveFromChat(db, args);
          /* 只放有值的字段：undefined 会让输出序列化报 "not lossless JSON" */
          const out = {
            text: String(r.text || ''),
            ok: !!r.ok,
            updated: !!r.updated,
            alreadyReturned: !!r.already,
            recordId: r.id ? String(r.id) : '',
            className: r.class ? String(r.class.name) : '',
            studentName: r.student ? String(r.student.name) : '',
          };
          if (Array.isArray(r.candidates) && r.candidates.length) out.candidates = r.candidates.map((c) => String(c));
          return Promise.resolve(out);
        } catch (e) {
          return Promise.resolve({ text: '请假登记失败：' + String((e && e.message) || e), ok: false });
        }
      },
      presentCall: (a) => {
        const act = String((a && a.action) || 'register');
        const label = act === 'return' || act === 'checkout' ? '销假：' : (act === 'cancel' || act === 'delete' || act === 'remove') ? '取消请假：' : '登记请假：';
        return { card: 'generic', title: label + String((a && a.studentName) || ''), kind: 'edit' };
      },
    });
    toolsSvc.register({
      name: 'edu_tasks',
      description: '教学工作台「任务」模块的对话入口，按规范模板创建 / 修改 / 完成 / 删除 / 查询个人待办。action=create 新建（title 必填，可带 priority/status/dueDate/description，或用 items 批量）；action=update 修改（title 或 keyword 定位原任务，newTitle 改标题，只传要改的字段）；action=complete 标记完成；action=delete 删除（不可逆，仅在用户明确要求时）；action=list 查询清单。标题按「精确 → 包含」匹配，多条命中会返回候选。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', description: 'create=新建（默认）；update=修改；complete=完成；delete=删除；list=查询' },
          title: { type: 'string', description: '任务标题：新建时是标题；修改/完成/删除时用来定位原任务（可只给关键字）' },
          newTitle: { type: 'string', description: '修改后的新标题（仅 update，改标题时用）' },
          priority: { type: 'string', description: '优先级：高 / 中 / 低（也接受 high / medium / low）' },
          status: { type: 'string', description: '状态：待处理 / 进行中 / 已完成' },
          dueDate: { type: 'string', description: '截止日期，YYYY-MM-DD 或「12月5日」；填「无 / 清除」表示清空' },
          description: { type: 'string', description: '任务描述' },
          keyword: { type: 'string', description: '定位用关键字（与 title 二选一）' },
          id: { type: 'string', description: '任务 id（精确匹配，优先于标题）' },
          onlyOpen: { type: 'boolean', description: 'list 时只看未完成的任务' },
          items: {
            type: 'array',
            description: '批量新建：每项 { title, priority, status, dueDate, description }',
            items: { type: 'object' },
          },
        },
      },
      output: { schema: { type: 'object' }, render: (_a, v) => text(v.text) },
      execute(rawArgs) {
        try {
          const { root } = workspaceRoot(ctx);
          const db = openDb(root);
          const r = taskFromChat(db, rawArgs || {});
          const out = { text: String(r.text || ''), ok: !!r.ok };
          if (r.id) out.taskId = String(r.id);
          if (r.count != null) out.count = Number(r.count) || 0;
          if (Array.isArray(r.ids) && r.ids.length) out.taskIds = r.ids.map((x) => String(x));
          if (Array.isArray(r.candidates) && r.candidates.length) out.candidates = r.candidates.map((x) => String(x));
          if (r.task) out.task = { id: r.task.id, title: r.task.title, priority: r.task.priority, status: r.task.status, dueDate: r.task.dueDate };
          return Promise.resolve(out);
        } catch (e) {
          return Promise.resolve({ text: '任务操作失败：' + String((e && e.message) || e), ok: false });
        }
      },
      presentCall: (a) => {
        const act = String((a && a.action) || 'create').toLowerCase();
        const label = act === 'delete' ? '删除任务：' : act === 'complete' ? '完成任务：'
          : act === 'update' ? '修改任务：' : act === 'list' ? '任务清单' : '新建任务：';
        return { card: 'generic', title: label + String((a && (a.title || a.newTitle)) || ''), kind: act === 'list' ? 'read' : 'edit' };
      },
    });
    toolsSvc.register({
      name: 'edu_exit_tickets',
      description: '教学工作台「离堂条」的对话入口：action=register 登记（班级、学生、今天我最明白的是、我还不懂的是、理解程度 懂了/有一点模糊/需要帮助、日期，同班同学生同日已有则更新；用 items 可一次登记整班）；action=list 查询（可按班级/日期/理解程度）；action=delete 删除（不可逆，仅在用户明确要求时）。自动匹配班级与学生。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', description: 'register=登记（默认）；list=查询；delete=删除' },
          className: { type: 'string', description: '班级名称，如 初中一年级(1)班（与 classId 二选一，优先 classId）' },
          classId: { type: 'string', description: '班级 id' },
          studentName: { type: 'string', description: '学生姓名，按该班名单匹配' },
          clearText: { type: 'string', description: '今天我最明白的是（登记必填）' },
          unclearText: { type: 'string', description: '我还不懂的是（可空）' },
          level: { type: 'string', description: '理解程度：懂了 / 有一点模糊 / 需要帮助（缺省懂了）' },
          ticketDate: { type: 'string', description: '反馈日期 YYYY-MM-DD，缺省今天；也接受「12月3日」' },
          remark: { type: 'string', description: '备注（可空）' },
          date: { type: 'string', description: 'list/delete 时只看这一天' },
          from: { type: 'string', description: 'list 起始日期' },
          to: { type: 'string', description: 'list 结束日期' },
          id: { type: 'string', description: '离堂条 id（delete 时精确指定）' },
          items: {
            type: 'array',
            description: '批量登记：每项 { studentName, clearText, unclearText, level, remark, ticketDate }',
            items: { type: 'object' },
          },
        },
      },
      output: { schema: { type: 'object' }, render: (_a, v) => text(v.text) },
      execute(rawArgs) {
        try {
          const { root } = workspaceRoot(ctx);
          const db = openDb(root);
          const r = exitFromChat(db, rawArgs || {});
          const out = { text: String(r.text || ''), ok: !!r.ok };
          if (r.id) out.ticketId = String(r.id);
          if (r.count != null) out.count = Number(r.count) || 0;
          if (r.class) out.className = String(r.class.name || '');
          if (r.student) out.studentName = String(r.student.name || '');
          if (Array.isArray(r.candidates) && r.candidates.length) out.candidates = r.candidates.map((x) => String(x));
          return Promise.resolve(out);
        } catch (e) {
          return Promise.resolve({ text: '离堂条操作失败：' + String((e && e.message) || e), ok: false });
        }
      },
      presentCall: (a) => {
        const act = String((a && a.action) || 'register').toLowerCase();
        const label = act === 'delete' ? '删除离堂条：' : act === 'list' ? '离堂条清单' : '登记离堂条：';
        return { card: 'generic', title: label + String((a && a.studentName) || ''), kind: act === 'list' ? 'read' : 'edit' };
      },
    });
    log('工具已注册：edu_workbench_status / edu_classes / edu_seats / edu_schedule / edu_leaves / edu_leave_register / edu_tasks / edu_exit_tickets');
  };

  /* ---------------- 系统提示词 ---------------- */
  const registerPrompt = () => {
    const sp = svcOfImpl(ctx, 'systemPrompt');
    if (!sp || typeof sp.section !== 'function') { log('systemPrompt 不可用'); return; }
    sp.section({
      name: 'tool:edu-workbench',
      order: 2960,
      /* 动态 provider：每次装配提示词时读取设置，改完即时生效 */
      text: () => {
        const lines = [
          '教学工作台能力已装配。',
          '- 用户在侧栏「教学工作台」面板发起的备课 / 命题 / 学情任务，会以结构化文本进入会话；按其中列出的技能与工具执行即可。',
          '- 教学产物写入任务文本里【本次产物目录】指定的目录（缺省时写入工作区 teaching/）；完成后回报完整文件路径与要点摘要，等待教师验收。',
          '- 面板每次发起都会生成一条记录，教师可在对应页签里回到会话或打开产物目录。',
          '- 班级与学生名单在工作区 SQLite 库（teaching/.workbench/edu-workbench.db）；用 edu_classes 查询名单或建班导入，不要手改数据库文件。',
          '- 课程表用 edu_schedule 读取，座位用 edu_seats 读取，请假记录用 edu_leaves 读取；不要手改数据库文件。',
          '- 用户以对话形式发来请假条 / 请假消息（例如「请假条：初中一年级(1)班 / 姓名：郑一鸣 / 电话：134… / 原因：复查脚伤 / 体温：正常 / 日期：2026年12月3日」）时：直接调用 edu_leave_register 登记，className 填班级、studentName 填姓名、startDate 填日期（转 YYYY-MM-DD，单日不用填 endDate）、reason 填事由，电话与体温分别填 phone / temperature；登记成功后只回报一行「已登记：班级 姓名 日期 事由」，不要重复确认已经给全的字段。',
          '- 只有当班级或姓名匹配失败、或出现多个候选时才向用户反问并列出候选；不要臆造学生或班级。',
          '- 用户说某个学生「回来了 / 返校了 / 复课了 / 销假」时：调用 edu_leave_register 并传 action=return（className、studentName 必填；知道是哪天就带 startDate，不知道可省略——该生只有一条待销假记录时会自动命中）。销假成功后回报一行「已销假：班级 姓名 日期」；若该生有多条待销假记录，按工具返回的候选日期反问一次。',
          '- 用户明确说「取消请假 / 撤销请假 / 这条不请了 / 删掉这条请假」时：调用 edu_leave_register 并传 action=cancel（删除记录，与销假不同）；日期不确定而该生只有一条记录可省略，多条时按返回的候选反问一次。删除是不可逆操作，只在用户表达明确取消意图时使用。',
          '- 请假页的对话模板（面板右上「对话模板」可复制）标题分别是：【请假登记】→ register、【销假】→ return、【取消请假】→ cancel；格式是「标题独占第一行，之后每行一个『字段：值』」（班级 / 姓名 / 日期 / 事由 / 电话 / 体温），按字段填工具参数即可，模板发来就直接执行，不要反问模板里已经给全的信息。',
          '- 任务模块（个人待办）的对话模板：用户发来下列模板时，直接调用 edu_tasks 执行，不要去改写成别的说法、也不要重复确认模板里已经给全的字段。',
          '  「【新建任务】」标题独占一行，之后每行一个字段：标题 / 优先级 / 截止 / 描述 → action=create（title、priority、dueDate、description）；一次列了多条标题时逐条调用或使用 items 批量。',
          '  「【修改任务】」标题独占一行，之后每行一个可用字段：标题（原任务）/ 新标题 / 优先级 / 状态 / 截止 / 描述 → action=update（title 定位原任务、newTitle 改标题，只传出现的字段；要把截止日期清空就传 dueDate=「无」）。',
          '  「【完成任务】」标题独占一行，下一行「标题：…」→ action=complete。',
          '  「【删除任务】」标题独占一行，下一行「标题：…」→ action=delete（不可逆，仅在用户明确要求删除时执行）。',
          '- 任务标题按「精确 → 包含」匹配；匹配到多条时把候选原样列给用户选，不要自己猜一条就改。任务没有班级概念，不要问是哪个班。',
          '- 用户问「今天/本周还有什么任务」「还有哪些没做完」时：调用 edu_tasks 并传 action=list，需要就带 onlyOpen=true 或 status 过滤，然后按优先级与截止日期给出简短清单。',
          '- 执行完任务操作后只回报一行结果（如「已完成：整理下周集体备课资料｜高｜已完成｜2026-12-05」），不要重复整张表。',
          '- 离堂条（课堂出门条）的对话模板：用户发【离堂条】模板时调用 edu_exit_tickets（action=register），字段：班级、学生、今天我最明白的是（clearText，必填）、我还不懂的是（unclearText）、理解程度（level：懂了/有一点模糊/需要帮助）、日期（ticketDate）。一次贴了多个学生的离堂条时用 items 批量登记，逐条报告成败。',
          '  模板格式：第一行只写标题「【离堂条】」，之后每行一个「字段：值」——班级：…／学生：…／最明白：…／还不懂：…／理解程度：…／日期：…。',
          '  「【离堂条批量】」同样标题独占一行，第二行班级，之后每行一个学生：「1. 学生：…；最明白：…；还不懂：…；程度：懂了」——按 items 传，每个学生一项。',
          '  「【离堂条查询】」标题独占一行，之后 班级 / 日期 / 理解程度 按需一行一个 → action=list。',
          '  「【离堂条删除】」标题独占一行，之后 班级 / 学生 / 日期 → action=delete（不可逆，仅在明确要求时）。',
          '- 同班同学生同一天已有离堂条时工具会自动改为更新，不需要先问「是否覆盖」。用户问「今天谁的离堂条最需要补救」「谁还不懂」时：调用 edu_exit_tickets 并传 action=list（可带 date 或 level=需要帮助），按理解程度归类回答。',
          '- 请假与离堂条的对话模板都可从面板对应页签右上「对话模板」复制；用户发来模板时直接执行工具，不要把它们当闲聊，也不要编造学生姓名。',
          '- 可用 edu_workbench_status 查看教学目录现状。',
        ];
        try {
          const { root } = workspaceRoot(ctx);
          const st = getWorkbenchSettings(openDb(root));
          const tl = teacherBriefLine(st.teacher);
          if (tl) lines.push('', '【使用者信息】' + tl);
          const ins = st.instructions;
          if (ins.common) lines.push('【通用教学要求】' + ins.common);
          if (ins.lesson) lines.push('【备课要求】' + ins.lesson);
          if (ins.exam) lines.push('【命题要求】' + ins.exam);
          if (ins.analysis) lines.push('【学情分析要求】' + ins.analysis);
          if (tl || ins.common || ins.lesson || ins.exam || ins.analysis) {
            lines.push('（以上信息来自「教学工作台 → 设置」，生成教学产物时应遵循。）');
          }
        } catch { /* 设置不可读时仅输出基础说明 */ }
        return lines.join('\n');
      },
    });
    log('系统提示词已注入');
  };

  /* ---------------- 挂载（服务缺失时等待就绪） ---------------- */
  const results = { routes: null, tools: null, prompt: null, skills: null };
  try {
    if (svcOfImpl(ctx, 'webServer')) registerRoutes();
    else if (typeof ctx.inject === 'function') { results.routes = 'waiting:webServer'; ctx.inject(['webServer'], () => { try { registerRoutes(); } catch { /* 降级 */ } }); }
    else results.routes = 'skipped:no-webServer';
  } catch (e) { results.routes = 'error:' + String(e?.message || e); }
  try { registerTools(); results.tools = 'ok'; } catch (e) { results.tools = 'error:' + String(e?.message || e); }
  try { registerPrompt(); results.prompt = 'ok'; } catch (e) { results.prompt = 'error:' + String(e?.message || e); }
  /* 教学技能随包注册：skills 服务不可用时静默降级，不影响面板与工具。 */
  try {
    results.skills = registerEduSkills(ctx);
  } catch (e) { results.skills = 'error:' + String(e?.message || e); }
  try { ctx.effect?.(() => () => closeDbs(), 'edu-workbench: sqlite'); } catch { /* 忽略 */ }
  log('apply 完成 ' + JSON.stringify(results));
}

export { inject, name };
export default { apply, inject, name };
