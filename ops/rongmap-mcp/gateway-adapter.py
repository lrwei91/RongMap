"""RongMap tool transport; MCP client authorization stays in server.py."""
import http.client
import json
import os
import socket
import sys
from datetime import datetime
from pathlib import Path

SOCKET = os.environ.get("RONGMAP_MCP_SOCKET", "/run/rongmap-mcp.sock")
AUDIT = Path(os.environ.get("MCP_AUDIT_FILE", str(Path.home() / ".hermes/state/personal-mcp/writes.jsonl")))
CATEGORIES = ("food", "cafe_bar", "spot")


class UnixConnection(http.client.HTTPConnection):
    def connect(self):
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as sock:
            sock.settimeout(self.timeout)
            sock.connect(SOCKET)
            self.sock = sock.dup()
            self.sock.settimeout(self.timeout)


def dispatch(name, args):
    conn = UnixConnection("localhost", timeout=15)
    try:
        payload = json.dumps({"name": name, "arguments": args}, ensure_ascii=False).encode()
        conn.request("POST", "/call", body=payload, headers={"Content-Type": "application/json"})
        response = conn.getresponse()
        status = response.status
        body = json.load(response)
    except (OSError, http.client.HTTPException, ValueError) as exc:
        raise RuntimeError("地图数据服务暂不可用") from exc
    finally:
        conn.close()
    if status != 200:
        raise RuntimeError(body.get("error", "地图数据服务暂不可用"))
    result = body["data"]
    if name in WRITE_NAMES:
        location = result.get("location", result)
        try:
            AUDIT.parent.mkdir(parents=True, exist_ok=True)
            record = {"ts": datetime.now().isoformat(timespec="seconds"), "kind": "map." + name,
                      "id": location["id"]}
            with AUDIT.open("a", encoding="utf-8") as handle:
                handle.write(json.dumps(record, ensure_ascii=False) + "\n")
        except OSError as exc:
            # The store already committed the write and its activity entry.
            # Do not report a failed write and induce a duplicate client retry.
            print("RongMap MCP file audit unavailable:", type(exc).__name__, file=sys.stderr)
    return result
