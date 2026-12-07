/* eslint-disable react-native/no-inline-styles -- 引导页的步骤圆点与插画色块随主题色动态着色。 */
import React, { useEffect, useRef, useState } from 'react';
import { Animated, ScrollView, Text, View } from 'react-native';
import { ActionButton, Card, usePalette } from '../components';
import { RADIUS, SPACING, applicationStyles } from '../styles';

export const ONBOARDING_COMPLETED_SETTING_KEY = 'local_onboarding_completed';

interface OnboardingStep {
  icon: string;
  title: string;
  description: string;
  bullets: string[];
}

export const ONBOARDING_STEPS: readonly OnboardingStep[] = [
  {
    icon: '⚙',
    title: '先配置云端模型',
    description: '识别题目、诊断错因和 AI 讲解都依赖一个 OpenAI 兼容的多模态模型。',
    bullets: [
      '到「设置 → AI 设置」填写服务地址、模型名与 API Key',
      '点「测试连通性」确认能识别图片',
      '多台设备可用局域网同步一次性带过去',
    ],
  },
  {
    icon: '◉',
    title: '拍照录入错题',
    description: '首页点「录入错题」，拍一张试卷或作业，模型会拆出每道题的题干、答案、解析和题界。',
    bullets: [
      '一张图里多道题会逐题列出，勾选后统一入库',
      '入库前可校对文字、调整学科与学生',
      '原图保留在本机，详情页可以双指放大查看',
    ],
  },
  {
    icon: '↻',
    title: '按遗忘曲线复习',
    description: '每道题按 1、2、4、7、15、30 天递进复习，自评「不会 / 模糊 / 会了」决定下次间隔。',
    bullets: [
      '错因会自动归成概念、计算、审题等七类，首页可看分布',
      '错题库长按多选，可批量改归属或组卷打印 / 存 PDF',
      '在设置里开启每日复习提醒，到点有题才通知',
    ],
  },
];

interface OnboardingScreenProps {
  isDarkMode: boolean;
  onFinish: (destination: 'settings' | 'home') => void;
}

export default function OnboardingScreen({ isDarkMode, onFinish }: OnboardingScreenProps) {
  const palette = usePalette(isDarkMode);
  const [stepIndex, setStepIndex] = useState(0);
  const opacity = useRef(new Animated.Value(0)).current;
  const translate = useRef(new Animated.Value(16)).current;
  const step = ONBOARDING_STEPS[stepIndex];
  const isLastStep = stepIndex === ONBOARDING_STEPS.length - 1;

  // 每一步淡入并轻微上移，让翻页有方向感。
  useEffect(() => {
    opacity.setValue(0);
    translate.setValue(16);
    Animated.parallel([
      Animated.timing(opacity, { toValue: 1, duration: 260, useNativeDriver: true }),
      Animated.timing(translate, { toValue: 0, duration: 260, useNativeDriver: true }),
    ]).start();
  }, [opacity, stepIndex, translate]);

  return (
    <ScrollView
      style={[applicationStyles.container, { backgroundColor: palette.background }]}
      contentContainerStyle={[applicationStyles.content, { paddingTop: SPACING.large * 2 }]}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={[applicationStyles.listItemMeta, { color: palette.mutedText }]}>
          {`欢迎使用错题工作台 · ${stepIndex + 1}/${ONBOARDING_STEPS.length}`}
        </Text>
        <Text
          style={[applicationStyles.listItemMeta, { color: palette.primary }]}
          onPress={() => onFinish('home')}
          accessibilityRole="button">
          跳过
        </Text>
      </View>

      <Animated.View style={{ opacity, transform: [{ translateY: translate }], gap: SPACING.medium }}>
        <View
          style={{
            alignSelf: 'center',
            width: 120,
            height: 120,
            borderRadius: 60,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: palette.primarySoft,
            marginVertical: SPACING.large,
          }}>
          <Text style={{ fontSize: 52, color: palette.primary }}>{step.icon}</Text>
        </View>
        <Text style={[applicationStyles.title, { color: palette.text, textAlign: 'center' }]}>
          {step.title}
        </Text>
        <Text
          style={[
            applicationStyles.message,
            { color: palette.textSubtle, textAlign: 'center' },
          ]}>
          {step.description}
        </Text>
        <Card isDarkMode={isDarkMode}>
          {step.bullets.map(bullet => (
            <View key={bullet} style={{ flexDirection: 'row', gap: SPACING.small }}>
              <Text style={{ color: palette.primary, fontWeight: '800' }}>·</Text>
              <Text style={[applicationStyles.message, { color: palette.text, flex: 1 }]}>
                {bullet}
              </Text>
            </View>
          ))}
        </Card>
      </Animated.View>

      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 8 }}>
        {ONBOARDING_STEPS.map((item, index) => (
          <View
            key={item.title}
            style={{
              width: index === stepIndex ? 22 : 8,
              height: 8,
              borderRadius: RADIUS.small,
              backgroundColor: index === stepIndex ? palette.primary : palette.border,
            }}
          />
        ))}
      </View>

      {isLastStep ? (
        <>
          <ActionButton
            label="去配置云端模型"
            icon="⚙"
            onPress={() => onFinish('settings')}
            isDarkMode={isDarkMode}
          />
          <ActionButton
            label="先逛逛"
            tone="secondary"
            onPress={() => onFinish('home')}
            isDarkMode={isDarkMode}
          />
        </>
      ) : (
        <View style={applicationStyles.inputRow}>
          <ActionButton
            label="上一步"
            tone="secondary"
            onPress={() => setStepIndex(current => Math.max(0, current - 1))}
            disabled={stepIndex === 0}
            isDarkMode={isDarkMode}
            style={applicationStyles.inputFlex}
          />
          <ActionButton
            label="下一步"
            onPress={() => setStepIndex(current => current + 1)}
            isDarkMode={isDarkMode}
            style={applicationStyles.inputFlex}
          />
        </View>
      )}
    </ScrollView>
  );
}
