import React, { useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { countProblems } from '../../data/database/repository';
import { TABLE_NAMES } from '../../data/database/schema';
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

interface DimensionManagementScreenProps {
  isDarkMode: boolean;
  onMessage: (message: string) => void;
  onDataChanged: () => void;
  onBack: () => void;
}

interface ProfileItem {
  id: string;
  name: string;
  grade: string | null;
  note?: string | null;
}

interface ProfileInput {
  name: string;
  grade: string;
  note: string;
}

const EMPTY_FORM: ProfileInput = { name: '', grade: '', note: '' };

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

  const handleSubmit = () => {
    if (form.name.trim().length === 0) {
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
          return (
            <Card key={profile.id} isDarkMode={isDarkMode} compact>
              <Text
                style={[applicationStyles.listItemTitle, { color: palette.text }]}>
                {profile.name}
              </Text>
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
        <View style={applicationStyles.compactButtonRow}>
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
        label="返回设置"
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
        description="首页、错题库、复习与统计默认只显示当前学生的题目；顶部筛选条可切换到「全部学生」。默认学生作为新录入的兜底归属，可改名但不能删除。"
        dimensionKind="student"
        profiles={students}
        supportsNote
        isDarkMode={isDarkMode}
        onCreate={input => {
          createStudentProfile({
            name: input.name,
            grade: input.grade,
            note: input.note,
          });
          finish('已新增学生档案');
        }}
        onUpdate={(identifier, input) => {
          updateStudentProfile(identifier, {
            name: input.name,
            grade: input.grade,
            note: input.note,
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
        description="录入时按批次选择学科，错题库与统计按学科筛选；内置九门学科可改名或删除，也能新增自定义学科。"
        dimensionKind="subject"
        profiles={subjects}
        supportsNote={false}
        isDarkMode={isDarkMode}
        onCreate={input => {
          createSubjectProfile({ name: input.name, grade: input.grade });
          finish('已新增学科档案');
        }}
        onUpdate={(identifier, input) => {
          updateSubjectProfile(identifier, {
            name: input.name,
            grade: input.grade,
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
