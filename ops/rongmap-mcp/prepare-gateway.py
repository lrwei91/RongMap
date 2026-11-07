"""Stage the known personal-mcp gateway release without modifying its inputs."""
import hashlib
import sys
from pathlib import Path

BASELINE = {
    "server.py": "285a9ae2316ed00faf972879c45f9262b87b76a17f6fbdf27ebea35228848539",
    "map_write.py": "5237b889c6cb5f6f4d4a4b5baf8a97314d4b42a969f95f121fbac0165356d130",
}


def prepare(source, target):
    originals = {name: (source / name).read_bytes() for name in BASELINE}
    for name, digest in BASELINE.items():
        if hashlib.sha256(originals[name]).hexdigest() != digest:
            raise SystemExit("Unexpected gateway version: " + name)
    server = originals["server.py"].decode()
    start, end = server.index("_SB = None"), server.index("MAP_TOOLS =")
    server = server[:start] + server[end:]
    start, end = server.index("def map_dispatch("), server.index("import map_write")
    server = server[:start] + server[end:]
    start, end = server.index("def map_all_dispatch("), server.index("MAP_TOOLS_ALL =")
    server = server[:start] + server[end:]
    server = server.replace("MAP_TOOLS_ALL, map_all_dispatch,", "MAP_TOOLS_ALL, map_write.dispatch,")
    server = server.replace("读取 Supabase PostgREST，只读 GET", "经本机 Unix socket 读写火山云 PostgreSQL")
    server = server.replace("import urllib.request\n", "")
    server = "\n".join(line for line in server.split("\n") if not line.startswith("RONGMAP_ENV ="))
    old_adapter = originals["map_write.py"].decode()
    definitions = old_adapter[old_adapter.index("WRITE_NAMES ="):old_adapter.index("\n\ndef dispatch(")]
    definitions = definitions.replace("≤200", "≤120")
    adapter = Path(__file__).with_name("gateway-adapter.py").read_text(encoding="utf-8")
    target.mkdir(parents=True, exist_ok=True)
    (target / "server.py").write_text(server, encoding="utf-8")
    (target / "map_write.py").write_text(adapter + "\n\n" + definitions + "\n", encoding="utf-8")


if __name__ == "__main__":
    prepare(Path(sys.argv[1]), Path(sys.argv[2]))
