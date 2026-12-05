#!/usr/bin/env bash
#
# 构建机环境自述。被 source 使用，不要直接执行。
#
# 存在的理由：Gitee Go 的构建日志里，失败原因常常被淹没在插件自检输出里，而且
# shell 初始化阶段就会打印 `getcwd: cannot access parent directories`，很容易把
# 环境问题误判成代码问题。开头先把关键事实摊开，排查时少跑一轮构建。

# 打印构建机的关键信息。每一项都做了兜底，取不到就显示「无」或「未知」，
# 绝不因为诊断本身失败而中断构建。
error_workbench_report_environment() {
  echo "==> 构建环境"
  echo "仓库根: $(pwd)"
  echo "当前用户: $(id -un 2> /dev/null || echo 未知)  HOME=${HOME:-未设置}"
  echo "系统: $(uname -srm 2> /dev/null || echo 未知)"
  echo "CPU 核数: $(nproc 2> /dev/null || echo 未知)"
  echo "可用内存: $(awk '/MemAvailable/ {printf "%.1f GiB", $2/1024/1024}' /proc/meminfo 2> /dev/null || echo 未知)"
  echo "磁盘: $(df -h . 2> /dev/null | awk 'NR==2 {print $4" 可用"}' || echo 未知)"
  echo "预装 node: $(command -v node > /dev/null 2>&1 && node -v || echo 无)"
  echo "预装 npm: $(command -v npm > /dev/null 2>&1 && npm -v || echo 无)"
  echo "预装 java: $(command -v java > /dev/null 2>&1 && java -version 2>&1 | head -n 1 || echo 无)"
  echo "下载工具: curl=$(command -v curl > /dev/null 2>&1 && echo 有 || echo 无) wget=$(command -v wget > /dev/null 2>&1 && echo 有 || echo 无)"
  echo "ANDROID_HOME=${ANDROID_HOME:-未设置}  ANDROID_SDK_ROOT=${ANDROID_SDK_ROOT:-未设置}"
}

# 确认代码确实检出完整。检出不全时后面的报错会很难懂，不如在这里直接说清楚。
error_workbench_assert_checkout() {
  missing=""
  for required in package.json package-lock.json android/gradlew; do
    [ -e "$required" ] || missing="${missing} ${required}"
  done
  if [ -n "$missing" ]; then
    echo "代码检出不完整，缺少:${missing}" >&2
    echo "当前目录内容:" >&2
    ls -la >&2
    return 1
  fi
  echo "代码检出完整"
}
