import React, { useEffect, useState } from 'react';
import {
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  useColorScheme,
  View,
} from 'react-native';
import {
  clearFatalError,
  getLastFatalError,
  subscribeFatalErrors,
  type FatalErrorRecord,
} from './fatalError';
import { resolvePalette } from './theme';

interface FatalErrorScreenProps {
  record: FatalErrorRecord;
  onRetry: () => void;
}

/**
 * 只依赖 react-native 核心、fatalError 与零依赖的 theme 常量，不 import 任何业务模块或
 * 第三方原生模块，因此 bundle 其它部分加载失败时它一定还能渲染。配色与其它页面共用同一套 palette。
 * Android 15+ 强制 edge-to-edge，诊断页用 react-native 自带的 StatusBar.currentHeight 做纯 JS
 * 顶部留白，不依赖 SafeAreaProvider 是否已注册。
 */
const STATUS_BAR_TOP_INSET =
  Platform.OS === 'android' ? (StatusBar.currentHeight ?? 0) : 0;
export function FatalErrorScreen({ record, onRetry }: FatalErrorScreenProps) {
  const isDarkMode = useColorScheme() === 'dark';
  const palette = resolvePalette(isDarkMode);
  const background = palette.background;
  const surface = palette.surface;
  const foreground = palette.text;
  const muted = palette.mutedText;

  return (
    <ScrollView
      style={[
        styles.container,
        { backgroundColor: background, paddingTop: STATUS_BAR_TOP_INSET },
      ]}
      contentContainerStyle={styles.content}>
      <Text style={[styles.title, { color: foreground }]}>
        应用遇到问题，但没有强制关闭
      </Text>
      <Text style={[styles.paragraph, { color: muted }]}>
        权限不是启动必需：即使全部关闭，仍可打开 App、查看本地错题库、复习和导出备份。下面是定位问题用的诊断信息。
      </Text>

      <View
        style={[
          styles.card,
          { backgroundColor: surface, borderColor: palette.border },
        ]}>
        <Text style={[styles.label, { color: muted }]}>错误信息</Text>
        <Text style={[styles.message, { color: foreground }]} selectable>
          {record.message}
        </Text>
        <Text style={[styles.label, { color: muted }]}>调用栈</Text>
        <Text style={[styles.stack, { color: muted }]} selectable>
          {record.stack}
        </Text>
        <Text style={[styles.label, { color: muted }]}>发生时间</Text>
        <Text style={[styles.message, { color: muted }]}>
          {new Date(record.occurredAt).toLocaleString()}
        </Text>
      </View>

      <TouchableOpacity
        style={[styles.button, { backgroundColor: palette.primary }]}
        onPress={onRetry}
        accessibilityRole="button">
        <Text style={[styles.buttonText, { color: palette.onPrimary }]}>
          重试启动
        </Text>
      </TouchableOpacity>

      <Text style={[styles.paragraph, { color: muted }]}>
        如果反复出现，请到「设置 → 权限与系统设置」检查权限状态；仍无法恢复时，把上面的错误信息与调用栈反馈给开发者。
      </Text>
    </ScrollView>
  );
}

/**
 * bundle 加载阶段就失败时的兜底根组件。它不尝试 import 业务模块，
 * 避免同一个异常在根组件里二次抛出。
 */
export function FatalErrorApp() {
  const [record, setRecord] = useState<FatalErrorRecord | null>(() =>
    getLastFatalError(),
  );
  useEffect(() => subscribeFatalErrors(setRecord), []);

  if (record === null) {
    return (
      <View style={[styles.container, styles.centered]}>
        <Text style={styles.paragraph}>错误已清除，请重新打开应用。</Text>
      </View>
    );
  }

  return (
    <FatalErrorScreen record={record} onRetry={clearFatalError} />
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  centered: { alignItems: 'center', justifyContent: 'center' },
  content: { padding: 20, gap: 14, paddingBottom: 48 },
  title: { fontSize: 20, fontWeight: '600', lineHeight: 28 },
  paragraph: { fontSize: 13, lineHeight: 20 },
  card: { borderRadius: 16, padding: 16, gap: 8, borderWidth: 1 },
  label: { fontSize: 12, marginTop: 4 },
  message: { fontSize: 14, lineHeight: 20, fontWeight: '500' },
  stack: { fontSize: 11, lineHeight: 16 },
  button: {
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  buttonText: { fontSize: 14, fontWeight: '700' },
});
