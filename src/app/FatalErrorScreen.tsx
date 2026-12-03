import React, { useEffect, useState } from 'react';
import {
  ScrollView,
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

interface FatalErrorScreenProps {
  record: FatalErrorRecord;
  onRetry: () => void;
}

/**
 * 只依赖 react-native 与 fatalError，不 import 任何业务模块或原生模块，
 * 因此 bundle 其它部分加载失败时它一定还能渲染。
 */
export function FatalErrorScreen({ record, onRetry }: FatalErrorScreenProps) {
  const isDarkMode = useColorScheme() === 'dark';
  const background = isDarkMode ? '#18181B' : '#F5F5F4';
  const surface = isDarkMode ? '#27272A' : '#FFFFFF';
  const foreground = isDarkMode ? '#F4F4F5' : '#18181B';
  const muted = isDarkMode ? '#A1A1AA' : '#52525B';

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: background }]}
      contentContainerStyle={styles.content}>
      <Text style={[styles.title, { color: foreground }]}>
        应用遇到问题，但没有强制关闭
      </Text>
      <Text style={[styles.paragraph, { color: muted }]}>
        权限不是启动必需：即使全部关闭，仍可打开 App、查看本地错题库、复习和导出备份。下面是定位问题用的诊断信息。
      </Text>

      <View style={[styles.card, { backgroundColor: surface }]}>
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
        style={styles.button}
        onPress={onRetry}
        accessibilityRole="button">
        <Text style={styles.buttonText}>重试启动</Text>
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
  card: { borderRadius: 12, padding: 14, gap: 8 },
  label: { fontSize: 12, marginTop: 4 },
  message: { fontSize: 14, lineHeight: 20, fontWeight: '500' },
  stack: { fontSize: 11, lineHeight: 16 },
  button: {
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    backgroundColor: '#185FA5',
  },
  buttonText: { color: '#FFFFFF', fontSize: 14, fontWeight: '500' },
});
