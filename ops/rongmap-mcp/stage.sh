#!/bin/bash
# Run as root from an unpacked bundle on the RongMap host. The existing
# gateway remains untouched until the separately invoked activation step.
set -euo pipefail
cd -- "$(dirname -- "$0")"
bundle=$PWD
umask 022
test -r /srv/map/current/lib/shared-store.js
test -r /opt/personal-mcp/stock_api.py
test ! -e /etc/systemd/system/rongmap-mcp.socket
test ! -e /opt/rongmap-mcp

python3 prepare-gateway.py /opt/personal-mcp "$bundle/gateway"
cp /opt/personal-mcp/stock_api.py "$bundle/gateway/"
printf '{"port":0}\n' > "$bundle/gateway/config.json"
node --check bridge.js
node --check tools.js
python3 -m py_compile "$bundle/gateway/server.py" "$bundle/gateway/map_write.py"

fixture_id=$$
fixture_db=rongmap_mcp_test_$fixture_id
fixture_unit=rongmap-mcp-fixture-$fixture_id
fixture_socket="$bundle/fixture/fixture-$fixture_id.sock"
fixture_created=
cleanup() {
  systemctl stop "$fixture_unit" >/dev/null 2>&1 || true
  if [[ -n "$fixture_created" ]]; then
    runuser -u postgres -- dropdb --if-exists "$fixture_db"
  fi
}
trap cleanup EXIT
install -d -m 2750 -o web-map -g personal-mcp "$bundle/fixture"
runuser -u postgres -- createdb --owner=web-map "$fixture_db"
fixture_created=yes
runuser -u web-map -- psql -X -q -v ON_ERROR_STOP=1 "$fixture_db" -f "$bundle/schema.sql"
runuser -u web-map -- psql -X -q -v ON_ERROR_STOP=1 "$fixture_db" <<'SQL'
INSERT INTO spaces (id,name) VALUES ('fixture','MCP fixture');
INSERT INTO profiles (id,username,name) VALUES ('admin','fixture-admin','Fixture admin');
INSERT INTO space_members (space_id,user_id,role) VALUES ('fixture','admin','admin');
SQL
systemd-run --quiet --unit="$fixture_unit" --property=User=web-map \
  --setenv=PGDATABASE="$fixture_db" --setenv=PGHOST=/var/run/postgresql --setenv=PGUSER=web-map \
  /usr/local/bin/node "$bundle/fixture-bridge.js" "$fixture_socket"
for _ in {1..30}; do
  if [[ -S "$fixture_socket" ]]; then break; fi
  sleep 0.2
done
test -S "$fixture_socket"
runuser -u personal-mcp -- env PYTHONDONTWRITEBYTECODE=1 \
  python3 "$bundle/verify-gateway.py" "$bundle/gateway" "$fixture_socket" 0 --write-fixture
fixture_audit=$(runuser -u web-map -- psql -XAt "$fixture_db" -c \
  "SELECT count(*) FROM activity_logs WHERE action IN ('location_created','location_updated','location_deleted')")
test "$fixture_audit" -eq 3
cleanup
trap - EXIT
echo 'Isolated PostgreSQL write verification passed and fixture database removed'

install -d -m 0755 /opt/rongmap-mcp
install -m 0644 bridge.js tools.js /opt/rongmap-mcp/
install -m 0644 rongmap-mcp.socket rongmap-mcp.service /etc/systemd/system/
systemd-analyze verify /etc/systemd/system/rongmap-mcp.socket /etc/systemd/system/rongmap-mcp.service
systemctl daemon-reload
systemctl start rongmap-mcp.socket
expected=$(runuser -u web-map -- psql -XAt rongmap -c 'SELECT count(*) FROM locations WHERE deleted_at IS NULL')
test "$expected" -gt 0
runuser -u personal-mcp -- env PYTHONDONTWRITEBYTECODE=1 \
  python3 "$bundle/verify-gateway.py" "$bundle/gateway" /run/rongmap-mcp.sock "$expected"
if runuser -u nobody -- test -w /run/rongmap-mcp.sock; then
  echo 'The private socket unexpectedly permits access by an unrelated user' >&2
  exit 1
fi
sha256sum "$bundle"/gateway/{server.py,map_write.py}
touch "$bundle/STAGE_VERIFIED"
