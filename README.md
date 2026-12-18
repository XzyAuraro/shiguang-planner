# 拾光计划

个人期末复习日程。新账号从空白表单创建个人计划，每次修改保存在账号自己的 PostgreSQL 记录里。手机和电脑登录同一账号即可同步，给同学分享网址即可。

## 在 Render 上运行

1. 在 [Neon 控制台](https://console.neon.tech/) 创建 Free 项目，区域尽量靠近新加坡。从项目的 Connect 窗口复制 PostgreSQL 连接串，保留 TLS 参数。已有可用的 PostgreSQL 也可以。
2. 打开 [部署到 Render](https://render.com/deploy?repo=https://github.com/XzyAuraro/shiguang-planner)。如果看不到私有仓库，在 [Render 的 GitHub 授权](https://github.com/apps/render) 中允许访问 shiguang-planner。
3. 确认新建的是一个 Free Web Service。在 DATABASE_URL 输入框填入数据库连接串，应用蓝图。请勿将连接串写入代码、提交到 GitHub 或发给其他人。
4. 部署成功后打开 Render 分配的 HTTPS 地址，先注册自己的账号。在设置中可查看打开网站的二维码。支持导入本站导出的个人 JSON 备份。

[Render 免费 Web 服务](https://render.com/docs/free) 闲置会休眠，首次打开可能较慢。服务的文件系统是临时的，线上数据存入独立的 PostgreSQL。[Neon Free](https://neon.com/pricing) 有用量上限。蓝图关闭了自动部署，更新代码后从 Render 手动部署新版本。

## 使用细节

- 同步面向单个 Web 实例。服务器通过 SSE 通知同账号的在线设备。手机回到前台会主动检查。编辑窗口打开时，等窗口关闭后再应用其他设备的改动。
- 断网时已打开的页面可以继续编辑，未同步草稿按账号暂存在当前标签页，请保持标签页打开直到显示已同步。并发冲突时选择要保留的版本。撤销历史仅保留在本机当前页面。
- 注册开放，适合小规模同学使用。当前没有邮件找回密码，请保存好密码。部署者可以管理数据库，请勿存放敏感资料。学习数据按账号隔离，未做端到端加密。
- 可手填、上传教务系统考试日程截图（浏览器本地 PP-OCRv4 按需识别，图片不上传服务器）、粘贴 Excel 或导入 UTF-8 CSV。表格列名依次为科目、考试日期、考试时间、总章节数、已学章节数、掌握程度。日期用 YYYY-MM-DD，时间用 HH:MM，可留空。掌握程度可填薄弱、一般、熟练。

## 本机开发和验证

使用 Node.js 24，运行 `npm ci`、`npm test` 和 `npm start`。默认地址为 http://127.0.0.1:3318 。开发时未配置 DATABASE_URL 会使用 .local-db 目录下的 PGlite。生产模式必须配置 DATABASE_URL，服务会自动建表。请为线上部署使用独立的数据库和有建表权限的账号。

服务提供 /healthz 健康检查。账号采用 scrypt 加盐哈希，登录会话有效期 30 天，退出后对应会话立即失效。请使用 HTTPS 访问线上服务。
