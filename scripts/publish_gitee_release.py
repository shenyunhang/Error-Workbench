#!/usr/bin/env python3
"""把构建好的三件资产发布成一个 Gitee Release。

GitHub Actions 里这一步是 softprops/action-gh-release 一行搞定的；Gitee 没有
等价插件，只能直接调开放 API：先 POST 建 Release，再逐个 POST 附件。

App 的自更新（src/feature/update/releaseClient.ts）按文件名精确匹配 assets，
所以三件资产缺一不可，且文件名必须与 version.json 里的 apkFileName 对得上：
    error-workbench-<版本名>.apk
    error-workbench-<版本名>.apk.sha256
    version.json

令牌从环境变量 GITEE_ACCESS_TOKEN 读取，不接受命令行传入——命令行参数会出现在
进程列表和 CI 日志里。

tag 名可以省略。GitHub Actions 里由 workflow 传 GITHUB_REF_NAME 进来，是显式的；
省略时则用 `git tag --points-at HEAD` 自己找，规则与 scripts/ci-build-release.sh
推断版本名时保持一致，这样在本地手工补发或换到别的 CI 上都不用改脚本。

用法：
    GITEE_ACCESS_TOKEN=xxx python3 scripts/publish_gitee_release.py
    GITEE_ACCESS_TOKEN=xxx python3 scripts/publish_gitee_release.py v0.8.6
"""

from __future__ import annotations

import json
import mimetypes
import os
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

GITEE_API_BASE_URL = "https://gitee.com/api/v5"
DEFAULT_OWNER = "shenyunhang01"
DEFAULT_REPOSITORY = "Error-Workbench"
RELEASE_METADATA_ASSET_NAME = "version.json"


def post_form(url: str, fields: dict[str, str]) -> dict:
    """提交 application/x-www-form-urlencoded 表单。"""
    data = urllib.parse.urlencode(fields).encode("utf-8")
    request = urllib.request.Request(url, data=data, method="POST")
    request.add_header("Content-Type", "application/x-www-form-urlencoded")
    with urllib.request.urlopen(request, timeout=120) as response:
        return json.loads(response.read().decode("utf-8"))


def post_file(url: str, fields: dict[str, str], file_path: Path) -> dict:
    """提交 multipart/form-data，用于上传 Release 附件。

    标准库没有 multipart 编码器，这里手写。APK 有几十 MB，一次性读进内存即可，
    构建机上不值得为此引入 requests 依赖。
    """
    boundary = f"----error-workbench-{uuid.uuid4().hex}"
    body = bytearray()
    for name, value in fields.items():
        body.extend(f"--{boundary}\r\n".encode("utf-8"))
        body.extend(
            f'Content-Disposition: form-data; name="{name}"\r\n\r\n'.encode("utf-8")
        )
        body.extend(f"{value}\r\n".encode("utf-8"))

    content_type = mimetypes.guess_type(file_path.name)[0] or "application/octet-stream"
    body.extend(f"--{boundary}\r\n".encode("utf-8"))
    body.extend(
        f'Content-Disposition: form-data; name="file"; filename="{file_path.name}"\r\n'.encode(
            "utf-8"
        )
    )
    body.extend(f"Content-Type: {content_type}\r\n\r\n".encode("utf-8"))
    body.extend(file_path.read_bytes())
    body.extend(f"\r\n--{boundary}--\r\n".encode("utf-8"))

    request = urllib.request.Request(url, data=bytes(body), method="POST")
    request.add_header("Content-Type", f"multipart/form-data; boundary={boundary}")
    with urllib.request.urlopen(request, timeout=600) as response:
        return json.loads(response.read().decode("utf-8"))


def describe_http_error(error: urllib.error.HTTPError) -> str:
    try:
        detail = error.read().decode("utf-8", "replace")
    except Exception:  # noqa: BLE001 - 读不出响应体时也要保留状态码
        detail = ""
    return f"HTTP {error.code} {error.reason} {detail}".strip()


def resolve_tag_from_git(repository_root: Path) -> str:
    """找出指向 HEAD 的 v* tag。

    与 scripts/ci-build-release.sh 用的是同一条规则：一个提交上可能打了多个 tag，
    只认 v 开头的，按版本号排序取最后一个。
    """
    try:
        completed = subprocess.run(
            ["git", "tag", "--points-at", "HEAD", "--sort=version:refname"],
            cwd=repository_root,
            capture_output=True,
            text=True,
            check=True,
        )
    except (OSError, subprocess.CalledProcessError):
        return ""
    candidates = [
        line.strip()
        for line in completed.stdout.splitlines()
        if line.strip().startswith("v")
    ]
    return candidates[-1] if candidates else ""


def main() -> int:
    if len(sys.argv) > 2:
        print(f"用法: {sys.argv[0]} [tag 名，例如 v0.8.6]", file=sys.stderr)
        return 2

    repository_root = Path(__file__).resolve().parent.parent
    if len(sys.argv) == 2:
        tag_name = sys.argv[1]
    else:
        tag_name = resolve_tag_from_git(repository_root)
        if not tag_name:
            print(
                "没有给 tag 名，HEAD 上也找不到 v 开头的 tag，无法决定要发布哪个版本",
                file=sys.stderr,
            )
            return 2
        print(f"从 git 推断出 tag {tag_name}")

    token = os.environ.get("GITEE_ACCESS_TOKEN", "").strip()
    if not token:
        print("缺少环境变量 GITEE_ACCESS_TOKEN", file=sys.stderr)
        return 2

    owner = os.environ.get("GITEE_OWNER", DEFAULT_OWNER)
    repository = os.environ.get("GITEE_REPOSITORY", DEFAULT_REPOSITORY)
    target_branch = os.environ.get("GITEE_TARGET_BRANCH", "main")

    metadata_path = repository_root / RELEASE_METADATA_ASSET_NAME
    if not metadata_path.is_file():
        print(f"找不到 {metadata_path}，请先执行 scripts/ci-build-release.sh", file=sys.stderr)
        return 1
    metadata = json.loads(metadata_path.read_text(encoding="utf-8"))

    apk_path = repository_root / metadata["apkFileName"]
    checksum_path = repository_root / f"{metadata['apkFileName']}.sha256"
    # version.json 必须最后传。客户端（src/feature/update/releaseClient.ts）是先找
    # version.json、再按其中的 apkFileName 找 APK，所以它等价于「这个 Release 已就绪」
    # 的标志位。APK 有几十 MB、要从海外 runner 传到国内，耗时远长于另外两件；先传
    # version.json 的话，这段窗口里来检查更新的客户端会看到一个缺 APK 的 Release。
    assets = [apk_path, checksum_path, metadata_path]
    missing = [str(path.name) for path in assets if not path.is_file()]
    if missing:
        print(f"发布资产缺失: {'、'.join(missing)}", file=sys.stderr)
        return 1

    release_body = (
        f"版本 {metadata['versionName']}（versionCode {metadata['versionCode']}）\n\n"
        f"APK sha256: {metadata['sha256']}"
    )

    create_url = f"{GITEE_API_BASE_URL}/repos/{owner}/{repository}/releases"
    try:
        release = post_form(
            create_url,
            {
                "access_token": token,
                "tag_name": tag_name,
                "name": tag_name,
                "body": release_body,
                "target_commitish": target_branch,
                "prerelease": "false",
            },
        )
    except urllib.error.HTTPError as error:
        print(f"创建 Release 失败: {describe_http_error(error)}", file=sys.stderr)
        return 1

    release_id = release["id"]
    print(f"已创建 Release {tag_name}，id={release_id}")

    attach_url = (
        f"{GITEE_API_BASE_URL}/repos/{owner}/{repository}"
        f"/releases/{release_id}/attach_files"
    )
    for asset in assets:
        size_in_mib = asset.stat().st_size / 1024 / 1024
        print(f"上传 {asset.name}（{size_in_mib:.1f} MiB）…")
        try:
            uploaded = post_file(attach_url, {"access_token": token}, asset)
        except urllib.error.HTTPError as error:
            print(f"上传 {asset.name} 失败: {describe_http_error(error)}", file=sys.stderr)
            return 1
        print(f"  {uploaded.get('browser_download_url', '(无下载地址)')}")

    print(f"发布完成: https://gitee.com/{owner}/{repository}/releases/{tag_name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
