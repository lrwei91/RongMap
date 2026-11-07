The public `https://mcp.lrwei91.cn/map` route stays in `mcp-data.service`.
Its existing token hashes and read/write scopes control the eight read tools
and three location write tools. The gateway now forwards only map tools over
`/run/rongmap-mcp.sock` (0660, group `personal-mcp`). The socket starts a Node
adapter running as `web-map`. It connects to the same PostgreSQL database as
the site via peer authentication and calls the RongMap store for writes.
The bridge needs no new client token, database password or network listener.

For a first deployment, package the files in this directory and `db/schema.sql`
(as `schema.sql`) together, then run `bash stage.sh` on the host in the
`/var/tmp/rongmap-mcp-stage.*` staging directory. It checks the expected gateway
baseline, exercises MCP writes against a fresh disposable database, and compares
staged gateway reads against the production database. After it passes, run
`bash activate.sh <staging-directory>`. This saves the prior gateway files in a
private `/var/backups/rongmap-mcp.*` directory and restarts the shared gateway.
The Web service and Nginx need no restart.

When updating RongMap's deployed release, restart `rongmap-mcp.service` along
with the Web service so the bridge loads the new shared-store code. Its socket
and public MCP clients keep the same addresses.

New writes follow the current RongMap categories (food, cafe_bar, spot).
Existing legacy categories remain queryable. Trips and activity come from the
new database; historical records left in the old database do not appear.
If a rollback is necessary, keep map writes disabled until they can target the
same database as the site. Do not restart the old Supabase writer after the
cutover without checking for new writes and reconciling the two stores.
