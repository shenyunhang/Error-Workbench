#!/usr/bin/env bash
#
# 确保 PATH 上有一个满足 package.json engines 的 Node（>= 22.11.0）。
# 这个文件是给 source 用的，不要直接执行——直接执行的话 PATH 改动不会留在调用方。
#
# 为什么需要它：
#   Gitee Go 的 build@android 插件只给 jdkVersion / gradleVersion /
#   buildToolsVersion / ndkVersion 四个版本参数，没有 nodeVersion；而内置的
#   build@nodejs 插件最高只到 Node 15.12.0。React Native 0.88 的 settings.gradle
#   要调 node 跑 autolinking，打 JS bundle 也要 node，所以构建机上自带什么版本
#   不能假设，只能自己探测并按需装一份。
#
# 可用环境变量覆盖：
#   ERROR_WORKBENCH_NODE_VERSION   要安装的版本，默认 v22.11.0（Node 22 转 LTS 的版本）

ERROR_WORKBENCH_NODE_VERSION="${ERROR_WORKBENCH_NODE_VERSION:-v22.11.0}"
ERROR_WORKBENCH_NODE_MAJOR_MINIMUM=22

# 取当前 node 的主版本号；没装 node 时输出空串而不是报错。
error_workbench_node_major() {
  node -v 2>/dev/null | sed -n 's/^v\([0-9]\{1,\}\)\..*/\1/p'
}

# curl 与 wget 哪个在就用哪个，构建镜像不保证两个都有。
error_workbench_download() {
  url="$1"
  output="$2"
  if command -v curl > /dev/null 2>&1; then
    curl -fsSL --retry 3 --connect-timeout 20 "$url" -o "$output" && return 0
  fi
  if command -v wget > /dev/null 2>&1; then
    wget -q -T 20 -t 3 -O "$output" "$url" && return 0
  fi
  return 1
}

error_workbench_ensure_node() {
  current_major="$(error_workbench_node_major)"
  if [ -n "$current_major" ] && [ "$current_major" -ge "$ERROR_WORKBENCH_NODE_MAJOR_MINIMUM" ]; then
    echo "构建机自带 node $(node -v)，满足 >= ${ERROR_WORKBENCH_NODE_MAJOR_MINIMUM}，不再安装"
    return 0
  fi

  echo "构建机 node 主版本为 ${current_major:-（未安装）}，低于 ${ERROR_WORKBENCH_NODE_MAJOR_MINIMUM}，开始安装 ${ERROR_WORKBENCH_NODE_VERSION}"
  archive="node-${ERROR_WORKBENCH_NODE_VERSION}-linux-x64.tar.gz"
  archive_path="/tmp/${archive}"
  install_root="${HOME}/.local/node"
  rm -rf "$install_root"
  mkdir -p "$install_root"

  # 构建机在国内，npmmirror 比官方源快很多；官方源留作兜底。
  downloaded=0
  for url in \
    "https://cdn.npmmirror.com/binaries/node/${ERROR_WORKBENCH_NODE_VERSION}/${archive}" \
    "https://nodejs.org/dist/${ERROR_WORKBENCH_NODE_VERSION}/${archive}"; do
    echo "尝试下载 ${url}"
    if error_workbench_download "$url" "$archive_path"; then
      downloaded=1
      break
    fi
    echo "下载失败，换下一个源"
  done

  if [ "$downloaded" -ne 1 ] || [ ! -s "$archive_path" ]; then
    echo "Node 安装包下载失败，无法继续" >&2
    return 1
  fi

  tar -xzf "$archive_path" -C "$install_root" --strip-components=1
  rm -f "$archive_path"
  PATH="${install_root}/bin:${PATH}"
  export PATH
  hash -r 2> /dev/null || true
  echo "已启用 node $(node -v) / npm $(npm -v)"
}
