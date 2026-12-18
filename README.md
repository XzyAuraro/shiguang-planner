<div align="center">

<img src="public/mascot.png" alt="拾光小精灵" width="116" />

# 拾光计划 · Shiguang Planner

**专为大学生打造的、会自己动态重排的智能期末复习计划网站**

一张教务截图 3 秒建表 · 超时打勾自动实时重排 · DeepSeek 悬浮小精灵对话改计划 · 电脑手机实时云同步

<p>
  <a href="https://shiguang-study.onrender.com">
    <img src="https://img.shields.io/badge/在线体验-shiguang--study.onrender.com-1A7254?style=for-the-badge" alt="在线体验" />
  </a>
  <img src="https://img.shields.io/badge/Node.js-24-339933?style=for-the-badge&logo=node.js&logoColor=white" alt="Node.js 24" />
  <img src="https://img.shields.io/badge/PostgreSQL-Neon-336791?style=for-the-badge&logo=postgresql&logoColor=white" alt="Neon PostgreSQL" />
  <img src="https://img.shields.io/badge/OCR-PP--OCRv4_Local-2563EB?style=for-the-badge" alt="PP-OCRv4" />
  <img src="https://img.shields.io/badge/AI-DeepSeek_API-0F766E?style=for-the-badge" alt="DeepSeek AI" />
</p>

<p>
  <a href="https://shiguang-study.onrender.com">立即使用网站</a> ·
  <a href="#宣传视频">观看宣传片</a> ·
  <a href="#界面预览">界面截图</a> ·
  <a href="#核心功能">核心功能</a> ·
  <a href="#在-render-上一键部署">一键部署</a>
</p>

</div>

---

## 宣传视频

<div align="center">

<a href="https://github.com/XzyAuraro/shiguang-planner/releases/download/v2.0.0/shiguang-planner-promo-16x9-1080p.mp4" title="点击获取 1080p 完整有声宣传片">
  <img src="docs/media/promo-showcase.webp" alt="拾光计划 44 秒宣传片动图预览" width="880" />
</a>

<p>
  <sub>上方为自动播放的高清动图预览（点击图片可获取完整 1080p 30fps 有声版）</sub>
</p>

<p>
  <a href="https://github.com/XzyAuraro/shiguang-planner/releases/download/v2.0.0/shiguang-planner-promo-16x9-1080p.mp4">
    <img src="https://img.shields.io/badge/%E2%96%B6_%E8%A7%82%E7%9C%8B%E5%AE%8C%E6%95%B4%E6%9C%89%E5%A3%B0%E7%89%88-16%3A9_%E6%A8%AA%E5%B1%8F_1080p-1A7254?style=for-the-badge" alt="观看横屏完整版" />
  </a>
  &nbsp;
  <a href="https://github.com/XzyAuraro/shiguang-planner/releases/download/v2.0.0/shiguang-planner-promo-9x16-1080p.mp4">
    <img src="https://img.shields.io/badge/%E2%96%B6_%E6%89%8B%E6%9C%BA%E7%AB%96%E5%B1%8F%E7%89%88-9%3A16_%E6%8A%96%E9%9F%B3%2F%E5%B0%8F%E7%BA%A2%E4%B9%A6_1080p-2B6CB0?style=for-the-badge" alt="观看竖屏完整版" />
  </a>
</p>

</div>

---

## 为什么做拾光计划？

每到期末周，大家几乎都会踩进同样的循环：

- **科目太多不知道怎么列计划**：6、7 门考试挤在两周，复习先后和时长分配毫无头绪；
- **手动录入考试安排太繁琐**：挨个抄写科目、日期、时间段、考场和座位号，还没开始复习就先累了；
- **计划赶不上变化**：起晚两小时，或者原定 10:00 完成的任务拖到 12:00 才打勾，后面一整周的计划全乱套。

**拾光计划**的目标很简单——让你把精力留在复习本身，不再消耗在“列计划”和“反复改计划”上。

---

## 核心功能

| 模块 | 解决什么问题 | 实现亮点 |
| :--- | :--- | :--- |
| **教务截图智能建表** | 告别手动抄写考试日程 | 浏览器本地按需加载 **PP-OCRv4**（原始图片不上传服务器、保护学号隐私）+ **DeepSeek 语义整理**；兼容表格、手机时间轴、跨年日期、多图连传与自动去重 |
| **清爽科目卡片 + 抽屉编辑** | 手机端告别冗长表单 | 导入后一屏清晰列出全部科目，点击卡片弹出底部抽屉，步进器填章节数 + 薄弱/一般/熟练三段胶囊，顺滑支持「保存并下一门」 |
| **超时打勾 · 瞬间自动重排** | 拖延/起晚不再全盘崩掉 | 原定 10:00 的任务如果 12:00 才打勾，系统立即按当前时刻重排当天剩余任务；自动避开午晚休与固定考试，排不下平滑顺延次日，**绝不排过考试截止日**，支持一键撤销 |
| **DeepSeek 悬浮 AI 小精灵** | 不同人的复习节奏各不相同 | 可自由拖拽悬浮在屏幕边缘，点击即可自然语言对话：按科目集中突破 / 不同科目交叉、先统一复习再刷题 / 边复习边刷题、修改每日学时与薄弱科，直接改好整份计划并保留已完成记录 |
| **多端实时云同步** | 电脑规划、手机随时打卡 | 独立账号数据隔离（Neon PostgreSQL），基于 **SSE** 的多设备实时同步，支持断网本地暂存、并发冲突处理与 JSON 备份导出 |

---

## 界面预览

### 桌面端（1440 × 900）

<div align="center">
  <img src="docs/screenshots/desktop-daily-plan.png" alt="桌面端每日计划时间轴" width="100%" />
  <p><sub><b>每日计划</b> · 清晰时间轴、今日完成率进度环、近期考试倒计时与山野森林主题</sub></p>
</div>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/desktop-overview.png" alt="复习总览与各科进度" width="100%" />
      <br />
      <sub><b>复习总览</b> · 复习日历、每日剩余时长、各科章节进度与考前检查点</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/desktop-ai-sprite.png" alt="DeepSeek AI 悬浮小精灵" width="100%" />
      <br />
      <sub><b>DeepSeek AI 小精灵</b> · 聊一句直接切换集中/交叉/刷题风格并重排计划</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/desktop-course-wizard.png" alt="清爽科目卡片创建向导" width="100%" />
      <br />
      <sub><b>创建个人计划</b> · 截图导入 / Excel 粘贴 / CSV 导入，清爽双列科目卡片</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/desktop-exam-calendar.png" alt="考试日历与倒计时" width="100%" />
      <br />
      <sub><b>考试日历</b> · 全部考试倒计时、考场座位与时间修改，排程自动避开考试</sub>
    </td>
  </tr>
</table>

### 手机端（390 × 844 自适应）

<table>
  <tr>
    <td width="25%" align="center">
      <img src="docs/screenshots/mobile-ocr-review.png" alt="手机端截图识别核对" width="100%" />
      <br />
      <sub><b>截图极简核对</b><br />多图连传与自动去重</sub>
    </td>
    <td width="25%" align="center">
      <img src="docs/screenshots/mobile-course-sheet.png" alt="手机端科目编辑抽屉" width="100%" />
      <br />
      <sub><b>抽屉补章节</b><br />步进器 + 掌握程度</sub>
    </td>
    <td width="25%" align="center">
      <img src="docs/screenshots/mobile-auto-reschedule.png" alt="手机端超时打勾自动重排" width="100%" />
      <br />
      <sub><b>打勾瞬间重排</b><br />12:00 自动顺延 + 撤销</sub>
    </td>
    <td width="25%" align="center">
      <img src="docs/screenshots/mobile-ai-sprite.png" alt="手机端 AI 小精灵对话" width="100%" />
      <br />
      <sub><b>AI 小精灵对话</b><br />手机端丝滑改偏好</sub>
    </td>
  </tr>
</table>

---

## 技术架构

- **前端**：原生 HTML + CSS + JavaScript（轻量无冗余框架依赖、首屏快、全端自适应）
- **本地 OCR**：浏览器按需加载 `onnxruntime-web`（WASM）+ `PP-OCRv4` 轻量化中英文识别模型，用户原始教务截图在本地完成识别，不上传、不留存服务器
- **AI 能力**：后端代理调用 **DeepSeek API**，提供 OCR 文本语义结构化整理（`/api/ai/parse-ocr`）与小精灵多轮对话重排（`/api/ai/chat`）；未配置 Key 时自动平滑降级为本地规则解析
- **后端 & 实时同步**：Node.js 24 + Express + Server-Sent Events（SSE）
- **数据存储**：Neon PostgreSQL（本地开发免配置自动回退 PGlite）

---

## 在 Render 上一键部署

1. 在 [Neon 控制台](https://console.neon.tech/) 创建 Free 项目（区域建议选 Singapore），从项目的 Connect 窗口复制 PostgreSQL 连接串（保留 TLS 参数），或使用已有 PostgreSQL。
2. 打开 [部署到 Render](https://render.com/deploy?repo=https://github.com/XzyAuraro/shiguang-planner)。如果看不到仓库，请在 [Render 的 GitHub 授权](https://github.com/apps/render) 中允许访问 `shiguang-planner`。
3. 确认新建的是 **Free Web Service**，在环境变量中填写：
   - `DATABASE_URL`（必填）：PostgreSQL 连接串
   - `DEEPSEEK_API_KEY`（可选，推荐）：启用 AI 悬浮小精灵自然语言改计划与教务截图 DeepSeek 语义增强；不填时所有核心排程与本地 OCR 依然完全可用
   > 请勿将数据库连接串、API Key 或敏感凭据写入代码或提交到 GitHub。
4. 部署成功后打开 Render 分配的 HTTPS 地址，注册账号即可创建个人复习计划；在右上角「设置」中可查看网站二维码并导出/导入个人 JSON 备份。

> [Render 免费 Web 服务](https://render.com/docs/free) 闲置一段时间后会休眠，冷启动首次打开可能需等待十几秒；线上数据持久化在独立的 PostgreSQL 中。`render.yaml` 默认关闭自动部署，推送代码后请在 Render 控制台手动触发部署。

---

## 使用细节与隐私说明

- **实时同步与断网容错**：同步面向单个 Web 实例，服务端通过 SSE 推送变更给同账号的在线设备；手机切回前台会自动校准最新状态。断网时已打开的页面可继续编辑，草稿暂存在当前标签页并在联网后自动同步；并发修改冲突时可选择保留版本。
- **隐私与账号隔离**：注册即用，各账号数据独立隔离；原始教务截图默认仅在浏览器本地识别，不长期保存图片。当前未接邮件找回密码，请妥善保存登录密码，勿在备注中存放高度敏感信息。
- **多种导入方式**：除截图智能识别外，同样支持手填、粘贴 Excel 表格或导入 UTF-8 CSV（列顺序：`科目`、`考试日期 YYYY-MM-DD`、`考试时间 HH:MM`、`总章节数`、`已学章节数`、`掌握程度[薄弱/一般/熟练]`）。

---

## 本机开发与验证

环境要求：**Node.js 24+**

```bash
npm ci
npm test
npm start
```

- 默认本地访问地址：`http://127.0.0.1:3318`
- 未配置 `DATABASE_URL` 时自动使用 `.local-db` 目录下的嵌入式 PGlite，零配置即可本地开发
- 生产环境必须配置 `DATABASE_URL`，服务启动时自动完成幂等建表
- 服务提供 `/healthz` 健康检查与 `/api/ai/status` 状态接口；账号密码采用 `scrypt` 加盐哈希，登录会话有效期 30 天，退出后立即失效
