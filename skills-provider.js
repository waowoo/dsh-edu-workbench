/**
 * dsh-edu-workbench · 教学技能注册（宿主半）
 *
 * 契约依据 DSH 的 SkillProvider { name, list, get }：
 *  - list() 返回轻量候选（name + description），常驻供模型判断触发时机；
 *  - get(candidate) 才加载完整正文（重），触发时进入上下文；
 *  - 正文从包内 skills/<locator>/SKILL.md 读取，去掉 YAML frontmatter。
 *
 * 零运行时依赖：不 import 任何 @deepseek-ai/*；BUNDLED_SKILL_RANK 直接内联为 600。
 * skills / systemPrompt 服务不存在时静默降级，不阻断主插件加载。
 */
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const PROVIDER_NAME = 'dsh-edu-workbench-skills'
const BUNDLED_SKILL_RANK = 600
const INVOCATION = { modelInvocable: true, userInvocable: true }
const SKILLS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'skills')

/** description 决定模型何时触发，必须写清场景。 */
const CANDIDATES = [
  {
    name: 'lesson-design',
    description: '备课/写教案/做教学设计时使用：按「教学目标→重难点→教学过程→作业设计」四步规范产出结构化教学设计。',
    invocation: INVOCATION, provider: PROVIDER_NAME, source: 'bundled',
    rank: BUNDLED_SKILL_RANK, locator: 'lesson-design',
  },
  {
    name: 'exam-questions',
    description: '出题/命题/出练习题/出试卷时使用：按题型分层、难度梯度与双向细目表规范命题，并附答案与解析。',
    invocation: INVOCATION, provider: PROVIDER_NAME, source: 'bundled',
    rank: BUNDLED_SKILL_RANK, locator: 'exam-questions',
  },
  {
    name: 'learning-analysis',
    description: '分析学生成绩/学情/错题时使用：按「数据概览→问题定位→归因→改进建议」规范输出学情报告。',
    invocation: INVOCATION, provider: PROVIDER_NAME, source: 'bundled',
    rank: BUNDLED_SKILL_RANK, locator: 'learning-analysis',
  },
  {
    name: 'task-templates',
    description: '教师发来「新建任务 / 修改任务 / 完成任务 / 删除任务 / 查询任务」规范模板，或要求按模板管理个人待办时使用：解析模板字段并调用 edu_tasks 自动创建、修改、完成、删除任务。',
    invocation: INVOCATION, provider: PROVIDER_NAME, source: 'bundled',
    rank: BUNDLED_SKILL_RANK, locator: 'task-templates',
  },
  {
    name: 'leave-templates',
    description: '教师发来「【请假登记】/【销假】/【取消请假】」模板，或要求用对话方式登记请假、销假、撤销请假时使用：解析模板字段并调用 edu_leave_register 自动落库。',
    invocation: INVOCATION, provider: PROVIDER_NAME, source: 'bundled',
    rank: BUNDLED_SKILL_RANK, locator: 'leave-templates',
  },
  {
    name: 'exit-ticket-templates',
    description: '教师发来「【离堂条】/【离堂条批量】/【离堂条查询】/【离堂条删除】」模板，或要求登记、查看、删除课堂出门条（今天最明白 / 还不懂 / 理解程度）时使用：解析模板字段并调用 edu_exit_tickets 自动落库。',
    invocation: INVOCATION, provider: PROVIDER_NAME, source: 'bundled',
    rank: BUNDLED_SKILL_RANK, locator: 'exit-ticket-templates',
  },
  {
    name: 'edu-solid-geometry',
    description: '备课要出「立体几何 3D 交互演示页」时使用：把一道立体几何题（正方体/长方体/棱锥/棱柱/圆柱/圆锥上的线面角、二面角、异面直线夹角、点到平面距离、体积）解成自包含 HTML——左 MathJax 分步解析 + 右 Three.js 可旋转 3D 模型，答案由 sympy 精确计算。',
    invocation: INVOCATION, provider: PROVIDER_NAME, source: 'bundled',
    rank: BUNDLED_SKILL_RANK, locator: 'edu-solid-geometry',
  },
  {
    name: 'edu-analytic-geometry',
    description: '备课要出「圆锥曲线交互演示页」时使用：把一道解析几何题（椭圆/双曲线/抛物线：标准方程、弦长、向量数量积范围或定值、面积最值、定点、轨迹、离心率）解成自包含 HTML——参数滑块驱动实时重算 + Canvas 2D 动态画板 + KaTeX 分步解析，由 sympy 精确驱动。',
    invocation: INVOCATION, provider: PROVIDER_NAME, source: 'bundled',
    rank: BUNDLED_SKILL_RANK, locator: 'edu-analytic-geometry',
  },
  {
    name: 'edu-chem-reaction',
    description: '备课要出「化学反应微观动画页」时使用：把一个化学反应（燃烧、化合/分解/置换、氧化还原、酯化等机理）做成自包含 HTML——Three.js 分子动画看断键成键与原子重组 + KaTeX 方程与守恒计数，自动配平由 sympy 驱动。',
    invocation: INVOCATION, provider: PROVIDER_NAME, source: 'bundled',
    rank: BUNDLED_SKILL_RANK, locator: 'edu-chem-reaction',
  },
  {
    name: 'edu-math-book',
    description: '备课要出「互动习题册页面」时使用：把一道数学题做成书桌翻书样式的自包含 HTML——左页题面与先猜纸片、右页图形，点演示后图形立起、钢笔逐步写推理链；三种渲染器覆盖立体几何/函数与解析几何/代数与概率，答案由 sympy 核对。',
    invocation: INVOCATION, provider: PROVIDER_NAME, source: 'bundled',
    rank: BUNDLED_SKILL_RANK, locator: 'edu-math-book',
  },
]

const bodyCache = new Map()

async function loadBody(locator) {
  const cached = bodyCache.get(locator)
  if (cached !== undefined) return cached
  const raw = await readFile(join(SKILLS_DIR, locator, 'SKILL.md'), 'utf8')
  const body = raw.replace(/^---\n[\s\S]*?\n---\n/, '')
  bodyCache.set(locator, body)
  return body
}

const provider = {
  name: PROVIDER_NAME,
  list: () => Promise.resolve(CANDIDATES),
  async get(candidate) {
    return {
      name: candidate.name,
      description: candidate.description,
      invocation: candidate.invocation,
      provider: PROVIDER_NAME,
      source: 'bundled',
      rank: candidate.rank,
      content: await loadBody(candidate.locator),
    }
  },
}

const PROMPT_SECTION = {
  name: 'dsh-edu-workbench',
  order: 117,
  text: `## 教学助手约定（dsh-edu-workbench）
你是面向教师的教学助手。涉及备课、命题、学情分析时：
- 产出教学设计前先加载并遵循 lesson-design 技能规范；可配合 generate_lesson_plan 工具落盘 Markdown。
- 命题遵循 exam-questions 技能规范；学情分析遵循 learning-analysis 技能规范。
- 教师发来「【新建任务】/【修改任务】/【完成任务】/【删除任务】/【查询任务】」模板时，按 task-templates 技能规范解析字段并调用 edu_tasks 执行，不要把模板当成闲聊。
- 教师发来「【请假登记】/【销假】/【取消请假】」或「【离堂条】/【离堂条批量】/【离堂条查询】/【离堂条删除】」模板时，分别按 leave-templates / exit-ticket-templates 技能规范解析，并调用 edu_leave_register / edu_exit_tickets（可先加载对应技能取详细字段说明）。
- 与教学无关的请求按普通助手处理，不套用教学模板。`,
}

/**
 * 注册技能 provider 与教学系统提示段。
 *
 * 不把 `skills` 放进顶层 inject（保持主插件零硬依赖）：服务已就绪时直接注册；
 * 未就绪时用 ctx.inject 等它就绪再注册，这是 Cordis 的可逆副作用，卸载自动撤销。
 *
 * @param {object} ctx - Cordis 上下文
 * @returns {string} 'ok' | 'deferred' | 'skipped:no-skills-service'
 */
export function registerEduSkills(ctx) {
  const effect = (c, fn, label) => {
    if (typeof c.effect === 'function') c.effect(fn, label)
    else fn()
  }
  const registerOn = (c) => {
    if (!c?.skills || typeof c.skills.registerProvider !== 'function') return false
    effect(c, () => c.skills.registerProvider(() => provider), 'dsh-edu-workbench.skills.provider')
    return true
  }
  /* 系统提示段：主插件已声明 inject systemPrompt，直接注册。 */
  if (ctx?.systemPrompt && typeof ctx.systemPrompt.section === 'function') {
    effect(ctx, () => ctx.systemPrompt.section(PROMPT_SECTION), 'dsh-edu-workbench.skills.prompt')
  }
  if (registerOn(ctx)) return 'ok'
  if (typeof ctx?.inject === 'function') {
    ctx.inject(['skills'], (scoped) => { registerOn(scoped || ctx) })
    return 'deferred'
  }
  return 'skipped:no-skills-service'
}

export { CANDIDATES, PROVIDER_NAME }
