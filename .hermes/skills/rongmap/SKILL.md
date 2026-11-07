---
name: rongmap
description: 用于维护 RongMap 的共享地图、地点批量操作、行程编排、旅行路书与 AI 规划、只读分享或本地 Node API 时
version: 1.3.0
author: lrwei91
license: MIT
metadata:
  hermes:
    tags: [rongmap, vite, postgres, maps, trips, roadbook, node]
---

# RongMap

面向亲友共享的福州地点地图、行程与旅行路书工作台。

## 边界

- Web 前端使用 React + Vite，网页、iOS 和小程序共用 `https://map.lrwei91.cn/api/v2`。火山云 Nginx 将 API 请求交给 Node 服务，Node 通过本机 Unix socket 访问 PostgreSQL。
- 服务端只使用生产 PostgreSQL。禁止重新引入 Vercel KV / 本地 JSON 兜底、`RONGMAP_LEGACY_MODE` 免鉴权管理员身份或 `lib/locations-storage.js`；`npm run check` 会拦截这些关键词回流。
- 私有 API 必须校验 RongMap 会话、空间成员和角色。数据库未配置时返回 503，不提供模拟数据或管理员身份。
- 空间归属由服务端按登录用户的 `space_members` 关系解析，不接受客户端指定 `spaceId`。
- 网页和 iOS 保留用户名登录。小程序启动时调用 `wx.login`，由服务端验证后签发普通成员会话；首次进入无需绑定码。小程序不返回网页版登录用户名。
- 地点更新使用 `version` 乐观并发控制；`409` 必须展示最新记录，不静默覆盖他人修改。
- 更新地点时未传 `tagIds` 表示保留原有标签关联，只有显式传空数组才清空；不要用 `|| []` 把两者混同。
- 行程路线优化保留未定位地点的相对顺序，并把它们放在当天末尾；不要为了“优化”丢失地点。
- 回收站保留 30 天由 `shared-store` 的惰性清理实现，不要改成只显示倒计时而不删除。
- AI 规划返回草案，不直接写库；名称、地址、坐标以服务端真源为准，票价强制留空待核实。
- 小程序只支持文字点评和点赞，分别写入 `location_comments` 与 `comment_likes`。不要重新引入点评图片、WorkBuddy Cloud SDK、旧云库同步或导出脚本。
- 空间初始化、空间重置、生产部署和密钥写入都是高影响操作，先确认范围和备份状态。

## 核心结构

| 区域 | 用途 | 关键约束 |
|---|---|---|
| `/app/map`、`/app/locations` | 地图工作台、地点筛选和批量操作 | 地图固定尺寸，地点列表自然滚动 |
| `/app/trips`、`/app/trips/:id` | 共享行程、分天编排、路线优化 | 保留撤销/重做、只读分享和版本保存 |
| `/app/roadbook`、`/app/roadbook/:id` | 旅行路书列表与四步向导 | 步骤固定为规划草案 → 出行需求 → 预算与提醒 → 完整路书；路线核实、导出与分享只在最后一步 |
| `/app/trash` | 30 天回收站 | 软删除优先，管理员永久清理；`/app/activity` 无独立导航项，仅旧链接兼容 |
| `/app/share-links`、`/share/:token` | 管理只读链接和公开读取 | 支持空间/单行程范围，撤销后不可继续读取 |
| `api/` | 本地 Node 服务入口（`(req, res)` handler）：`locations.js`(已弃用)、`search.js`、`v2/[route].js` | 服务须把 `/api/v2/<route>` 映射成 `req.query.route` 并解析 `req.body`；没有 Serverless Function 数量限制 |
| `lib/api-v2/` | v2 各路由处理函数 | 新路由同步前端、权限、测试和旧兼容路径 |
| `lib/server-session.js`、`lib/db.js`、`lib/shared-store.js` | 会话、PostgreSQL 连接和共享数据读写 | 从会话解析空间和角色；缺数据库配置时返回 503 |
| `scripts/check-project.js`、`scripts/postgres-smoke.js` | 构建检查和真实接口验证 | 正式库只执行只读验证；读写测试使用隔离库 |
| `db/schema.sql` | PostgreSQL 空库结构 | 由数据库所有者初始化；服务账号只需读写表 |

## 使用

```bash
# 开始前保护已有改动
git status --short --branch

# 基础门禁
npm run check
npm test
npm run build

# 关键流程
npm run test:e2e

# 本地开发；完整 API 联调需另起本地 Node 服务（直接加载 api/ 下的 handler）
npm run dev
# 该服务监听 http://localhost:3000，vite.config.mjs 已把 /api 代理过去
```

数据库部署与备份恢复见 [火山云 PostgreSQL](../../../docs/postgres-migration.md)。执行生产数据操作前核对目标库、空间、备份和授权；不要输出密钥值。

## 当前 6 大坑

### 1. 数据库未配置时误授管理员权限

**触发**：本地没有 PostgreSQL 配置却测试共享工作台。**表现**：访客被错误识别成管理员或出现假数据。**修法**：保持 `lib/db.js` 的 503 和服务端会话校验；UI 测试用 Playwright 模拟接口。

### 2. 空间重置没有先备份和核对空间

**触发**：在生产库直接执行清空或恢复。**表现**：地点、成员或切换后的新写入丢失。**修法**：先核对数据库和空间，备份并在隔离库试恢复，再取得明确授权。

### 3. 绕过版本冲突

**触发**：收到 `409` 后继续覆盖提交。**表现**：成员更新丢失。**修法**：读取最新记录，合并用户意图，再按新 `version` 重试。

### 4. 破坏旧 API 兼容路径

**触发**：只改 `/api/v2` 或删除旧接口。**表现**：迁移窗口内旧客户端中断。**修法**：同步兼容路由、fixture、前端调用和测试，确认下线边界后再删。

### 5. 把本地构建当成线上验收

**触发**：`npm run build` 通过。**表现**：生产权限、微信登录或高德限制仍未验证。**修法**：分开报告本地 check/test/e2e 与预览环境真实验证，网络或风控失败不能伪装成通过。

### 6. 把 30 天回收站写成只有倒计时

**触发**：只改 UI 文案或只展示剩余天数。**表现**：承诺「0 天后清理」但记录永远留在库里。**修法**：保留 `shared-store` 的惰性清理，过期条目在 `bootstrap` 读取时真正删除。

## 验证清单

- [ ] 日志和报告不含环境文件内容、数据库凭据、微信密钥、会话令牌或共享令牌。
- [ ] API/权限改动覆盖鉴权、角色、空间边界、失败路径和旧兼容路由。
- [ ] `npm run check`、`npm test`、相关 `test:e2e` 实际通过或明确记录阻塞。
- [ ] 生产写入、空间初始化/重置、密钥写入等高影响操作未在本轮无授权执行；写入前有备份和目标确认。
- [ ] UI 改动检查 320、390、768、1024、1440 CSS px、移动横屏和 reduced-motion。
- [ ] 文档中的路径、变量名、接口清单与实际代码一致；新增能力同步 README 与本 skill。

## references/

本 skill 无 `references/` 目录。项目真源是 `README.md`；`docs/archive/` 存放历史设计档案，不作为当前规范。表结构以 `db/schema.sql` 和当前 PostgreSQL 为准；改动前核对生产结构，先在隔离库验证。
