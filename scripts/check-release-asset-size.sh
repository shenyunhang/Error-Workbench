#!/usr/bin/env bash
#
# 发布前检查资产体积是否满足 Gitee 的限制。
#
# 这道检查是补课补出来的：v0.8.5 的 APK 有 114.3 MiB，而 Gitee 的单个附件上限是
# 100MB，迁站时没核对这条，整条发布链在最后一步是断的。体积超标时 API 只会回一个
# 不好读的错误，不如在上传前直接说清楚。
#
# Gitee 官方限制（help.gitee.com/repository/release/intro）：
#   单个附件 100MB（GVP 项目 200MB）
#   每个仓库总附件 1GB（推荐项目 5GB；GVP 20GB），含仓库附件与发行版附件
set -euo pipefail

# 按十进制 MB 计，和 Gitee 文档的口径一致，留一点余量避免卡在边界上。
MAXIMUM_ASSET_BYTES=$((100 * 1000 * 1000))

REPOSITORY_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPOSITORY_ROOT"

if [ ! -f version.json ]; then
  echo "找不到 version.json，请先执行 scripts/ci-build-release.sh" >&2
  exit 1
fi

exit_code=0
for asset in error-workbench-*.apk error-workbench-*.apk.sha256 version.json; do
  [ -f "$asset" ] || continue
  size="$(wc -c < "$asset" | tr -d ' ')"
  readable="$(awk -v b="$size" 'BEGIN { printf "%.1f MiB", b/1024/1024 }')"
  if [ "$size" -gt "$MAXIMUM_ASSET_BYTES" ]; then
    echo "超标: ${asset} 为 ${readable}，超过 Gitee 单附件 100MB 上限" >&2
    echo "      APK 体积的 90% 以上是 lib/ 下的 native 库，检查 android/gradle.properties" >&2
    echo "      里的 reactNativeArchitectures 是否又带上了 x86 / x86_64。" >&2
    exit_code=1
  else
    echo "通过: ${asset} 为 ${readable}"
  fi
done

exit "$exit_code"
