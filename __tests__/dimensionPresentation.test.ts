import {
  describeDrawerProblemCount,
  describeDrawerSelectionHint,
  describeDrawerSynchronization,
  describeStudentAvatar,
  describeStudentDisplayName,
  describeSubjectColor,
  describeSubjectIcon,
  STUDENT_AVATAR_COLORS,
} from '../src/feature/dimensions/dimensionPresentation';
import {
  ALL_DIMENSIONS_SELECTION,
  DEFAULT_SUBJECT_SEEDS,
  UNCLASSIFIED_DIMENSION_SELECTION,
} from '../src/feature/dimensions/dimensionConstants';

function relativeLuminance(hexColor: string): number {
  const channels = [1, 3, 5].map(offset =>
    parseInt(hexColor.slice(offset, offset + 2), 16) / 255,
  );
  const [red, green, blue] = channels.map(channel =>
    channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrastRatio(first: string, second: string): number {
  const [lighter, darker] = [
    relativeLuminance(first),
    relativeLuminance(second),
  ].sort((left, right) => right - left);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('学科图标按名称自动映射', () => {
  test('九门内置学科都有固定图标且互不重复', () => {
    const icons = DEFAULT_SUBJECT_SEEDS.map(seed =>
      describeSubjectIcon(seed.name),
    );
    expect(icons.every(icon => icon.length > 0)).toBe(true);
    expect(new Set(icons).size).toBe(DEFAULT_SUBJECT_SEEDS.length);
    expect(describeSubjectIcon('语文')).toBe('📖');
    expect(describeSubjectIcon('数学')).toBe('📐');
  });

  test('改名后包含学科关键词时沿用原图标', () => {
    expect(describeSubjectIcon('五年级数学')).toBe(
      describeSubjectIcon('数学'),
    );
    expect(describeSubjectIcon('  生物  ')).toBe(describeSubjectIcon('生物'));
  });

  test('自定义学科有稳定兜底图标，不随渲染次数变化', () => {
    const customName = '机器人竞赛';
    const first = describeSubjectIcon(customName);
    expect(first.length).toBeGreaterThan(0);
    expect(describeSubjectIcon(customName)).toBe(first);
    expect(describeSubjectIcon('')).toBe(describeSubjectIcon(''));
  });

  test('兜底配色来自固定色板且同名稳定', () => {
    const color = describeSubjectColor('机器人竞赛');
    expect(STUDENT_AVATAR_COLORS).toContain(color);
    expect(describeSubjectColor('机器人竞赛')).toBe(color);
    expect(describeSubjectColor('  语文  ')).toBe(describeSubjectColor('语文'));
  });
});

describe('学生头像按名称自动映射', () => {
  test('中文名取第一个字，空名回退为问号', () => {
    expect(describeStudentAvatar('小满').glyph).toBe('小');
    expect(describeStudentAvatar('  小禾  ').glyph).toBe('小');
    expect(describeStudentAvatar('   ').glyph).toBe('?');
  });

  test('同一名称始终得到同一配色，配色来自固定色板', () => {
    const first = describeStudentAvatar('小满');
    const second = describeStudentAvatar('小满');
    expect(first).toEqual(second);
    expect(STUDENT_AVATAR_COLORS).toContain(first.backgroundColor);
    expect(first.foregroundColor).toBe('#FFFFFF');
  });

  test('所有头像底色与白色首字满足 WCAG AA 4.5:1', () => {
    for (const backgroundColor of STUDENT_AVATAR_COLORS) {
      expect(contrastRatio('#FFFFFF', backgroundColor)).toBeGreaterThanOrEqual(
        4.5,
      );
    }
  });

  test('有年级时组合成「姓名 · 年级」，没有年级只显示姓名', () => {
    expect(describeStudentDisplayName('小满', '五年级')).toBe('小满 · 五年级');
    expect(describeStudentDisplayName('小禾', null)).toBe('小禾');
    expect(describeStudentDisplayName('小禾', '   ')).toBe('小禾');
  });
});

describe('抽屉底部状态', () => {
  test('没有配对设备时不谎报已同步', () => {
    expect(describeDrawerSynchronization(false, 1_800_000_000_000)).toEqual({
      label: '仅本机',
      tone: 'neutral',
    });
  });

  test('已配对但尚未成功同步时提示待首次同步', () => {
    expect(describeDrawerSynchronization(true, null)).toEqual({
      label: '待首次同步',
      tone: 'warning',
    });
  });

  test('已配对且同步成功过显示已同步', () => {
    expect(describeDrawerSynchronization(true, 1_800_000_000_000)).toEqual({
      label: '已同步',
      tone: 'success',
    });
  });

  test('题目数不会显示负数或小数', () => {
    expect(describeDrawerProblemCount(26)).toBe('共 26 道错题');
    expect(describeDrawerProblemCount(-3)).toBe('共 0 道错题');
    expect(describeDrawerProblemCount(3.7)).toBe('共 3 道错题');
  });

  test('特殊筛选值给出提示，真实档案 id 不需要提示', () => {
    expect(
      describeDrawerSelectionHint(ALL_DIMENSIONS_SELECTION, '全部学科'),
    ).toBe('当前：全部学科');
    expect(
      describeDrawerSelectionHint(
        UNCLASSIFIED_DIMENSION_SELECTION,
        '全部学科',
      ),
    ).toBe('当前：未分类 / 未分配');
    expect(describeDrawerSelectionHint('default-subject-chinese', '全部学科')).toBe(
      null,
    );
  });
});
