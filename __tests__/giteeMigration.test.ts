import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * 仓库从 GitHub 迁到 Gitee 之后，残留一处 api.github.com 就会让自更新静默失效：
 * 请求打到一个已经不再发布新版的仓库，用户只会看到「当前已是最新版本」。
 * 这几条断言把迁移结果钉死在构建期，而不是等真机复核时才发现。
 */
const repositoryRoot = join(__dirname, '..');

function read(relativePath: string): string {
  return readFileSync(join(repositoryRoot, relativePath), 'utf8');
}

describe('Gitee 迁移', () => {
  test('自更新客户端只打 Gitee 开放 API', () => {
    const source = read('src/feature/update/releaseClient.ts');
    expect(source).toContain("'https://gitee.com/api/v5'");
    expect(source).not.toContain('api.github.com');
    // 只看实际代码，不看注释：注释里为了讲清差异会提到这些 GitHub 专有名字。
    expect(source).not.toMatch(/'X-GitHub-Api-Version':/);
    expect(source).not.toContain('vnd.github');
  });

  test('发布时间读 Gitee 的 created_at，而不是 GitHub 的 published_at', () => {
    const source = read('src/feature/update/releaseClient.ts');
    expect(source).toContain('payload.created_at');
    expect(source).not.toContain('payload.published_at');
    expect(source).not.toMatch(/published_at\?:/);
  });

  test('默认仓库指向 Gitee 账号 shenyunhang01', () => {
    const source = read('src/feature/settings/providerSettings.ts');
    expect(source).toContain("export const DEFAULT_GITEE_OWNER = 'shenyunhang01'");
    expect(source).toContain("export const DEFAULT_GITEE_REPOSITORY = 'Error-Workbench'");
  });

  test('仓库设置用新键，不会把 GitHub 账号带到 Gitee 上', () => {
    const source = read('src/feature/settings/providerSettings.ts');
    expect(source).toContain("'gitee_repository_owner'");
    expect(source).toContain("'gitee_repository_name'");
    expect(source).not.toContain("getSetting('github_repository_owner')");
    expect(source).not.toContain("setSetting('github_repository_owner'");
  });

  test('发版脚本与流水线齐备', () => {
    expect(() => read('.github/workflows/release-android.yml')).not.toThrow();
    expect(() => read('.github/workflows/verify.yml')).not.toThrow();
    expect(() => read('scripts/ci-build-release.sh')).not.toThrow();
    expect(() => read('scripts/ci-verify.sh')).not.toThrow();
    expect(() => read('scripts/ensure-node.sh')).not.toThrow();
    expect(() => read('scripts/check-release-asset-size.sh')).not.toThrow();
    expect(() => read('scripts/publish_gitee_release.py')).not.toThrow();
    // Gitee Go 的流水线已撤掉，构建回到 GitHub Actions。
    expect(() => read('.workflow/release-android.yml')).toThrow();
  });

  /**
   * 构建在 GitHub、分发在 Gitee。这个组合容易被改回「顺手发 GitHub Release」，
   * 而 GitHub Release 的下载会 302 到 release-assets.githubusercontent.com，
   * 该域名在国内被阻断，App 内自更新走系统 DownloadManager 必然下载失败。
   */
  test('发版流水线把产物发到 Gitee，而不是 GitHub Release', () => {
    const workflow = read('.github/workflows/release-android.yml');
    expect(workflow).toContain('scripts/publish_gitee_release.py');
    expect(workflow).toContain('GITEE_ACCESS_TOKEN');
    expect(workflow).not.toContain('softprops/action-gh-release');
  });

  test('发版流水线取完整历史，否则版本号与版本名都会算错', () => {
    const workflow = read('.github/workflows/release-android.yml');
    // versionCode 取提交数、版本名靠 tag 推断，浅克隆两样都拿不到。
    expect(workflow).toContain('fetch-depth: 0');
  });

  test('版本名不依赖并不存在的 tag 环境变量', () => {
    const buildScript = read('scripts/ci-build-release.sh');
    // Gitee Go 的系统级参数只有 GITEE_BRANCH / GITEE_COMMIT / GITEE_COMMIT_MESSAGE 等，
    // 没有「当前 tag」。曾经误用过一个凭空捏造的 GITEE_PIPELINE_TAG。
    expect(buildScript).not.toContain('GITEE_PIPELINE_TAG');
    expect(buildScript).toContain('git tag --points-at HEAD');
    expect(read('scripts/publish_gitee_release.py')).toContain('--points-at');
  });

  test('CI 脚本自带 Node 自举，不依赖构建机自带的版本', () => {
    // 构建逻辑要能在 GitHub Actions 以外的平台复用，不能假定 runner 预装了 Node 22。
    const ensureNode = read('scripts/ensure-node.sh');
    expect(ensureNode).toContain('error_workbench_ensure_node');
    expect(ensureNode).toContain('ERROR_WORKBENCH_NODE_MAJOR_MINIMUM=22');
    for (const script of ['scripts/ci-build-release.sh', 'scripts/ci-verify.sh']) {
      expect(read(script)).toContain('error_workbench_ensure_node');
    }
  });

  /**
   * v0.8.5 的 APK 有 114.3 MiB，其中 lib/ 下的 native 库占 105.7 MiB——四个 ABI
   * 各带一套 Hermes / op-sqlite / Nitro / quick-crypto 的 C++ 库。Gitee 的单个
   * 附件上限是 100MB，这个包传不上去，整条发布链在最后一步是断的。
   */
  test('只构建 arm64-v8a，APK 才能落在 Gitee 的附件上限内', () => {
    const properties = read('android/gradle.properties');
    expect(properties).toMatch(/^reactNativeArchitectures=arm64-v8a\s*$/m);
    // x86 / x86_64 只有模拟器用得上，混进发布包会直接把体积顶过上限。
    expect(properties).not.toMatch(/^reactNativeArchitectures=.*x86/m);
  });

  test('上传前有一道体积闸门，按 Gitee 的 100MB 上限拦截', () => {
    const guard = read('scripts/check-release-asset-size.sh');
    expect(guard).toContain('100 * 1000 * 1000');
    // 闸门要挂在发布之前，否则等 API 报错才发现就晚了。
    const workflow = read('.github/workflows/release-android.yml');
    const guardAt = workflow.indexOf('check-release-asset-size.sh');
    const publishAt = workflow.indexOf('publish_gitee_release.py');
    expect(guardAt).toBeGreaterThan(-1);
    expect(guardAt).toBeLessThan(publishAt);
  });

  test('发版脚本产出的三件资产与客户端的匹配规则一致', () => {
    const buildScript = read('scripts/ci-build-release.sh');
    // 客户端按 version.json 里的 apkFileName 精确找 APK，命名规则必须对齐。
    expect(buildScript).toContain('error-workbench-${ERROR_WORKBENCH_VERSION_NAME}.apk');
    expect(buildScript).toContain('"apkFileName"');
    expect(buildScript).toContain('sha256sum');

    const publishScript = read('scripts/publish_gitee_release.py');
    expect(publishScript).toContain('attach_files');
    // 令牌只允许从环境变量读，命令行参数会进程列表和 CI 日志里可见。
    expect(publishScript).toContain('GITEE_ACCESS_TOKEN');
  });
});
