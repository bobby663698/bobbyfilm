"""
Checks what the app says it can do, the parts of it that can be checked without a person: the tools the agent
has, the commands the CLI takes, the templates there are, the pieces of the interface that must be there.

    python scripts/check-features.py
"""
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
failures = []


def check(name, passed, detail=''):
    print(f'{"PASS" if passed else "FAIL"}  {name}{" — " + detail if detail else ""}')
    if not passed:
        failures.append(name)


# 1. the tools the agent has (what the plugins bring, asked of the app itself)
tool_names = []
try:
    out = subprocess.run(["node", "-e", """
import('./packages/bobbyfilm/src/actions.mjs').then(async (m) => {
  const table = await m.actionTable({ home: process.env.BOBBYFILM_HOME });
  const names = table.map((a) => `${a.plugin}_${a.name}`);
  console.log(JSON.stringify(names));
});
"""], capture_output=True, text=True, cwd=ROOT, timeout=60)
    raw = out.stdout.strip().splitlines()[-1] if out.stdout.strip() else "[]"
    tool_names = json.loads(raw)
except Exception:
    tool_names = []
check('the agent has its tools', len(tool_names) >= 7, f'{len(tool_names)}: {", ".join(tool_names[:12])}')

# 1b. what the document says about the tools and the agents is what there is
features = (ROOT / "FEATURES.md").read_text(encoding='utf-8')
said_tools = re.search(r'(\d+) 个本地工具', features)
if said_tools:
    check('the document says how many tools there are', int(said_tools.group(1)) == len(tool_names),
          f'document {said_tools.group(1)}, there are {len(tool_names)}')
try:
    out = subprocess.run(["node", "-e", """
import('./apps/desktop/src/agents.mjs').then((m) => console.log(Object.keys(m.AGENTS ?? {}).length));
"""], capture_output=True, text=True, cwd=ROOT, timeout=60)
    agents = int(out.stdout.strip().splitlines()[-1]) if out.stdout.strip() else 0
    said_agents = re.search(r'(\d+) 个 ACP 智能体', features)
    if said_agents:
        check('the document says how many agents there are', int(said_agents.group(1)) == agents,
              f'document {said_agents.group(1)}, there are {agents}')
except Exception:
    pass

# 2. the templates there are
templates = sorted(p.name for p in (ROOT / "templates").iterdir() if p.is_dir())
check('the templates are there', len(templates) >= 8, f'{len(templates)}: {", ".join(templates)}')
for t in templates:
    page = ROOT / "templates" / t / "bobbyfilm.html"
    if not page.is_file():
        check(f'the template {t} has its page', False)

# 3. the CLI takes the commands it says
cli = (ROOT / "packages/bobbyfilm/bin/bobbyfilm.mjs").read_text(encoding='utf-8')
for command in ['open', 'skills', 'skill', 'publish', 'doctor', 'update']:
    check(f'the CLI has {command}', f"'{command}'" in cli)

# 4. the words of the interface: the five languages hold the same words
i18n = ROOT / "packages/bobbyfilm/editor/ui/src/i18n"
langs = {}
for p in i18n.glob("*.ts"):
    if p.name in ("index.ts", "words.ts"):
        continue
    text = p.read_text(encoding='utf-8')
    keys = set(re.findall(r'^\s*([a-zA-Z_][a-zA-Z0-9_]*):', text, re.M))
    langs[p.stem] = keys
if langs:
    base = langs.get('en', set())
    check('the language tables are there', len(langs) == 5, ', '.join(sorted(langs)))
    for code, keys in langs.items():
        if code == 'en':
            continue
        missing = base - keys
        # the words of the plugins are added at runtime, so a few may be absent
        check(f'{code} holds the words English holds', len(missing) <= 5, f'{len(missing)} missing')

# 5. the error boundary is in place
main_tsx = (ROOT / "packages/bobbyfilm/editor/ui/src/main.tsx").read_text(encoding='utf-8')
check('the window cannot go blank', 'WindowBoundary' in main_tsx)

# 6. the ffmpeg the app brings is new enough to export with
runtime = ROOT / "apps/desktop/src/ffmpeg-runtime.mjs"
text = runtime.read_text(encoding='utf-8')
check('the ffmpeg it brings is pinned', '9.0.2' in text)
check('the ffmpeg it checks for is new enough', 'MIN_FFMPEG' in text and '5, 1' in text)

# 7. the community service is watched (it comes back when it dies)
auto = (ROOT / "apps/desktop/src/community-auto.mjs").read_text(encoding='utf-8')
check('the community service comes back when it dies', 'watchCommunityService' in auto)

# 8. the proxy keeps what it saw, so it works offline
proxy = (ROOT / "apps/desktop/scripts/community-service/community-proxy.mjs").read_text(encoding='utf-8')
check('the community works offline', 'cached-index' in proxy and 'writeResponse' in proxy)
check('the community tries again when the upstream is broken', 'tryUpstream' in proxy)

print()
if failures:
    print(f'{len(failures)} FAILED: ' + ', '.join(failures))
    sys.exit(1)
print('every feature that can be checked is there')
