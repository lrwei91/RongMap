"""Exercise the staged gateway using disposable test tokens, without production writes."""
import hashlib
import json
import os
import secrets
import sys
import tempfile
import threading
import urllib.error
import urllib.request
from pathlib import Path


def verify(gateway, socket_path, expected_active, write_fixture):
    sys.path.insert(0, str(gateway))
    if write_fixture and not Path(socket_path).name.startswith("fixture-"):
        raise SystemExit("Writes are limited to an isolated fixture socket")
    with tempfile.TemporaryDirectory(prefix="rongmap-mcp-test-") as root:
        tokens = [secrets.token_urlsafe(32) for _ in range(2)]
        hashes = [{"sha256": hashlib.sha256(token.encode()).hexdigest(), "write": i == 1}
                  for i, token in enumerate(tokens)]
        token_file = Path(root) / "tokens.json"
        token_file.write_text(json.dumps({route: hashes if route == "/map" else hashes[:1]
                                          for route in ("/stock", "/movie", "/map")}))
        os.environ.update(PERSONAL_MCP_TOKENS_FILE=str(token_file),
                          RONGMAP_MCP_SOCKET=socket_path, MCP_AUDIT_FILE=str(Path(root) / "audit.jsonl"))
        from server import Handler, ThreadingHTTPServer

        with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                base = f"http://127.0.0.1:{server.server_port}"

                def rpc(method, params=None, token=tokens[0], route="/map"):
                    payload = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}
                    headers = {"Content-Type": "application/json"}
                    if token:
                        headers["Authorization"] = "Bearer " + token
                    request = urllib.request.Request(base + route, data=json.dumps(payload).encode(), headers=headers)
                    with urllib.request.urlopen(request, timeout=18) as response:
                        return json.load(response)["result"]

                def call(name, args=None, token=tokens[0], error=None):
                    result = rpc("tools/call", {"name": name, "arguments": args or {}}, token)
                    message = result["content"][0]["text"]
                    assert result["isError"] == bool(error), (name, "unexpected tool status")
                    if error:
                        assert error in message, (name, "unexpected tool error")
                        return
                    return json.loads(message)

                try:
                    rpc("tools/list", token=None)
                    raise AssertionError("unauthenticated request accepted")
                except urllib.error.HTTPError as error:
                    assert error.code == 401
                assert rpc("initialize")["serverInfo"]["name"] == "personal-mcp-map"
                read_names = {item["name"] for item in rpc("tools/list")["tools"]}
                write_names = {item["name"] for item in rpc("tools/list", token=tokens[1])["tools"]}
                assert len(read_names) == 8 and write_names - read_names == {
                    "create_location", "update_location", "delete_location"}
                assert rpc("tools/list", route="/stock")["tools"]
                assert rpc("tools/list", route="/movie")["tools"]
                call("create_location", error="write token required")
                stats = call("stats")
                assert stats["locations_active"] == expected_active and "PostgreSQL" in stats["note"]
                assert len(call("list_spaces")["spaces"]) >= 1
                rows = call("search_locations", {"limit": 1})["results"]
                assert len(rows) == min(expected_active, 1)
                if rows:
                    assert call("get_location", {"id": rows[0]["id"]})["id"] == rows[0]["id"]
                assert isinstance(call("list_tags")["tags"], list)
                assert isinstance(call("list_trips")["trips"], list)
                assert isinstance(call("recent_activity")["activity"], list)

                if write_fixture:
                    label = "MCP fixture " + secrets.token_hex(5)
                    args = {"name": label, "address": "测试路 1 号", "category": "spot"}
                    place = call("create_location", args, tokens[1])["location"]
                    call("create_location", args, tokens[1], error="地点已存在")
                    assert call("search_locations", {"q": label})["count"] == 1
                    args = {"id": place["id"], "name": label + " edited"}
                    assert call("update_location", args, tokens[1])["location"]["name"] == args["name"]
                    assert call("get_location", {"id": place["id"]})["source_platform"] == "mcp"
                    assert call("delete_location", {"id": place["id"]}, tokens[1])["soft_deleted"]
                    assert call("search_locations", {"q": label})["count"] == 0
                    assert call("search_locations", {"q": label, "include_deleted": True})["count"] == 1
                    audit = [json.loads(line) for line in (Path(root) / "audit.jsonl").read_text().splitlines()]
                    assert [entry["kind"] for entry in audit] == [
                        "map.create_location", "map.update_location", "map.delete_location"]
                    assert all(entry["id"] == place["id"] for entry in audit)
                print(f"MCP protocol, read/write scopes, PostgreSQL reads OK; active={expected_active}; fixture_writes={write_fixture}")
            finally:
                server.shutdown()
                thread.join()


if __name__ == "__main__":
    verify(Path(sys.argv[1]), sys.argv[2], int(sys.argv[3]), "--write-fixture" in sys.argv[4:])
