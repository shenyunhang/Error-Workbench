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
    expect(() => read('scripts/ci-verify.sh')).not.toThrow();
    expect(() => read('scripts/ensure-node.sh')).not.toThrow();
    expect(() => read('scripts/publish_gitee_release.py')).not.toThrow();
    expect(() => read('.github/workflows/release-android.yml')).toThrow();
  });

  /**
   * 下面三条钉的是 Gitee Go 平台约束，都是实际报错换来的：
   * 手写的 `- stage:` 嵌套包装加上并不存在的 `build@image`，平台会直接拒绝整份
   * 配置，报「stages[0].steps 配置缺失或格式错误」。
   */
  test.each(['.workflow/release-android.yml', '.workflow/verify.yml'])(
    '%s 用平台真实存在的 step 标识，stage 字段平铺',
    relativePath => {
      const source = read(relativePath);
      expect(source).toContain('- step: build@android');
      // 只看 step 声明，不看注释：注释里要解释清楚为什么不能用 build@image。
      expect(source).not.toContain('- step: build@image');
      // stage 的字段要直接平铺在列表项上，不能再套一层 `- stage:`。
      expect(source).not.toMatch(/^\s*-\s*stage:\s*$/m);
      expect(source).toMatch(/^stages:\n- name: /m);
    },
  );

  test('发版流水线按 v* tag 触发，用的是 tags.include 新语法', () => {
    const source = read('.workflow/release-android.yml');
    expect(source).toMatch(/tags:\s*\n(\s*#.*\n)*\s*include:\s*\n\s*- \^v\.\*/);
    // 旧版 `- matchType: REGEX` 写法已被平台淘汰。
    expect(source).not.toContain('matchType');
  });

  test('版本名不依赖并不存在的 tag 环境变量', () => {
    const buildScript = read('scripts/ci-build-release.sh');
    const pipeline = read('.workflow/release-android.yml');
    // Gitee Go 的系统级参数只有 GITEE_BRANCH / GITEE_COMMIT / GITEE_COMMIT_MESSAGE 等，
    // 没有「当前 tag」。曾经误用过一个凭空捏造的 GITEE_PIPELINE_TAG。
    expect(buildScript).not.toContain('GITEE_PIPELINE_TAG');
    expect(pipeline).not.toContain('GITEE_PIPELINE_TAG');
    expect(buildScript).toContain('git tag --points-at HEAD');
    expect(read('scripts/publish_gitee_release.py')).toContain('--points-at');
  });

  test('CI 脚本自带 Node 自举，不依赖构建镜像自带的版本', () => {
    // build@android 没有 nodeVersion 参数，build@nodejs 又最高只到 15.12.0。
    const ensureNode = read('scripts/ensure-node.sh');
    expect(ensureNode).toContain('error_workbench_ensure_node');
    expect(ensureNode).toContain('ERROR_WORKBENCH_NODE_MAJOR_MINIMUM=22');
    for (const script of ['scripts/ci-build-release.sh', 'scripts/ci-verify.sh']) {
      expect(read(script)).toContain('error_workbench_ensure_node');
    }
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
