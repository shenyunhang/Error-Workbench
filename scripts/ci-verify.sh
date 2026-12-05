#!/usr/bin/env bash
#
# 代码校验：类型检查、Lint、单元测试。对应原 .github/workflows/verify.yml 里的几步。
#
# 收敛成脚本而不是写在流水线 YAML 里，原因和 ci-build-release.sh 一样：Gitee Go 的
# commands 列表里每条命令是否共享同一个 shell 进程没有保证，而 ensure-node.sh 改的是
# PATH，必须和后续命令在同一个 shell 里才生效。整体放进一个脚本最稳妥，顺带让本地
# 也能用同一条命令复现 CI 的校验结果。
set -euo pipefail

# Gitee Go 的构建机在 shell 初始化阶段会报 `getcwd: cannot access parent
# directories`，说明进入脚本时的工作目录未必可用。所以一律从脚本自身位置反推仓库
# 根，不依赖调用方的 cwd；下面这几行诊断信息在构建失败时能立刻区分「环境问题」
# 和「代码问题」，值得占几行日志。
REPOSITORY_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPOSITORY_ROOT"

# shellcheck source=scripts/ci-diagnostics.sh
. "${REPOSITORY_ROOT}/scripts/ci-diagnostics.sh"
error_workbench_report_environment
error_workbench_assert_checkout

# shellcheck source=scripts/ensure-node.sh
. "${REPOSITORY_ROOT}/scripts/ensure-node.sh"
error_workbench_ensure_node

echo "==> 安装依赖"
npm ci

echo "==> 类型检查"
npm run typecheck

echo "==> Lint"
npm run lint

echo "==> 单元测试"
# --runInBand：构建机只给 2 核，并行 worker 抢不到资源反而更慢，还容易被 OOM 杀掉。
npm test -- --runInBand
