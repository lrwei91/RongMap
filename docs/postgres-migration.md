# RongMap 火山云 PostgreSQL

生产通过 `https://map.lrwei91.cn/api/v2` 服务网页、iOS 和微信小程序。Node 使用本机 Unix socket 和 peer 认证，数据库没有公网端口。客户端都通过 API 访问共享空间。

- 数据库保存地点、标签、成员、行程和文字点评。地点回收站保留 30 天。
- 微信小程序打开时自动登录，首次进入的用户以普通成员身份加入共享空间。微信后台的 `request 合法域名` 需要登记 `https://map.lrwei91.cn`，不带 API 路径。

空库由所有者执行 `psql -X -v ON_ERROR_STOP=1 -f db/schema.sql` 初始化。运行角色只需连接、schema 使用和表读写权限。连接变量见 `.env.example`。

备份使用 `pg_dump -Fc`，文件只对备份账号可读。恢复前先在独立数据库试跑 `pg_restore --exit-on-error`，比对地点总数和内容。正常运行的数据库应保留最新备份；回退发布代码时继续使用当前库，避免丢失切换后的写入。不要将转储文件或环境文件放入发布包或 Git。
