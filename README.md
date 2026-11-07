# RongMap

亲友共享的地点地图与旅行攻略工作台。成员一起收藏、整理地点，填好目的地和旅行需求，从候选地点生成逐日攻略；出发前核对路线与天气，最后保存、导出或分享给亲友。

前端用 React 19 + Vite 7，火山云上的 Node 服务负责认证和 API，PostgreSQL 持久化数据。Nginx 对外提供 `https://map.lrwei91.cn`，Node 服务直接复用仓库 `api/` 下的 handler（`(req, res)` 契约）。地图与路线来自高德，AI 旅行规划由 DeepSeek 完成。

## 界面

桌面端的旅行攻略预览，在本地浏览器运行，使用示例测试数据：

![旅行攻略桌面端](artifacts/travel-guide-desktop.png)

移动端打开同一份攻略：

![旅行攻略移动端](artifacts/travel-guide-mobile.png)

## 功能

**地点**　三栏地图工作台（`/app/map`）与全量管理页（`/app/locations`）支持组合筛选、排序、批量打标签、软删除与恢复、CSV/JSON 导入导出和批量导入向导。地点可以从高德搜索结果里添加，坐标会一并回填。

**行程**　在 `/app/trips` 从已选地点生成逐日行程，`/app/trips/:id` 里可以分天编排、跨天移动、优化路线，以及撤销重做。路线优化按直线距离做全起点近邻搜索，再用 2-opt 局部优化；没有坐标的地点保持原来的相对顺序，排在当天末尾。

**旅行攻略**　`/app/travel` 取代原来的路书 tab。填写目的地城市、日期、天数、预算、同行人、已订住宿与硬约束，然后搜集并核对景点和餐饮候选，生成攻略预览，保存到共享行程。阅读页包含总览、逐日时间轴、美食候选、住宿逻辑、雨天备选、避坑与预约清单，以及来源状态。旧路径 `/app/roadbook/:id` 会转到 `/app/travel/:id`。

**来源与核验**　高德提供地址、坐标和平台返回的商户信息；保存行程后，还会提供驾车、步行、公交路线，以及预报窗口内的天气。可选的小红书／点评 MCP 以只读工具采集：小红书搜索与最多两篇详情串行执行，每次详情单独请求，点评同样最多两家商户详情。界面会分别标注未配置、失败、仅搜索和已读详情这几种范围。手动补充来源时需要粘贴摘录，链接不会自动抓取全文。不同来源的同名商户不自动视为同一家分店，也不视为已完成交叉验证。

**AI 规划**　服务端调用 DeepSeek 官方接口（默认 `deepseek-flash`），每次最多选择 24 个已查询候选、规划 1–14 天。候选凭证 30 分钟内有效，并绑定用户和空间；服务端会校验模型返回的地点 ID，坐标与名称从查询快照回填。AI 生成的票价强制留空，用户填写的人数、交通和预算不会被模型改写。需求、所选地点及补充来源摘录会发送给 AI，成员身份和凭据不会发送。鉴权失败时返回可读的配置错误；生成失败会保留需求，可以重试。保存由服务端在 PostgreSQL 事务内完成；导出的是自包含 HTML 快照，包含当页已查询的路线与天气；分享页展示已保存的攻略。

**协作**　用用户名登录，没有邮箱验证也没有密码。管理员在 `/app/settings` 注册成员后，对方立刻可以用该用户名登录。回收站保留 30 天，`bootstrap` 读取时惰性清理到期条目。共享链接支持整个空间或单个行程两种范围，随时可以撤销。

## 快速开始

```bash
npm install
npm run dev
```

只调 UI 时，可以用 Playwright route mock。需要真实 API 联调时，另开一个终端启动本地 Node 服务（直接加载 `api/` 下的 handler）；Vite 已把 `/api` 代理到 `http://localhost:3000`。

## 环境变量

复制 `.env.example` 为 `.env.local`，完整清单见该文件。下表按用途分组：

| 变量 | 用途 |
| --- | --- |
| `DATABASE_URL` 或 `PGHOST` / `PGDATABASE` / `PGUSER` | PostgreSQL 连接；生产走本机 Unix socket |
| `VITE_AMAP_WEB_KEY` / `VITE_AMAP_SECURITY_CODE` | 高德 JS 地图；应在高德控制台限制允许域名 |
| `AMAP_WEB_SERVICE_KEY` | 地点搜索与路线核实（服务端） |
| `DEEPSEEK_API_BASE_URL` / `DEEPSEEK_MODEL` / `DEEPSEEK_API_KEY` | DeepSeek AI 旅行规划；仅服务端，勿用 `VITE_` 前缀 |
| `XHS_MCP_URL` / `CN_SCRAPER_URL` | 可选小红书／点评 MCP 服务端地址；留空显示未接入。跨机器时需填服务可达地址，不能用 localhost |
| `XHS_MCP_TOKEN` / `CN_SCRAPER_TOKEN` | 可选服务网关 Bearer 认证，仅服务端；平台 Cookie 由 MCP 服务本机保存 |
| `WECHAT_APPID` / `WECHAT_APPSECRET` | 小程序 `wx.login` code 换会话；仅服务端 |

服务端只读取 `.env.example` 列出的变量。未配置 PostgreSQL 时接口直接返回 503，没有内存态、本地 JSON 或免鉴权管理员兜底。

仓库不存放任何真实密钥，缺失时接口会直接提示缺哪个变量。密钥一律只放进服务端环境变量，并在供应商控制台限制来源域名。

## API

`/api/v2/*` 通常需要携带 RongMap 会话令牌。公开入口包括 `POST /api/v2/session`（用户名登录）、`POST /api/v2/wx-session`（微信登录）和 `GET /api/v2/public-share`（只读链接）。小程序打开后自动登录，新微信用户以普通成员身份加入共享空间。`POST /api/search` 需要登录态，且只接受福州。

| 路径 | 能力 |
| --- | --- |
| `GET /api/v2/bootstrap` | 空间、成员、地点、行程摘要、标签、活动、回收站与链接 |
| `/api/v2/locations` | 创建、版本化更新、软删除 |
| `/api/v2/trips` | 行程摘要、详情、版本化保存、路线优化、删除 |
| `POST /api/v2/travel-guide` | `collect` 搜集候选；`source` 采集单一来源／详情；`generate` 返回逐日攻略预览 |
| `POST /api/v2/roadbook-ai` | 逐日草案兼容接口，前端不提供路书向导 |
| `POST /api/v2/roadbook` | 核实已保存行程当天所选交通方式的路段与天气（不缓存） |
| `/api/v2/tags` / `members` | 标签管理、成员用户名注册 |
| `/api/v2/bulk` / `import-preview` / `import-commit` | 批量操作与导入 |
| `/api/v2/trash` | 恢复与管理员永久清理 |
| `/api/v2/share-links` / `public-share` | 创建、撤销、读取只读链接 |
| `POST /api/v2/wx-session` / `/api/v2/mp` | 小程序专用：微信登录换会话、成员维护、文字点评与点赞。地点与标签读写复用上面的接口 |

**鉴权模型**：空间归属由服务端按登录用户的 `space_members` 关系解析，不接受客户端指定 `spaceId`。未配置 PostgreSQL 时服务端直接返回 503，不会把访客识别成管理员，也不会退化成本地内存数据。

**并发控制**：更新地点和行程时提交 `version`，版本不一致返回 `409` 和最新记录，前端负责合并后重试。更新地点时未传 `tagIds` 表示保持原有标签关联，传空数组才会清空。

**只读链接范围**由 `share_links.scope` 与 `trip_id` 承载。

## 数据库契约

空数据库由 [db/schema.sql](db/schema.sql) 初始化；运行角色只需读写应用表。部署与备份恢复说明见 [火山云 PostgreSQL](docs/postgres-migration.md)。

表：`spaces`、`profiles`、`space_members`、`locations`、`tags`、`location_tags`、`trips`、`trip_days`、`trip_items`、`activity_logs`、`share_links`；小程序点评扩展表 `location_comments`、`comment_likes`。

行程和路书由 Node 服务在 PostgreSQL 事务内保存。地图 MCP 使用同一个数据库，接入方式见 [地图 MCP 部署说明](ops/rongmap-mcp/README.md)。

数据模型要点：`locations` 保留 `city`/`district`/`normalized_address`/`poi_type` 等来源字段，它们是判重规则的输入；`share_links` 只存 `token_hash`，明文 token 只在创建时返回一次；`trips.roadbook` 为 JSONB。

## 验证

```bash
npm run check       # 服务端语法检查 + 旧依赖回流门禁 + 生产构建
npm test            # 单元测试
npm run test:e2e    # Playwright 端到端
```

自动化覆盖 320/390/768/1024/1440 CSS px 的横向溢出、移动横屏、`prefers-reduced-motion` 和 200% 字号下的布局断言。真实高德地图、微信授权与生产路由需要在预览环境验收。网页打开时每 30 秒刷新一次共享空间，切回页面时立即刷新。

## 已知边界

- 知道用户名就能进入共享空间，没有第二道凭据。小程序用户以普通成员身份访问；管理员操作从网页版进入。
- AI 给出的时间、票价和预约都是草案，路线与天气由高德单独核实。
- 未接入自动搜索新地点、自动核查票价、专属行程地图生成；导航复用高德 URI 逐段导航，发布复用只读分享。
- 空间名与空间切换当前不支持编辑（单空间部署）。
- 云迁移保留地点、标签与现有成员；历史行程和点评未导入。新版小程序只支持文字点评，地点和点评均由火山云数据库保存。
- 旅行攻略工作流参考 [travel-agent](https://github.com/huahuanao/travel-agent)，用 React + 共享行程 + 可选 MCP + 高德 Web 服务重新实现，并保留上游及其依赖项目的归属。集成方式与限制见 [旅行攻略说明](docs/travel-guide.md)。

## License

[MIT](LICENSE)
