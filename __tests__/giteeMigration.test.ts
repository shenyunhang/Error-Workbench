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

  test('发版脚本与流水线齐备，且不再保留 GitHub Actions', () => {
    expect(() => read('.workflow/release-android.yml')).not.toThrow();
    expect(() => read('.workflow/verify.yml')).not.toThrow();
    expect(() => read('scripts/ci-build-release.sh')).not.toThrow();
    expect(() => read('scripts/publish_gitee_release.py')).not.toThrow();
    expect(() => read('.github/workflows/release-android.yml')).toThrow();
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
