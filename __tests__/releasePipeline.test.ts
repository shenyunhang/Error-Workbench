import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * 发版链路只有一条：GitHub Actions 构建，产物上传到 Gitee Release，App 从 Gitee 下载。
 *
 * 这条链有两处一改就静默失效、真机上却看不出原因的地方，所以钉在构建期：
 * 一是客户端残留 api.github.com——请求打到一个不再发新版的仓库，用户只会看到
 * 「当前已是最新版本」；二是产物被改回发 GitHub Release——其下载会 302 到
 * release-assets.githubusercontent.com，该域名在国内被阻断，App 内自更新走系统
 * DownloadManager、不经任何代理，必然下载失败。
 */
const repositoryRoot = join(__dirname, '..');

function read(relativePath: string): string {
  return readFileSync(join(repositoryRoot, relativePath), 'utf8');
}

describe('发版链路', () => {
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

  test('仓库设置用 gitee_ 键，不会把 GitHub 账号带过去', () => {
    const source = read('src/feature/settings/providerSettings.ts');
    expect(source).toContain("'gitee_repository_owner'");
    expect(source).toContain("'gitee_repository_name'");
    expect(source).not.toContain("getSetting('github_repository_owner')");
    expect(source).not.toContain("setSetting('github_repository_owner'");
  });

  /**
   * 脚本只剩「构建 → 闸门 → 上传」三支。曾经为了适配 Gitee Go 那套黑盒构建环境
   * 加过 ensure-node.sh（自举 Node）与 ci-diagnostics.sh（打印环境自述），
   * 现在只在 GitHub Actions 上构建，setup-node 已保证 Node 22，两者都成了死代码。
   */
  test('发版链路只保留三支脚本，没有残留引用', () => {
    expect(() => read('.github/workflows/release-android.yml')).not.toThrow();
    expect(() => read('.github/workflows/verify.yml')).not.toThrow();
    expect(() => read('scripts/ci-build-release.sh')).not.toThrow();
    expect(() => read('scripts/check-release-asset-size.sh')).not.toThrow();
    expect(() => read('scripts/publish_gitee_release.py')).not.toThrow();

    expect(() => read('scripts/ensure-node.sh')).toThrow();
    expect(() => read('scripts/ci-diagnostics.sh')).toThrow();
    expect(() => read('scripts/ci-verify.sh')).toThrow();
    // Gitee Go 的流水线目录已撤掉。
    expect(() => read('.workflow/release-android.yml')).toThrow();

    // 被 source 的脚本删掉后，引用方忘了摘会让整个构建在第一行就挂掉。
    const buildScript = read('scripts/ci-build-release.sh');
    expect(buildScript).not.toContain('ensure-node.sh');
    expect(buildScript).not.toContain('ci-diagnostics.sh');
  });

  test('产物发到 Gitee，而不是 GitHub Release', () => {
    const workflow = read('.github/workflows/release-android.yml');
    expect(workflow).toContain('scripts/publish_gitee_release.py');
    expect(workflow).toContain('GITEE_ACCESS_TOKEN');
    expect(workflow).not.toContain('softprops/action-gh-release');
  });

  test('checkout 取完整历史，否则版本号与版本名都会算错', () => {
    const workflow = read('.github/workflows/release-android.yml');
    // versionCode 取提交数、版本名靠 tag 推断，浅克隆两样都拿不到。
    expect(workflow).toContain('fetch-depth: 0');
  });

  test('版本名从指向 HEAD 的 tag 推断，构建与发布两侧规则一致', () => {
    expect(read('scripts/ci-build-release.sh')).toContain('git tag --points-at HEAD');
    expect(read('scripts/publish_gitee_release.py')).toContain('--points-at');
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

  /**
   * 客户端先找 version.json、再按其中的 apkFileName 找 APK，所以 version.json
   * 等价于「这个 Release 已就绪」的标志位，必须最后传。v0.8.6 首发时按
   * version.json → APK → sha256 的顺序上传，几十 MB 的 APK 跨境传输期间，
   * Gitee 上就挂着一个缺 APK 的 Release。
   */
  test('version.json 最后上传，避免暴露半成品 Release', () => {
    const publishScript = read('scripts/publish_gitee_release.py');
    const assetsLine = publishScript.match(/^\s*assets = \[.*\]$/m)?.[0] ?? '';
    expect(assetsLine).toContain('apk_path');
    expect(assetsLine.indexOf('metadata_path')).toBeGreaterThan(
      assetsLine.indexOf('checksum_path'),
    );
  });

  test('三件资产的命名与客户端的匹配规则一致', () => {
    const buildScript = read('scripts/ci-build-release.sh');
    // 客户端按 version.json 里的 apkFileName 精确找 APK，命名规则必须对齐。
    expect(buildScript).toContain('error-workbench-${ERROR_WORKBENCH_VERSION_NAME}.apk');
    expect(buildScript).toContain('"apkFileName"');
    expect(buildScript).toContain('sha256sum');

    const publishScript = read('scripts/publish_gitee_release.py');
    expect(publishScript).toContain('attach_files');
    // 令牌只允许从环境变量读，命令行参数在进程列表和 CI 日志里都可见。
    expect(publishScript).toContain('GITEE_ACCESS_TOKEN');
  });
});
