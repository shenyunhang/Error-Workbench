import {
  DIMENSION_COLOR_CHOICES,
  DIMENSION_EMOJI_CHOICES,
  normalizeDimensionColor,
  normalizeDimensionEmoji,
  resolveStudentAvatar,
  resolveSubjectIcon,
} from '../src/feature/dimensions/dimensionAppearance';
import {
  DEFAULT_STUDENT_AVATAR_COLOR,
  DEFAULT_STUDENT_AVATAR_EMOJI,
  DEFAULT_SUBJECT_SEEDS,
} from '../src/feature/dimensions/dimensionConstants';
import {
  describeStudentAvatar,
  describeSubjectColor,
  describeSubjectIcon,
} from '../src/feature/dimensions/dimensionPresentation';

describe('档案外观白名单', () => {
  test('配色与 emoji 白名单非空、无重复', () => {
    expect(DIMENSION_COLOR_CHOICES.length).toBeGreaterThan(0);
    expect(DIMENSION_EMOJI_CHOICES.length).toBeGreaterThan(0);
    expect(new Set(DIMENSION_COLOR_CHOICES).size).toBe(
      DIMENSION_COLOR_CHOICES.length,
    );
    expect(new Set(DIMENSION_EMOJI_CHOICES).size).toBe(
      DIMENSION_EMOJI_CHOICES.length,
    );
  });

  test('九门内置学科种子带固定图标与合法配色', () => {
    for (const seed of DEFAULT_SUBJECT_SEEDS) {
      expect(normalizeDimensionEmoji(seed.iconEmoji)).not.toBeNull();
      expect(DIMENSION_COLOR_CHOICES).toContain(seed.iconColor);
    }
    // 首次写入的值与按名称映射一致，旧库升级回退时不会出现图标突变。
    for (const seed of DEFAULT_SUBJECT_SEEDS) {
      expect(seed.iconEmoji).toBe(describeSubjectIcon(seed.name));
    }
  });

  test('默认学生的外观常量也在白名单里', () => {
    expect(normalizeDimensionEmoji(DEFAULT_STUDENT_AVATAR_EMOJI)).toBe(
      DEFAULT_STUDENT_AVATAR_EMOJI,
    );
    expect(DIMENSION_COLOR_CHOICES).toContain(DEFAULT_STUDENT_AVATAR_COLOR);
  });
});

describe('同步过来的外观值归一化', () => {
  test('非字符串、空白与超长文本都被丢弃', () => {
    expect(normalizeDimensionEmoji(null)).toBeNull();
    expect(normalizeDimensionEmoji(undefined)).toBeNull();
    expect(normalizeDimensionEmoji(42)).toBeNull();
    expect(normalizeDimensionEmoji('   ')).toBeNull();
    expect(normalizeDimensionEmoji('这是一整段不能当图标的文字说明')).toBeNull();
  });

  test('合法 emoji 去首尾空白且保留变体选择符', () => {
    expect(normalizeDimensionEmoji('  📖  ')).toBe('📖');
    expect(normalizeDimensionEmoji('⚗️')).toBe('⚗️');
    expect(normalizeDimensionEmoji('小')).toBe('小');
  });

  test('含换行等控制字符的值被丢弃', () => {
    expect(normalizeDimensionEmoji('📖\n恶意内容')).toBeNull();
  });

  test('颜色只接受固定色板，大小写与空白容错', () => {
    expect(normalizeDimensionColor(' #5533d8 ')).toBe('#5533D8');
    expect(normalizeDimensionColor('#5533D8')).toBe('#5533D8');
    expect(normalizeDimensionColor('#FFFFFF')).toBeNull();
    expect(normalizeDimensionColor(null)).toBeNull();
    expect(normalizeDimensionColor(123)).toBeNull();
  });
});

describe('字段优先、按名称映射兜底', () => {
  test('学生档案字段齐全时不再按名称推导', () => {
    const appearance = resolveStudentAvatar({
      name: '小满',
      avatarEmoji: '🐱',
      avatarColor: '#C93B3B',
    });
    expect(appearance.glyph).toBe('🐱');
    expect(appearance.backgroundColor).toBe('#C93B3B');
    expect(appearance.foregroundColor).toBe('#FFFFFF');
    expect(appearance.glyph).not.toBe(describeStudentAvatar('小满').glyph);
  });

  test('学生档案字段为空时完整回退到按名称映射', () => {
    expect(
      resolveStudentAvatar({
        name: '小满',
        avatarEmoji: null,
        avatarColor: null,
      }),
    ).toEqual(describeStudentAvatar('小满'));
  });

  test('同步过来的非法字段各自回退，不互相牵连', () => {
    const appearance = resolveStudentAvatar({
      name: '小满',
      avatarEmoji: '#FFFFFF 这种颜色不该出现在 emoji 列里',
      avatarColor: '#FFFFFF',
    });
    const fallback = describeStudentAvatar('小满');
    expect(appearance.glyph).toBe(fallback.glyph);
    expect(appearance.backgroundColor).toBe(fallback.backgroundColor);
  });

  test('学科字段齐全时不再按名称推导', () => {
    expect(
      resolveSubjectIcon({
        name: '数学',
        iconEmoji: '🧮',
        iconColor: '#0A7353',
      }),
    ).toEqual({ glyph: '🧮', backgroundColor: '#0A7353' });
  });

  test('学科字段为空时回退到按名称映射与稳定配色', () => {
    expect(
      resolveSubjectIcon({
        name: '五年级数学',
        iconEmoji: null,
        iconColor: null,
      }),
    ).toEqual({
      glyph: describeSubjectIcon('五年级数学'),
      backgroundColor: describeSubjectColor('五年级数学'),
    });
  });

  test('同步过来的非法颜色不会破坏对比度', () => {
    const icon = resolveSubjectIcon({
      name: '语文',
      iconEmoji: null,
      iconColor: '#000000',
    });
    expect(DIMENSION_COLOR_CHOICES).toContain(icon.backgroundColor);
  });
});
