#!/usr/bin/env bash
# Build dist-static/ as a ModelScope Static Studio root.
# Does not touch web/, app.py, tests/, or the repo-root Docker ms_deploy.json.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/dist-static"

rm -rf "$OUT"
mkdir -p "$OUT"

cp "$ROOT/web/index.html" "$OUT/index.html"
# Chrome asks for /favicon.ico on http:// and logs a 404. A data-URI icon stops that
# without adding a binary. web/index.html stays as the in-repo source.
python3 - "$OUT/index.html" << 'PY'
import sys
from pathlib import Path
path = Path(sys.argv[1])
text = path.read_text(encoding="utf-8")
needle = '  <link rel="stylesheet" href="style.css" />\n'
icon = '  <link rel="icon" href="data:," />\n' + needle
if needle not in text:
    raise SystemExit("stylesheet link missing in exported index.html")
if 'rel="icon"' not in text:
    path.write_text(text.replace(needle, icon, 1), encoding="utf-8")
PY
cp "$ROOT/web/style.css" "$OUT/style.css"
cp "$ROOT/web/ai_director.js" "$OUT/ai_director.js"
cp "$ROOT/web/ally_agent.js" "$OUT/ally_agent.js"
cp "$ROOT/web/game.js" "$OUT/game.js"

python3 - "$OUT/game.js" << 'PY'
import sys
from pathlib import Path

path = Path(sys.argv[1])
text = path.read_text(encoding="utf-8")
anchor = "  function probeBackend() {\n"
insert = (
    "  function probeBackend() {\n"
    "    // Static Studio export only. This origin has no /api, so the Qwen probe stays off\n"
    "    // and does not 404 in the console. web/game.js is unchanged and still probes.\n"
    "    return;\n"
)
if anchor not in text:
    raise SystemExit("probeBackend() anchor not found in exported game.js")
path.write_text(text.replace(anchor, insert, 1), encoding="utf-8")
PY

# Schema fetched 2026-11-27: static requires sdk_type, resource_configuration, and base_image.
# port and sdk_version belong to docker and gradio, not this bundle.
cat > "$OUT/ms_deploy.json" << 'EOF'
{
  "$schema": "https://modelscope.cn/api/v1/studios/deploy_schema.json",
  "sdk_type": "static",
  "resource_configuration": "platform/2v-cpu-16g-mem",
  "base_image": "ubuntu22.04-py311-torch2.9.1-modelscope1.35.0"
}
EOF

python3 - "$OUT" << 'PY'
import json, sys
from pathlib import Path
out = Path(sys.argv[1])
need = ["index.html", "style.css", "game.js", "ai_director.js", "ally_agent.js", "ms_deploy.json"]
missing = [name for name in need if not (out / name).is_file()]
if missing:
    raise SystemExit("missing: " + ", ".join(missing))
cfg = json.loads((out / "ms_deploy.json").read_text(encoding="utf-8"))
if cfg.get("sdk_type") != "static" or "base_image" not in cfg or "port" in cfg:
    raise SystemExit("static ms_deploy.json failed local schema shape check")
html = (out / "index.html").read_text(encoding="utf-8")
for ref in ("style.css", "ai_director.js", "ally_agent.js", "game.js"):
    if ref not in html:
        raise SystemExit("index.html does not reference " + ref)
js = (out / "game.js").read_text(encoding="utf-8")
if "Static Studio export only" not in js:
    raise SystemExit("exported game.js was not patched")
print("dist-static ready:", out)
PY
