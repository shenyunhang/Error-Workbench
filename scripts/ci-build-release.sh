#!/usr/bin/env bash
#
# 在 Linux 构建机上产出一次发版所需的三件资产：
#   error-workbench-<版本名>.apk
#   error-workbench-<版本名>.apk.sha256
#   version.json
#
# 这段逻辑原先写在 .github/workflows/release-android.yml 里。迁到 Gitee 之后，
# Gitee Go 的 build@android 插件只能填一串 commands，没有 GitHub Actions 那种
# 按 step 编排的语法，而且相邻命令是否共享同一个 shell 进程也没有保证（Node 自举
# 要改 PATH，必须和后续命令同进程）。所以把全部步骤收敛进脚本：流水线那边只需要写
# `bash scripts/ci-build-release.sh`。这样流水线配置怎么变都不影响构建过程本身，
# 本地在 Linux 上也能跑出同样的产物。
#
# 可选环境变量：
#   ERROR_WORKBENCH_VERSION_NAME   版本名，不带 v 前缀，例如 0.8.6。
#       缺省时从指向 HEAD 的 v* tag 推断——Gitee Go 的系统级参数里没有「当前 tag」
#       这一项（只有 GITEE_BRANCH / GITEE_COMMIT / GITEE_COMMIT_MESSAGE 等），
#       拿不到环境变量，只能回到 git 自己找。
#   ERROR_WORKBENCH_VERSION_CODE   版本号，缺省时取 git 提交数
#   ERROR_WORKBENCH_KEYSTORE_BASE64 / _KEYSTORE_PASSWORD / _KEY_ALIAS / _KEY_PASSWORD
#       四个都提供时用正式 keystore 签名；否则退回仓库内的 debug.keystore。
#       注意：v0.8.5 及之前的所有线上包都是用 debug.keystore 签的，中途换密钥会
#       导致老用户无法覆盖安装，只能卸载重装。
set -euo pipefail

REPOSITORY_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPOSITORY_ROOT"

# shellcheck source=scripts/ci-diagnostics.sh
. "${REPOSITORY_ROOT}/scripts/ci-diagnostics.sh"
error_workbench_report_environment
error_workbench_assert_checkout

# 浅克隆既少算提交数，也看不到 tag，两件事都要完整历史，所以先补齐再做判断。
if [ "$(git rev-parse --is-shallow-repository)" = "true" ]; then
  git fetch --unshallow
fi
git fetch --tags --force > /dev/null 2>&1 || true

if [ -z "${ERROR_WORKBENCH_VERSION_NAME:-}" ]; then
  # 一个提交上可能打了多个 tag，只认 v 开头的，取排序后的最后一个。
  RELEASE_TAG="$(git tag --points-at HEAD --sort=version:refname | grep '^v' | tail -n 1 || true)"
  if [ -z "$RELEASE_TAG" ]; then
    echo "HEAD 上没有 v 开头的 tag，也没有给 ERROR_WORKBENCH_VERSION_NAME，无法决定版本名" >&2
    exit 1
  fi
  ERROR_WORKBENCH_VERSION_NAME="${RELEASE_TAG#v}"
  echo "从 tag $RELEASE_TAG 推断出版本名 $ERROR_WORKBENCH_VERSION_NAME"
fi

# versionCode 取提交数，保证单调递增。
if [ -z "${ERROR_WORKBENCH_VERSION_CODE:-}" ]; then
  ERROR_WORKBENCH_VERSION_CODE="$(git rev-list --count HEAD)"
fi
export ERROR_WORKBENCH_VERSION_CODE
export ERROR_WORKBENCH_VERSION_NAME

echo "版本名=$ERROR_WORKBENCH_VERSION_NAME  版本号=$ERROR_WORKBENCH_VERSION_CODE"

# shellcheck source=scripts/ensure-node.sh
. "${REPOSITORY_ROOT}/scripts/ensure-node.sh"
error_workbench_ensure_node

echo "==> 安装依赖"
npm ci

# RN 0.88.1 的 libs.versions.toml 固定 compileSdk=37 / build-tools=37.0.0 /
# ndkVersion=27.1.12297006；API 37 平台目前在 SDK 预览通道，包名是 android-37.0。
# Nitro Modules、op-sqlite、quick-crypto 都有 C++ 代码，NDK 必须就位。
# react-native-image-picker 在自身 build.gradle 里硬编码 compileSdkVersion 35，
# 不读根项目 ext，因此还必须显式装 platforms;android-35。
echo "==> 补齐 Android SDK 组件"
SDK_ROOT="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
SDKMANAGER=""
for candidate in \
  "$SDK_ROOT/cmdline-tools/latest/bin/sdkmanager" \
  "$SDK_ROOT/cmdline-tools/bin/sdkmanager" \
  "$SDK_ROOT/tools/bin/sdkmanager"; do
  if [ -x "$candidate" ]; then
    SDKMANAGER="$candidate"
    break
  fi
done
if [ -n "$SDKMANAGER" ]; then
  yes | "$SDKMANAGER" --licenses > /dev/null 2>&1 || true
  "$SDKMANAGER" --channel=3 --install \
    "platforms;android-37.0" \
    "platforms;android-35" \
    "build-tools;37.0.0" \
    "ndk;27.1.12297006" > /dev/null || true
  ls -1 "$SDK_ROOT/platforms" || true
else
  echo "未找到 sdkmanager，交给 Android Gradle Plugin 自动下载缺失组件"
fi

echo "==> 准备签名配置"
if [ -n "${ERROR_WORKBENCH_KEYSTORE_BASE64:-}" ] \
  && [ -n "${ERROR_WORKBENCH_KEYSTORE_PASSWORD:-}" ] \
  && [ -n "${ERROR_WORKBENCH_KEY_ALIAS:-}" ] \
  && [ -n "${ERROR_WORKBENCH_KEY_PASSWORD:-}" ]; then
  printf '%s' "$ERROR_WORKBENCH_KEYSTORE_BASE64" | base64 -d > android/app/release.keystore
  export ERROR_WORKBENCH_KEYSTORE_FILE=release.keystore
  echo "使用正式 release keystore 签名"
else
  export ERROR_WORKBENCH_KEYSTORE_FILE=""
  echo "未提供完整的 release keystore 变量，本次使用仓库内 debug.keystore 签名"
fi

echo "==> 构建签名 APK"
(cd android && bash ./gradlew assembleRelease --no-daemon --stacktrace)

echo "==> 整理发布资产"
SOURCE_APK=android/app/build/outputs/apk/release/app-release.apk
APK_NAME="error-workbench-${ERROR_WORKBENCH_VERSION_NAME}.apk"
cp "$SOURCE_APK" "$APK_NAME"
sha256sum "$APK_NAME" > "${APK_NAME}.sha256"
SHA256="$(cut -d ' ' -f 1 < "${APK_NAME}.sha256")"
printf '{"versionCode":%s,"versionName":"%s","apkFileName":"%s","sha256":"%s"}\n' \
  "$ERROR_WORKBENCH_VERSION_CODE" \
  "$ERROR_WORKBENCH_VERSION_NAME" \
  "$APK_NAME" \
  "$SHA256" > version.json
cat version.json
ls -l "$APK_NAME" "${APK_NAME}.sha256" version.json
