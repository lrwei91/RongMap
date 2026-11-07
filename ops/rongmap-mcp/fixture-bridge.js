// Starts the same HTTP adapter on a disposable Unix socket and database.
const path = require('node:path');
const { createBridge } = require('./bridge');
const { createMapTools } = require('./tools');
const socket = process.argv[2];
if (!/^rongmap_mcp_test_[0-9]+$/.test(process.env.PGDATABASE || '') ||
    process.env.DATABASE_URL || !/^fixture-[0-9]+\.sock$/.test(path.basename(socket))) {
  throw new Error('Expected disposable database and socket');
}
const db = require('/srv/map/current/lib/db.js');
const store = require('/srv/map/current/lib/shared-store.js');
process.umask(0o007);
createBridge(createMapTools(db, store)).listen(socket);
