#!/usr/bin/env bash
# Run an agent CLI with a watchdog, so a hung run ends cleanly inside its step instead of hitting the
# step timeout (which skips the commit, the PR and the park/halt comment: "nothing happened").
#
# Usage: agent-watchdog.sh <budget-min> <stall-min> <stdout-file> <stderr-file> -- <command...>
# Exit:  the command's own exit code, or
#        124  the time slice ran out while the run was still making progress (the work stays in the
#             tree; the cycle continues it in a fresh slice)
#        125  the CLI reported a lost connection and nothing changed for <stall-min> minutes
#             (a "devos-stall:" line is appended to the stderr file)
#        126  nothing changed at all (tree, stdout, stderr) for DEVOS_IDLE_STOP minutes (default 30):
#             the run is stuck (a "devos-stuck:" line is appended to the stderr file)
# Progress (E85e, PR-104): at the start, every DEVOS_REPORT_EVERY seconds (default 60) and at the end, one line in the
# log (progress.sh line): <stage> · <tool> <model> · effort <label> · <minutes> min · <files> file(s) changed, the last
# action, and how long the run has been quiet. The stage is DEVOS_PROGRESS_STAGE or DEVOS_USAGE_STAGE, the tool and the
# model are read from the command line, the effort is DEVOS_PROGRESS_EFFORT or DEVOS_BUILDER_EFFORT. DEVOS_WATCHDOG_REPORT
# (a command), when set, is also called with <elapsed-min> <files-changed> <idle-min> [final text].
# Activity is any of: the tree changing, the CLI writing output, or the run's processes using CPU
# (DEVOS_CPU_ACTIVE seconds or more per check: a build or a test suite is work, a hung server is not).
# With `--output-format stream-json` the CLI prints one line per message and tool call: the last
# action is kept in <stdout-dir>/builder-last-action (shown in the progress comment and named when
# the run is stopped), and at the end the stream is saved as <stdout>.stream.jsonl and <stdout> is
# rewritten to the final result object, the same shape `--output-format json` prints. Both streams are read:
# Cursor's (`tool_call` started and completed) and Claude Code's (`tool_use` in an assistant message, its
# `tool_result` in the next user message; `--verbose`), so a Claude Code builder's progress shows too (E62).
# The agent never sees DEVOS_PROGRESS_TOKEN: it is removed from the child's environment. PR-90: nor any stored key
# (the CURSOR_KEY_N, CLAUDE_OAUTH_N, CLAUDE_APIKEY_N, CODEX_KEY_N and GEMINI_KEY_N slots, the media key, a GitHub
# token): it sees only the one credential accounts.sh exported for the account in use.
# Usage (PR-52): with DEVOS_USAGE_STAGE set, every run ends with one line in the usage record
# (scripts/devos/usage.mjs record), its tool and model read from the command line.
# PR-71: DEVOS_STDIN names a file the command reads on standard input (its prompt; /dev/null by default). A signal to
# the watchdog itself ends the command's whole session first, so a restart never runs beside a run still going; and
# when the command ends, what it left running in its session ends with it.
set -u
budget=$1; stall=$2; out=$3; err=$4; shift 4
tick=${DEVOS_WATCHDOG_TICK:-20}; unit=${DEVOS_WATCHDOG_UNIT:-60}   # tests shrink these
case "$tick" in ''|*[!0-9]*|0) tick=1 ;; esac
idle_stop=${DEVOS_IDLE_STOP:-30}; report_every=${DEVOS_REPORT_EVERY:-60}; cpu_active=${DEVOS_CPU_ACTIVE:-5}
last_file="$(dirname "$out")/builder-last-action"
report=${DEVOS_WATCHDOG_REPORT:-}
[ "${1:-}" = "--" ] && shift
usage_command=${1:-}; usage_model=auto; prev=""
for a in "$@"; do [ "$prev" = "--model" ] && usage_model=$a; prev=$a; done
# E85e (PR-104): the progress line names the tool, not its command (Cursor's CLI is `agent`): the runner's
# DEVOS_AGENT_TOOL, else the tool whose devos/agents/<id>.json lists the command (E86, PR-106).
progress_tool=${DEVOS_AGENT_TOOL:-$(node "$(dirname "$0")/tools.mjs" of "${usage_command:-agent}" 2>/dev/null || basename "${usage_command:-agent}")}
progress="$(cd "$(dirname "$0")" && pwd)/progress.sh"

# A stream kept from an earlier run (another tool) never stands for this one.
rm -f "$out.stream.jsonl"
# PR-71: the run before this one may have left its agent running, if its watchdog was ended by SIGKILL, which no trap
# catches. Whatever is left in that run's session ends before this one starts; a session no process holds is nothing.
pidfile="$out.agent-pid"
old=$(cat "$pidfile" 2>/dev/null || true)
own=$(ps -o sid= -p $$ 2>/dev/null | tr -d ' ')
# Never 0 (pkill's "this session") and never the watchdog's own session.
case "$old" in ''|0|*[!0-9]*) ;; *) [ "$old" = "$own" ] || pkill -KILL -s "$old" 2>/dev/null ;; esac
# PR-90: the slots accounts.sh reads, and every other credential name the cycle has ever held, never reach the agent.
# E86 (PR-106): every tool's slots are named in its devos/agents/<id>.json (tools.mjs slots); with no list, no run.
if ! slots=$(node "$(dirname "$0")/tools.mjs" slots); then echo "agent-watchdog: the tools' key names could not be read; no run" >&2; exit 1; fi
strip=()
# E86b (PR-107): and the generic names a job's keys arrive under (DEVOS_KEY_N, DEVOS_ALT_N).
for name in DEVOS_PROGRESS_TOKEN GH_TOKEN GITHUB_TOKEN DEVOS_PAT DEVOS_MEDIA_XAI_KEY VERCEL_TOKEN VERCEL_AUTOMATION_BYPASS_SECRET DEVOS_KEY_1 DEVOS_KEY_2 DEVOS_ALT_1 DEVOS_ALT_2 $slots; do
  strip+=(-u "$name")
done
# E93 (PR-115): a shell with no setsid runs the command in its own process instead of its own session.
if command -v setsid >/dev/null 2>&1; then
  env "${strip[@]}" setsid "$@" < "${DEVOS_STDIN:-/dev/null}" > "$out" 2> "$err" &
else
  env "${strip[@]}" "$@" < "${DEVOS_STDIN:-/dev/null}" > "$out" 2> "$err" &
fi
pid=$!
printf '%s\n' "$pid" > "$pidfile"
trap 'stop; exit 143' TERM
trap 'stop; exit 130' INT
trap 'stop; exit 129' HUP
start=$(date +%s); last_change=$start; last_sig=""; last_report=$start; last_cpu=0

stop() { kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null; sleep 5; kill -KILL -- "-$pid" 2>/dev/null || kill -KILL "$pid" 2>/dev/null; wait "$pid" 2>/dev/null; }
files() { git status --porcelain 2>/dev/null | wc -l | tr -d ' '; }
# CPU seconds used so far by every process of the run's session (the CLI and what it started).
cpu() { ps -s "$pid" -o times= 2>/dev/null | awk '{s+=$1} END{print s+0}'; }
# The CLI's last action, read from its stream-json output (empty for other output formats).
action() {
  node -e '
    const fs=require("fs"); let t=""; try { t=fs.readFileSync(process.argv[1],"utf8"); } catch { process.exit(0); }
    const open=new Map(); let last="";
    const say=(e)=>{ const tc=e.tool_call||{}; const k=Object.keys(tc)[0]||"tool"; const v=tc[k]||{};
      const a=v.args||v.arguments||{}; const o=typeof a==="string"?a:(a.command||a.path||a.pattern||a.query||a.url||JSON.stringify(a));
      const name=(v.name||k).replace(/ToolCall$/,"");
      return (name+": "+String(o)).replace(/[\r\n`]+/g," ").slice(0,160); };
    for (const l of t.split("\n").slice(-2000)) { let e; try { e=JSON.parse(l); } catch { continue; }
      if (e.type==="tool_call"&&e.subtype==="started") { open.set(e.call_id,say(e)); last="running "+say(e); }
      else if (e.type==="tool_call"&&e.subtype==="completed") { open.delete(e.call_id); last="finished "+say(e); }
      else if (e.type==="assistant") {
        const parts=Array.isArray(e.message&&e.message.content)?e.message.content:[]; let used=false;
        for (const c of parts) if (c&&c.type==="tool_use") { const i=c.input||{};
          const o=typeof i==="string"?i:(i.command||i.file_path||i.path||i.pattern||i.query||i.url||i.description||JSON.stringify(i));
          const s=((c.name||"tool")+": "+String(o)).replace(/[\r\n`]+/g," ").slice(0,160); open.set(c.id,s); last="running "+s; used=true; }
        if (!used) last="wrote a message"; }
      else if (e.type==="user"&&Array.isArray(e.message&&e.message.content)) {
        for (const c of e.message.content) if (c&&c.type==="tool_result"&&open.has(c.tool_use_id)) { last="finished "+open.get(c.tool_use_id); open.delete(c.tool_use_id); } } }
    const p=[...open.values()].pop(); process.stdout.write(p?"running "+p:last);
  ' "$out" 2>/dev/null
}
# Stream-json: keep the whole stream, leave the final result object where `json` would have put it.
unstream() {
  grep -q '^{"type":' "$out" 2>/dev/null || return 0
  cp "$out" "$out.stream.jsonl"
  local r; r=$(grep '"type":"result"' "$out.stream.jsonl" | tail -n 1)
  if [ -n "$r" ]; then printf '%s\n' "$r" > "$out"; else tail -n 200 "$out.stream.jsonl" > "$out"; fi
}
say() {  # elapsed files idle [final]
  local what act
  what="$2 file(s) changed"
  act=$({ tr -d '`' < "$last_file"; } 2>/dev/null | head -c 160)
  [ -n "$act" ] && what="$what · last action: $act"
  [ "${3:-0}" -ge 5 ] && what="$what · quiet for $3 min"
  [ -n "${4:-}" ] && what="$(printf '%s' "$4" | sed 's/\*\*//g') · $what"
  DEVOS_PROGRESS_STAGE="${DEVOS_PROGRESS_STAGE:-${DEVOS_USAGE_STAGE:-agent}}" DEVOS_PROGRESS_TOOL="$progress_tool" \
    DEVOS_PROGRESS_MODEL="$usage_model" DEVOS_PROGRESS_EFFORT="${DEVOS_PROGRESS_EFFORT:-${DEVOS_BUILDER_EFFORT:-}}" \
    timeout 20 bash "$progress" line "$1" "$what" 2>/dev/null || true
  [ -n "$report" ] || return 0
  timeout 30 $report "$@" >/dev/null 2>&1 || true
}
finish() {  # code final-text
  local now; now=$(date +%s)
  action > "$last_file" 2>/dev/null || true
  say $(( (now - start) / unit )) "$(files)" $(( (now - last_change) / unit )) "$2"
  unstream
  if [ -n "${DEVOS_USAGE_STAGE:-}" ] && [ -f scripts/devos/usage.mjs ]; then
    node scripts/devos/usage.mjs record --stage "$DEVOS_USAGE_STAGE" --command "$usage_command" --model "$usage_model" \
      --out "$out" --code "$1" --seconds "$(( now - start ))" || true
  fi
  exit "$1"
}

say 0 "$(files)" 0
while kill -0 "$pid" 2>/dev/null; do
  # E93 (PR-115): the wait ends as soon as the command does, so a run that has ended is not held for the rest of a tick.
  waited=0
  while [ "$waited" -lt "$tick" ] && kill -0 "$pid" 2>/dev/null; do sleep 1; waited=$(( waited + 1 )); done
  now=$(date +%s)
  sig="$(git status --porcelain 2>/dev/null | md5sum)|$(git diff 2>/dev/null | md5sum)|$(stat -c %s "$out" "$err" 2>/dev/null | tr '\n' ' ')"
  if [ "$sig" != "$last_sig" ]; then last_sig=$sig; last_change=$now; fi
  c=$(cpu); if [ "${c:-0}" -ge $(( last_cpu + cpu_active )) ]; then last_change=$now; fi; last_cpu=${c:-0}
  action > "$last_file" 2>/dev/null || true
  idle=$(( (now - last_change) / unit ))

  if [ $(( now - last_report )) -ge "$report_every" ]; then
    say $(( (now - start) / unit )) "$(files)" "$idle"; last_report=$now
  fi
  if [ $(( now - start )) -ge $(( budget * unit )) ]; then
    echo "devos-watchdog: stopped after the ${budget}-minute ${DEVOS_PROGRESS_STAGE:-${DEVOS_USAGE_STAGE:-builder}} budget" >> "$err"
    stop; finish 124 "⏱️ **time slice used up while working** — the work is saved on the branch; the next slice continues it"
  fi
  # A lost connection that is still the CLI's last word, with nothing changing: restartable.
  last_line=$(grep -v '^[[:space:]]*$' "$err" 2>/dev/null | tail -n 1)
  if printf '%s' "$last_line" | grep -qiE 'connection lost|reconnecting|retry attempt' \
     && [ $(( now - last_change )) -ge $(( stall * unit )) ]; then
    echo "devos-stall: the CLI lost its connection and made no progress for ${stall} minutes" >> "$err"
    stop; finish 125 "🔌 **lost its connection to Cursor** — stopped after ${stall} quiet minutes"
  fi
  # Nothing at all changed for a long time: stuck, whatever the reason.
  if [ $(( now - last_change )) -ge $(( idle_stop * unit )) ]; then
    act=$(action); echo "devos-stuck: nothing changed in the tree, the CLI output or the CPU use for ${idle_stop} minutes${act:+ (last action: $act)}" >> "$err"
    stop; finish 126 "🔴 **stuck** — nothing changed for ${idle_stop} min; the run was stopped${act:+ while it was $act}"
  fi
done
wait "$pid"; code=$?
kill -TERM -- "-$pid" 2>/dev/null
finish "$code" "✅ **builder finished** (exit $code) — next: checks and review"
