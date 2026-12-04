/* eslint-disable react-native/no-inline-styles -- 档案图标与配色是档案数据，只能动态着色。 */
import React, { useState } from 'react';
import { Alert, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { countProblems } from '../../data/database/repository';
import { TABLE_NAMES } from '../../data/database/schema';
import {
  DIMENSION_COLOR_CHOICES,
  DIMENSION_EMOJI_CHOICES,
  normalizeDimensionColor,
  normalizeDimensionEmoji,
  resolveStudentAvatar,
  resolveSubjectIcon,
} from '../../feature/dimensions/dimensionAppearance';
import {
  createStudentProfile,
  createSubjectProfile,
  softDeleteDimensionProfile,
  updateStudentProfile,
  updateSubjectProfile,
} from '../../feature/dimensions/dimensionRepository';
import { isSystemDefaultStudentProfile } from '../../feature/dimensions/dimensionConstants';
import {
  ActionButton,
  Banner,
  Card,
  ChoiceChip,
  CompactButton,
  EmptyState,
  PageHeader,
  SectionTitle,
  StatusLine,
  TextField,
  usePalette,
} from '../components';
import { useDimensions } from '../DimensionContext';
import { applicationStyles } from '../styles';
import { FONT_SIZE, RADIUS, SPACING } from '../theme';

interface DimensionManagementScreenProps {
  isDarkMode: boolean;
  onMessage: (message: string) => void;
  onDataChanged: () => void;
  /** 由导航栈按真实来处生成的返回目标文案。 */
  backLabel: string;
  onBack: () => void;
}

interface ProfileItem {
  id: string;
  name: string;
  grade: string | null;
  note?: string | null;
  avatarEmoji?: string | null;
  avatarColor?: string | null;
  iconEmoji?: string | null;
  iconColor?: string | null;
}

interface ProfileInput {
  name: string;
  grade: string;
  note: string;
  /** 空串表示回到按名称自动；非空时会由 normalizeDimensionEmoji() 校验。 */
  emoji: string;
  /** 空串表示回到按名称自动；非空时只能是 DIMENSION_COLOR_CHOICES 里的值。 */
  color: string;
}

const EMPTY_FORM: ProfileInput = {
  name: '',
  grade: '',
  note: '',
  emoji: '',
  color: '',
};

const QUICK_EMOJI_CHOICES = DIMENSION_EMOJI_CHOICES.slice(0, 12);

function readStoredEmoji(
  profile: ProfileItem,
  dimensionKind: 'student' | 'subject',
): string | null {
  return dimensionKind === 'student'
    ? (profile.avatarEmoji ?? null)
    : (profile.iconEmoji ?? null);
}

function readStoredColor(
  profile: ProfileItem,
  dimensionKind: 'student' | 'subject',
): string | null {
  return dimensionKind === 'student'
    ? (profile.avatarColor ?? null)
    : (profile.iconColor ?? null);
}

function resolveProfileAppearance(
  profile: ProfileItem,
  dimensionKind: 'student' | 'subject',
): { glyph: string; backgroundColor: string } {
  if (dimensionKind === 'student') {
    const appearance = resolveStudentAvatar({
      name: profile.name,
      avatarEmoji: readStoredEmoji(profile, dimensionKind),
      avatarColor: readStoredColor(profile, dimensionKind),
    });
    return {
      glyph: appearance.glyph,
      backgroundColor: appearance.backgroundColor,
    };
  }
  return resolveSubjectIcon({
    name: profile.name,
    iconEmoji: readStoredEmoji(profile, dimensionKind),
    iconColor: readStoredColor(profile, dimensionKind),
  });
}

function AppearanceBadge({
  glyph,
  backgroundColor,
}: {
  glyph: string;
  backgroundColor: string;
}): React.ReactElement {
  return (
    <View
      style={{
        width: 32,
        height: 32,
        borderRadius: RADIUS.pill,
        backgroundColor,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      <Text style={{ color: '#FFFFFF', fontSize: 16 }}>{glyph}</Text>
    </View>
  );
}

function ProfileSection({
  title,
  description,
  dimensionKind,
  profiles,
  supportsNote,
  isDarkMode,
  onCreate,
  onUpdate,
  onDelete,
}: {
  title: string;
  description: string;
  dimensionKind: 'student' | 'subject';
  profiles: readonly ProfileItem[];
  supportsNote: boolean;
  isDarkMode: boolean;
  onCreate: (input: ProfileInput) => void;
  onUpdate: (identifier: string, input: ProfileInput) => void;
  onDelete: (identifier: string) => void;
}): React.ReactElement {
  const palette = usePalette(isDarkMode);
  const [form, setForm] = useState<ProfileInput>(EMPTY_FORM);
  const [editingIdentifier, setEditingIdentifier] = useState<string | null>(null);

  const emojiLabel = dimensionKind === 'student' ? '头像' : '图标';
  const formAppearance = resolveProfileAppearance(
    {
      id: 'form-preview',
      name: form.name.trim().length > 0 ? form.name : '档案',
      grade: null,
      avatarEmoji: form.emoji,
      avatarColor: form.color,
      iconEmoji: form.emoji,
      iconColor: form.color,
    },
    dimensionKind,
  );

  const handleSubmit = () => {
    if (form.name.trim().length === 0) {
      return;
    }
    if (
      form.emoji.trim().length > 0 &&
      normalizeDimensionEmoji(form.emoji) === null
    ) {
      Alert.alert(
        `${emojiLabel}不合法`,
        '请填一个 emoji 或单个字符，不要填整段文字。',
      );
      return;
    }
    if (editingIdentifier === null) {
      onCreate(form);
    } else {
      onUpdate(editingIdentifier, form);
    }
    setForm(EMPTY_FORM);
    setEditingIdentifier(null);
  };

  const handleDelete = (profile: ProfileItem) => {
    Alert.alert(
      `删除「${profile.name}」？`,
      '档案会被软删除并同步到其它设备；已归档题目仍保留原归属，可在题目详情里重新指定。',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '删除',
          style: 'destructive',
          onPress: () => {
            onDelete(profile.id);
            if (editingIdentifier === profile.id) {
              setForm(EMPTY_FORM);
              setEditingIdentifier(null);
            }
          },
        },
      ],
    );
  };

  return (
    <>
      <SectionTitle isDarkMode={isDarkMode}>{title}</SectionTitle>
      <Banner tone="info" icon="◇" isDarkMode={isDarkMode}>
        {description}
      </Banner>

      {profiles.length === 0 ? (
        <EmptyState
          icon="▦"
          title="还没有档案"
          description="在下方填写名称即可新增。"
          isDarkMode={isDarkMode}
        />
      ) : (
        profiles.map(profile => {
          const isProtected =
            dimensionKind === 'student' &&
            isSystemDefaultStudentProfile(profile.id);
          const appearance = resolveProfileAppearance(profile, dimensionKind);
          const storedEmoji = readStoredEmoji(profile, dimensionKind);
          const storedColor = readStoredColor(profile, dimensionKind);
          const appearanceDescription =
            storedEmoji === null && storedColor === null
              ? '按名称自动'
              : `${appearance.glyph} · ${storedColor ?? '自动配色'}`;
          return (
            <Card key={profile.id} isDarkMode={isDarkMode} compact>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: SPACING.small,
                  marginBottom: SPACING.tiny,
                }}>
                <AppearanceBadge
                  glyph={appearance.glyph}
                  backgroundColor={appearance.backgroundColor}
                />
                <Text
                  numberOfLines={1}
                  style={[
                    applicationStyles.listItemTitle,
                    { color: palette.text, flex: 1 },
                  ]}>
                  {profile.name}
                </Text>
              </View>
              {isProtected ? (
                <StatusLine
                  label="档案类型"
                  value="系统默认 · 不可删除"
                  isDarkMode={isDarkMode}
                />
              ) : null}
              <StatusLine
                label="年级 / 备注"
                value={
                  [profile.grade, profile.note]
                    .filter(value => value !== null && value !== '')
                    .join(' · ') || '未填写'
                }
                isDarkMode={isDarkMode}
              />
              <StatusLine
                label={`${emojiLabel} / 配色`}
                value={appearanceDescription}
                isDarkMode={isDarkMode}
              />
              <StatusLine
                label="题目数"
                value={String(
                  countProblems(
                    dimensionKind === 'student'
                      ? { studentId: profile.id, subjectId: null }
                      : { studentId: null, subjectId: profile.id },
                  ),
                )}
                isDarkMode={isDarkMode}
              />
              <View style={applicationStyles.compactButtonRow}>
                <CompactButton
                  label="编辑"
                  onPress={() => {
                    setEditingIdentifier(profile.id);
                    setForm({
                      name: profile.name,
                      grade: profile.grade ?? '',
                      note: profile.note ?? '',
                      emoji: storedEmoji ?? '',
                      color: storedColor ?? '',
                    });
                  }}
                  isDarkMode={isDarkMode}
                  isActive={editingIdentifier === profile.id}
                />
                {isProtected ? null : (
                  <CompactButton
                    label="删除"
                    onPress={() => handleDelete(profile)}
                    isDarkMode={isDarkMode}
                  />
                )}
              </View>
            </Card>
          );
        })
      )}

      <Card isDarkMode={isDarkMode}>
        <TextField
          label={editingIdentifier === null ? '新增名称' : '修改名称'}
          value={form.name}
          onChangeText={name => setForm(current => ({ ...current, name }))}
          placeholder={dimensionKind === 'student' ? '例如：小明' : '例如：物理'}
          isDarkMode={isDarkMode}
        />
        <TextField
          label="年级（可选）"
          value={form.grade}
          onChangeText={grade => setForm(current => ({ ...current, grade }))}
          placeholder="例如：三年级"
          isDarkMode={isDarkMode}
        />
        {supportsNote ? (
          <TextField
            label="备注（可选）"
            value={form.note}
            onChangeText={note => setForm(current => ({ ...current, note }))}
            isDarkMode={isDarkMode}
          />
        ) : null}

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: SPACING.small,
            marginTop: SPACING.small,
            marginBottom: SPACING.small,
          }}>
          <AppearanceBadge
            glyph={formAppearance.glyph}
            backgroundColor={formAppearance.backgroundColor}
          />
          <Text style={{ color: palette.textSubtle, fontSize: FONT_SIZE.note }}>
            当前预览
          </Text>
        </View>

        <TextField
          label={`${emojiLabel}（emoji 或单个字符，留空按名称自动）`}
          value={form.emoji}
          onChangeText={emoji => setForm(current => ({ ...current, emoji }))}
          placeholder="留空则按名称自动匹配"
          isDarkMode={isDarkMode}
        />
        <View style={applicationStyles.chipRow}>
          <ChoiceChip
            label="自动"
            isSelected={form.emoji.trim().length === 0}
            onPress={() => setForm(current => ({ ...current, emoji: '' }))}
            isDarkMode={isDarkMode}
          />
          {QUICK_EMOJI_CHOICES.map(emoji => (
            <ChoiceChip
              key={emoji}
              label={emoji}
              isSelected={form.emoji === emoji}
              onPress={() => setForm(current => ({ ...current, emoji }))}
              isDarkMode={isDarkMode}
            />
          ))}
        </View>

        <Text
          style={{
            color: palette.textSubtle,
            fontSize: FONT_SIZE.note,
            marginTop: SPACING.medium,
            marginBottom: SPACING.small,
          }}>
          配色
        </Text>
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: SPACING.small,
            alignItems: 'center',
          }}>
          <ChoiceChip
            label="自动"
            isSelected={form.color.length === 0}
            onPress={() => setForm(current => ({ ...current, color: '' }))}
            isDarkMode={isDarkMode}
          />
          {DIMENSION_COLOR_CHOICES.map(color => (
            <TouchableOpacity
              key={color}
              onPress={() =>
                setForm(current => ({
                  ...current,
                  color: current.color === color ? '' : color,
                }))
              }
              activeOpacity={0.8}
              accessibilityLabel={`选择配色 ${color}`}
              style={{
                width: 34,
                height: 34,
                borderRadius: RADIUS.pill,
                backgroundColor: color,
                borderWidth: form.color === color ? 3 : 0,
                borderColor: palette.primary,
                alignItems: 'center',
                justifyContent: 'center',
              }}>
              {form.color === color ? (
                <Text style={{ color: '#FFFFFF', fontSize: FONT_SIZE.body }}>
                  ✓
                </Text>
              ) : null}
            </TouchableOpacity>
          ))}
        </View>

        <View style={[applicationStyles.compactButtonRow, { marginTop: SPACING.medium }]}>
          <ActionButton
            label={editingIdentifier === null ? '新增档案' : '保存修改'}
            onPress={handleSubmit}
            disabled={form.name.trim().length === 0}
            isDarkMode={isDarkMode}
            style={applicationStyles.inputFlex}
          />
          {editingIdentifier !== null ? (
            <ActionButton
              label="取消编辑"
              onPress={() => {
                setEditingIdentifier(null);
                setForm(EMPTY_FORM);
              }}
              tone="secondary"
              isDarkMode={isDarkMode}
              style={applicationStyles.inputFlex}
            />
          ) : null}
        </View>
      </Card>
    </>
  );
}

export default function DimensionManagementScreen({
  isDarkMode,
  onMessage,
  onDataChanged,
  backLabel,
  onBack,
}: DimensionManagementScreenProps): React.ReactElement {
  const palette = usePalette(isDarkMode);
  const { students, subjects, reloadDimensionProfiles } = useDimensions();

  const finish = (message: string) => {
    reloadDimensionProfiles();
    onDataChanged();
    onMessage(message);
  };

  return (
    <ScrollView
      style={[
        applicationStyles.container,
        { backgroundColor: palette.background },
      ]}
      contentContainerStyle={applicationStyles.content}>
      <ActionButton
        label={backLabel}
        onPress={onBack}
        tone="secondary"
        isDarkMode={isDarkMode}
      />
      <PageHeader
        title="档案划分"
        subtitle="学生档案 · 学科档案"
        isDarkMode={isDarkMode}
      />

      <ProfileSection
        title="学生档案"
        description="首页、错题库、复习与首页统计区默认只显示当前学生的题目；学生与学科统一在顶部的「当前划分」摘要打开侧滑抽屉切换（含「全部」「未分配」）。默认学生作为新录入的兜底归属，可改名但不能删除。头像 emoji 与配色会随局域网同步，留空则按名称自动匹配。"
        dimensionKind="student"
        profiles={students}
        supportsNote
        isDarkMode={isDarkMode}
        onCreate={input => {
          createStudentProfile({
            name: input.name,
            grade: input.grade,
            note: input.note,
            avatarEmoji: normalizeDimensionEmoji(input.emoji),
            avatarColor: normalizeDimensionColor(input.color),
          });
          finish('已新增学生档案');
        }}
        onUpdate={(identifier, input) => {
          updateStudentProfile(identifier, {
            name: input.name,
            grade: input.grade,
            note: input.note,
            avatarEmoji: normalizeDimensionEmoji(input.emoji),
            avatarColor: normalizeDimensionColor(input.color),
          });
          finish('已更新学生档案');
        }}
        onDelete={identifier => {
          softDeleteDimensionProfile(TABLE_NAMES.student, identifier);
          finish('已删除学生档案');
        }}
      />

      <ProfileSection
        title="学科档案"
        description="录入时按批次选择学科，错题库与统计按学科筛选；内置九门学科可改名或删除，也能新增自定义学科。内置学科首次写入就带固定图标与配色，可在这里改掉。"
        dimensionKind="subject"
        profiles={subjects}
        supportsNote={false}
        isDarkMode={isDarkMode}
        onCreate={input => {
          createSubjectProfile({
            name: input.name,
            grade: input.grade,
            iconEmoji: normalizeDimensionEmoji(input.emoji),
            iconColor: normalizeDimensionColor(input.color),
          });
          finish('已新增学科档案');
        }}
        onUpdate={(identifier, input) => {
          updateSubjectProfile(identifier, {
            name: input.name,
            grade: input.grade,
            iconEmoji: normalizeDimensionEmoji(input.emoji),
            iconColor: normalizeDimensionColor(input.color),
          });
          finish('已更新学科档案');
        }}
        onDelete={identifier => {
          softDeleteDimensionProfile(TABLE_NAMES.subject, identifier);
          finish('已删除学科档案');
        }}
      />
    </ScrollView>
  );
}
