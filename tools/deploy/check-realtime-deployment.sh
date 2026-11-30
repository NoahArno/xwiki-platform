#!/usr/bin/env bash
#
# check-realtime-deployment.sh —— 核对一套 XWiki 部署里的实时协作运行时 jar 是否与
# "验证过的那套"（realtime-jars.manifest.tsv）一致，并检查常见的类加载器拆包问题。
#
# 用法：
#   ./check-realtime-deployment.sh --lib /path/to/tomcat/webapps/xwiki/WEB-INF/lib
#   ./check-realtime-deployment.sh --lib ... --ext /path/to/xwiki/data/extension/repository
#
# 退出码：0 = 全部通过；1 = 有缺失/不一致/重复/类缺失。
#
# 依赖：bash、unzip、shasum(macOS) 或 sha256sum(Linux)。
#
set -uo pipefail

SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
MANIFEST="$SCRIPT_DIR/realtime-jars.manifest.tsv"
LIB=""
EXT=""
STRICT_SIZE=1

usage() {
  sed -n '3,14p' "$0" | sed 's/^# \{0,1\}//'
  exit 1
}

while [ $# -gt 0 ]; do
  case "$1" in
    --lib) LIB=${2:-}; shift 2 ;;
    --ext) EXT=${2:-}; shift 2 ;;
    --manifest) MANIFEST=${2:-}; shift 2 ;;
    -h|--help) usage ;;
    *) echo "Unknown option: $1" >&2; usage ;;
  esac
done

[ -n "$LIB" ] || usage
[ -d "$LIB" ] || { echo "ERROR: lib directory not found: $LIB" >&2; exit 1; }
[ -f "$MANIFEST" ] || { echo "ERROR: manifest not found: $MANIFEST" >&2; exit 1; }

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d' ' -f1
  else
    shasum -a 256 "$1" | cut -d' ' -f1
  fi
}

size_of() {
  if stat -f %z "$1" >/dev/null 2>&1; then
    stat -f %z "$1"
  else
    stat -c %s "$1"
  fi
}

base_name() {
  # chainpad-webjar-5.3.0.jar -> chainpad-webjar
  echo "$1" | sed -E 's/-[0-9]+(\.[0-9]+)+(-[A-Za-z0-9.]+)?\.jar$//'
}

# 注意：不要用 unzip ... | grep -q，grep -q 提前退出会让 unzip 收到 SIGPIPE，
# 在 set -o pipefail 下整个管道返回 141（假失败）。这里用命令替换读全量输出。
jar_contains() {
  local listing
  listing=$(unzip -l "$1" 2>/dev/null) || return 1
  [[ "$listing" == *"$2"* ]]
}

jar_text_contains() {
  local content
  content=$(unzip -p "$1" "$2" 2>/dev/null) || return 1
  [[ "$content" == *"$3"* ]]
}

FAILED=0
ok()   { printf '  [ OK ] %s\n' "$1"; }
fail() { printf '  [FAIL] %s\n' "$1"; FAILED=1; }
warn() { printf '  [WARN] %s\n' "$1"; }

echo "== 1/4 清单逐项核对（${MANIFEST}）=="
while IFS=$'\t' read -r expected_sha expected_size name note; do
  case "$expected_sha" in ''|'#'*) continue ;; esac
  path="$LIB/$name"
  if [ ! -f "$path" ]; then
    fail "缺失: $name （${note}）"
    continue
  fi
  actual_size=$(size_of "$path")
  actual_sha=$(sha256 "$path")
  if [ "$actual_sha" = "$expected_sha" ]; then
    ok "$name (sha256/size 一致)"
  elif [ "$STRICT_SIZE" = 1 ] && [ "$actual_size" != "$expected_size" ]; then
    fail "不一致: $name （size 期望 ${expected_size}，实际 ${actual_size}）"
  else
    fail "不一致: $name （sha256 不同；size ${actual_size}）"
  fi
done < "$MANIFEST"

echo
echo "== 2/4 重复版本检查（同一 artifact 只应有一个版本）=="
DUP_FAILED=0
while IFS=$'\t' read -r expected_sha expected_size name note; do
  case "$expected_sha" in ''|'#'*) continue ;; esac
  base=$(base_name "$name")
  # shellcheck disable=SC2086
  matches=$(cd "$LIB" && ls ${base}-*.jar 2>/dev/null | wc -l | tr -d ' ')
  if [ "$matches" -gt 1 ]; then
    fail "重复: ${base} 有 ${matches} 个 jar —— $(cd "$LIB" && ls ${base}-*.jar | tr '\n' ' ')"
    DUP_FAILED=1
  fi
done < "$MANIFEST"
[ "$DUP_FAILED" = 0 ] && ok "没有重复版本"

echo
echo "== 3/4 关键类/特性检查（确认版本内容与清单一致）=="
COMMONS=$(cd "$LIB" && ls xwiki-commons-netflux-*.jar 2>/dev/null | head -1)
if [ -n "$COMMONS" ] && jar_contains "$LIB/$COMMONS" 'org/xwiki/netflux/internal/AbstractBot.class'; then
  ok "$COMMONS 含 AbstractBot.class"
else
  fail "xwiki-commons-netflux-*.jar 缺少 org/xwiki/netflux/internal/AbstractBot.class"
fi

NETFLUX_API=$(cd "$LIB" && ls xwiki-platform-netflux-api-*.jar 2>/dev/null | head -1)
if [ -n "$NETFLUX_API" ] && jar_contains "$LIB/$NETFLUX_API" 'org/xwiki/netflux/internal/EntityChannelScriptAuthorBot.class'; then
  ok "$NETFLUX_API 含 EntityChannelScriptAuthorBot.class"
else
  fail "xwiki-platform-netflux-api-*.jar 缺少 EntityChannelScriptAuthorBot.class"
fi

WYSIWYG=$(cd "$LIB" && ls xwiki-platform-realtime-wysiwyg-webjar-*.jar 2>/dev/null | head -1)
if [ -n "$WYSIWYG" ]; then
  entry='META-INF/resources/webjars/xwiki-platform-realtime-wysiwyg-webjar/18.1.0/patches.js'
  if jar_text_contains "$LIB/$WYSIWYG" "$entry" 'tryApplyTextOnlyChange'; then
    ok "$WYSIWYG 含增量文本通道（tryApplyTextOnlyChange）"
  else
    warn "$WYSIWYG 不含增量文本通道（可能是 2026-11-25 之前的构建）"
  fi
else
  fail "缺少 xwiki-platform-realtime-wysiwyg-webjar-*.jar"
fi

echo
echo "== 4/4 扩展仓库里的同族扩展（classloader 拆分风险）=="
if [ -n "$EXT" ] && [ -d "$EXT" ]; then
  found=$(cd "$EXT" && ls -d *realtime* *netflux* *chainpad* 2>/dev/null | sort -u | head -20)
  if [ -n "$found" ]; then
    echo "  以下扩展也存在于 data/extension/repository（由扩展类加载器加载，父加载器看不到）："
    echo "$found" | sed 's/^/    - /'
    echo "  注意：如果 netflux-api 放在 WEB-INF/lib，而 xwiki-commons-netflux 只在这里，启动会报"
    echo "        NoClassDefFoundError: org/xwiki/netflux/internal/AbstractBot（见文档说明）。"
  else
    ok "扩展仓库里没有同族实时协作文档（无需担心拆分）"
  fi
else
  echo "  （未指定 --ext，跳过；建议传入 data/extension/repository 以检查拆分风险）"
fi

echo
echo "== 浏览器端版本探针（强制刷新后在编辑页 console 执行）=="
cat <<'EOF'
  const ed = Object.values(CKEDITOR.instances)[0];
  const rt = ed._realtime.editor;
  ({
    incremental: typeof ed._patchedEditor.tryApplyTextOnlyChange === 'function',   // 11-26 增量通道
    saveRetry: typeof rt._saver._postponeSave === 'function',                     // 11-25 保存重试
    counters: rt._connection.incremental
  });
EOF
echo
if [ "$FAILED" = 0 ]; then
  echo "结果：全部通过 ✅"
else
  echo "结果：发现问题 ❌（按上面的 FAIL 项处理）"
fi
exit "$FAILED"
