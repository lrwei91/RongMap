#!/bin/bash
# Activate only after stage.sh has verified both the fixture and production reads.
set -euo pipefail
bundle=$(realpath -- "$1")
[[ "$bundle" =~ ^/var/tmp/rongmap-mcp-stage\.[[:alnum:]]{8}$ ]]
test -f "$bundle/STAGE_VERIFIED"
umask 022
cd /opt/personal-mcp
python3 "$bundle/prepare-gateway.py" . "$bundle/recheck"
cmp "$bundle/gateway/server.py" "$bundle/recheck/server.py"
cmp "$bundle/gateway/map_write.py" "$bundle/recheck/map_write.py"
systemctl is-active --quiet rongmap-mcp.service
systemctl enable rongmap-mcp.socket

dropin_dir=/etc/systemd/system/mcp-data.service.d
dropin="$dropin_dir/40-rongmap-postgres.conf"
test ! -e "$dropin"
backup=$(mktemp -d /var/backups/rongmap-mcp.XXXXXXXX)
cp -p server.py map_write.py "$backup/"
printf 'Previous gateway files backed up in %s\n' "$backup"
install -d -m 0755 "$dropin_dir"
printf '[Service]\nUnsetEnvironment=SUPABASE_URL SUPABASE_SECRET_KEY\n' > "$dropin"
install -m 0644 "$bundle/gateway/server.py" server.py.next
install -m 0644 "$bundle/gateway/map_write.py" map_write.py.next
mv -T map_write.py.next map_write.py
mv -T server.py.next server.py
systemctl daemon-reload
systemctl restart mcp-data.service
systemctl is-active --quiet mcp-data.service
cmp server.py "$bundle/gateway/server.py"
cmp map_write.py "$bundle/gateway/map_write.py"
systemctl is-enabled --quiet rongmap-mcp.socket
pid=$(systemctl show --value -p MainPID mcp-data.service)
python3 - "$pid" <<'PY'
from pathlib import Path
import sys
pid = int(sys.argv[1])
assert pid > 0
env_keys = {entry.partition(b"=")[0] for entry in Path(f"/proc/{pid}/environ").read_bytes().split(b"\0")}
assert not (env_keys & {b"SUPABASE_URL", b"SUPABASE_SECRET_KEY"})
print("Active gateway process has no Supabase connection variables")
PY
