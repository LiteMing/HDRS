#!/usr/bin/env bash
# 扫描 mods/ 生成模组清单。
#
# jar 本身不入库(体积过大且是第三方分发物),只跟踪这份清单,用来记录
# 整合包在每次提交时的模组组成。mods/.connector/ 是 Connector 自动生成
# 的重映射产物,不记录。
#
# 增量:文件大小与上次一致就沿用旧哈希,只对新增/改动的文件重算。
# 需要全量重算时设 MODS_MANIFEST_FULL=1。
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root"

MODS_DIR="mods"
OUT="mods-manifest.tsv"

if [ ! -d "$MODS_DIR" ]; then
    echo "update-mods-manifest: 没有 $MODS_DIR 目录,跳过" >&2
    exit 0
fi

declare -A old_size old_hash
if [ -f "$OUT" ]; then
    while IFS=$'\t' read -r h s p; do
        case "$h" in '#'*|'') continue ;; esac
        old_size["$p"]="$s"
        old_hash["$p"]="$h"
    done < "$OUT"
fi

tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT

count=0
total=0
rehashed=0

# find -printf 一次给出大小和路径:每个文件单独 fork 一次 stat 在 MSYS 上
# 要几秒,这里必须避开。
while IFS=$'\t' read -r -d '' sz f; do
    if [ "${MODS_MANIFEST_FULL:-0}" != "1" ] && [ "${old_size[$f]:-}" = "$sz" ]; then
        h="${old_hash[$f]}"
    else
        h="$(sha256sum "$f" | cut -d' ' -f1)"
        rehashed=$((rehashed + 1))
    fi
    printf '%s\t%s\t%s\n' "$h" "$sz" "$f" >> "$tmp"
    count=$((count + 1))
    total=$((total + sz))
done < <(find "$MODS_DIR" -type f \
    -not -path "$MODS_DIR/.connector/*" \
    \( -name '*.jar' -o -name '*.jar1' -o -name '*.disabled' \) \
    -printf '%s\t%p\0' | sort -z -t"$(printf '\t')" -k2)

{
    echo "# 模组清单 — 由 tools/update-mods-manifest.sh 自动生成,请勿手改"
    echo "#"
    echo "# jar 不入库,此清单记录整合包在本次提交时的模组组成。"
    echo "# mods/.connector/ 为 Connector 自动生成的重映射产物,不记录。"
    awk -v n="$count" -v t="$total" 'BEGIN { printf "# 共 %d 个文件 / %.1f MiB\n", n, t / 1048576 }'
    echo "#"
    echo "# sha256<TAB>字节数<TAB>路径"
    cat "$tmp"
} > "$OUT"

echo "update-mods-manifest: $count 个文件,重算哈希 $rehashed 个 -> $OUT" >&2
