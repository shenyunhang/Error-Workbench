import React, { useCallback, useEffect, useState } from 'react';
import {
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useColorScheme,
  View,
} from 'react-native';
import {
  countDueReviews,
  countProblems,
  getDeviceIdentifier,
  getEnabledProviderConfiguration,
  getSetting,
  setSetting,
} from '../data/database/repository';
import { initializeDatabase } from '../data/database/migrations';
import { SCHEMA_VERSION } from '../data/database/schema';
import { hasApiKey } from '../data/secure_storage';
import {
  captureAndStoreProblem,
  type CaptureSource,
} from '../feature/capture/capturePipeline';
import {
  readRepositorySettings,
  saveCloudProviderSettings,
  saveRepositorySettings,
} from '../feature/settings/providerSettings';
import {
  checkLatestRelease,
  type ReleaseCheckResult,
} from '../feature/update/releaseClient';

interface WorkbenchStatus {
  problemCount: number;
  dueReviewCount: number;
  deviceIdentifier: string;
  providerName: string | null;
  hasCredential: boolean;
}

interface StatusLineProps {
  label: string;
  value: string;
  isDarkMode: boolean;
}

function StatusLine({ label, value, isDarkMode }: StatusLineProps) {
  return (
    <View style={styles.statusLine}>
      <Text style={[styles.label, isDarkMode ? styles.textLight : styles.textDark]}>
        {label}
      </Text>
      <Text
        style={[styles.value, isDarkMode ? styles.textLight : styles.textDark]}
        numberOfLines={1}
        ellipsizeMode="middle">
        {value}
      </Text>
    </View>
  );
}

export default function WorkbenchApp() {
  const isDarkMode = useColorScheme() === 'dark';
  const [status, setStatus] = useState<WorkbenchStatus | null>(null);
  const [initializationError, setInitializationError] = useState<string | null>(null);
  const [updateResult, setUpdateResult] = useState<ReleaseCheckResult | null>(null);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [providerForm, setProviderForm] = useState({
    baseUrl: '',
    modelName: '',
    apiKey: '',
  });
  const [repositoryForm, setRepositoryForm] = useState({
    owner: '',
    repository: 'error-workbench',
  });

  const refreshStatus = useCallback(() => {
    const provider = getEnabledProviderConfiguration();
    setStatus({
      problemCount: countProblems(),
      dueReviewCount: countDueReviews(),
      deviceIdentifier: getDeviceIdentifier(),
      providerName: provider?.modelName ?? null,
      hasCredential: false,
    });
    hasApiKey(provider?.identifier ?? 'default').then(hasCredential => {
      setStatus(current =>
        current === null ? current : { ...current, hasCredential },
      );
      setProviderForm(current => ({
        ...current,
        baseUrl: provider?.baseUrl ?? current.baseUrl,
        modelName: provider?.modelName ?? current.modelName,
      }));
    });
  }, []);

  useEffect(() => {
    try {
      initializeDatabase();
      setRepositoryForm(readRepositorySettings());
      refreshStatus();
    } catch (error) {
      setInitializationError(
        error instanceof Error ? error.message : '本地数据库初始化失败',
      );
    }
  }, [refreshStatus]);

  const handleSaveProvider = useCallback(async () => {
    try {
      await saveCloudProviderSettings(providerForm);
      setMessage('云端模型配置已保存到本机，API Key 存入系统钥匙串');
      refreshStatus();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '配置保存失败');
    }
  }, [providerForm, refreshStatus]);

  const handleSaveRepository = useCallback(() => {
    saveRepositorySettings(repositoryForm.owner, repositoryForm.repository);
    setMessage('GitHub 仓库信息已保存到本机');
  }, [repositoryForm]);

  const handleCheckUpdate = useCallback(async () => {
    const owner = getSetting('github_repository_owner');
    if (owner === null || owner.length === 0) {
      setUpdateResult({
        status: 'check-failed',
        reason: 'metadata-invalid',
        message: '尚未配置 GitHub 仓库所有者',
      });
      return;
    }
    setIsCheckingUpdate(true);
    try {
      const result = await checkLatestRelease({
        owner,
        repository: getSetting('github_repository_name') ?? 'error-workbench',
        currentVersionCode: Number(getSetting('current_version_code') ?? '1'),
        cachedEtag: getSetting('release_etag') ?? undefined,
      });
      if (result.status !== 'check-failed' && result.etag !== null) {
        setSetting('release_etag', result.etag);
      }
      setUpdateResult(result);
    } finally {
      setIsCheckingUpdate(false);
    }
  }, []);

  const handleCapture = useCallback(
    async (source: CaptureSource) => {
      setIsCapturing(true);
      setMessage('正在调用云端模型识别题目…');
      try {
        const result = await captureAndStoreProblem(source);
        setMessage(`已录入：${result.structuredProblem.stemText.slice(0, 60)}`);
        refreshStatus();
      } catch (error) {
        setMessage(error instanceof Error ? error.message : '录入失败');
      } finally {
        setIsCapturing(false);
      }
    },
    [refreshStatus],
  );

  const describeUpdateResult = (result: ReleaseCheckResult | null): string => {
    if (result === null) {
      return '未检查';
    }
    if (result.status === 'up-to-date') {
      return '当前已是最新版';
    }
    if (result.status === 'update-available') {
      return `发现 ${result.release.versionName}（${result.release.tagName}）`;
    }
    return result.message;
  };

  const inputStyle = [
    styles.input,
    isDarkMode ? styles.inputDark : styles.inputLight,
    isDarkMode ? styles.textLight : styles.textDark,
  ];

  return (
    <SafeAreaView
      style={[styles.container, isDarkMode ? styles.backgroundDark : styles.backgroundLight]}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.title, isDarkMode ? styles.textLight : styles.textDark]}>
          错题工作台
        </Text>
        <Text style={[styles.subtitle, isDarkMode ? styles.textMutedLight : styles.textMutedDark]}>
          Android 首期 · 本地数据 · 云端识别
        </Text>

        {initializationError !== null ? (
          <Text style={styles.errorText}>{initializationError}</Text>
        ) : null}

        <View style={[styles.card, isDarkMode ? styles.cardDark : styles.cardLight]}>
          <StatusLine label="本地数据库" value={`schema ${SCHEMA_VERSION}`} isDarkMode={isDarkMode} />
          <StatusLine
            label="错题数量"
            value={status === null ? '读取中' : String(status.problemCount)}
            isDarkMode={isDarkMode}
          />
          <StatusLine
            label="待复习"
            value={status === null ? '读取中' : String(status.dueReviewCount)}
            isDarkMode={isDarkMode}
          />
          <StatusLine
            label="设备标识"
            value={status === null ? '读取中' : status.deviceIdentifier}
            isDarkMode={isDarkMode}
          />
          <StatusLine
            label="云端模型"
            value={status === null ? '读取中' : (status.providerName ?? '未配置')}
            isDarkMode={isDarkMode}
          />
          <StatusLine
            label="模型凭据"
            value={status === null ? '读取中' : (status.hasCredential ? '已保存' : '未保存')}
            isDarkMode={isDarkMode}
          />
          <StatusLine
            label="更新检查"
            value={describeUpdateResult(updateResult)}
            isDarkMode={isDarkMode}
          />
        </View>

        <Text style={[styles.sectionTitle, isDarkMode ? styles.textLight : styles.textDark]}>
          云端模型
        </Text>
        <TextInput
          style={inputStyle}
          value={providerForm.baseUrl}
          onChangeText={baseUrl => setProviderForm(current => ({ ...current, baseUrl }))}
          placeholder="https://api.example.com/v1"
          placeholderTextColor="#71717A"
          autoCapitalize="none"
        />
        <TextInput
          style={inputStyle}
          value={providerForm.modelName}
          onChangeText={modelName => setProviderForm(current => ({ ...current, modelName }))}
          placeholder="模型名称"
          placeholderTextColor="#71717A"
          autoCapitalize="none"
        />
        <TextInput
          style={inputStyle}
          value={providerForm.apiKey}
          onChangeText={apiKey => setProviderForm(current => ({ ...current, apiKey }))}
          placeholder="API Key（留空表示沿用已保存的凭据）"
          placeholderTextColor="#71717A"
          autoCapitalize="none"
          secureTextEntry
        />
        <TouchableOpacity style={styles.button} onPress={handleSaveProvider}>
          <Text style={styles.buttonText}>保存模型配置</Text>
        </TouchableOpacity>

        <Text style={[styles.sectionTitle, isDarkMode ? styles.textLight : styles.textDark]}>
          GitHub 仓库
        </Text>
        <View style={styles.inputRow}>
          <TextInput
            style={[...inputStyle, styles.inputFlex]}
            value={repositoryForm.owner}
            onChangeText={owner => setRepositoryForm(current => ({ ...current, owner }))}
            placeholder="仓库所有者"
            placeholderTextColor="#71717A"
            autoCapitalize="none"
          />
          <TextInput
            style={[...inputStyle, styles.inputFlex]}
            value={repositoryForm.repository}
            onChangeText={repository =>
              setRepositoryForm(current => ({ ...current, repository }))
            }
            placeholder="仓库名"
            placeholderTextColor="#71717A"
            autoCapitalize="none"
          />
        </View>
        <TouchableOpacity style={styles.button} onPress={handleSaveRepository}>
          <Text style={styles.buttonText}>保存仓库信息</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.button, isCapturing ? styles.buttonDisabled : null]}
          onPress={() => handleCapture('camera')}
          disabled={isCapturing}>
          <Text style={styles.buttonText}>拍照录入错题</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.button, isCapturing ? styles.buttonDisabled : null]}
          onPress={() => handleCapture('library')}
          disabled={isCapturing}>
          <Text style={styles.buttonText}>从相册录入错题</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.button, styles.buttonSecondary, isCheckingUpdate ? styles.buttonDisabled : null]}
          onPress={handleCheckUpdate}
          disabled={isCheckingUpdate}>
          <Text style={styles.buttonText}>
            {isCheckingUpdate ? '检查中…' : '检查 GitHub 更新'}
          </Text>
        </TouchableOpacity>

        {message !== null ? (
          <Text style={[styles.message, isDarkMode ? styles.textMutedLight : styles.textMutedDark]}>
            {message}
          </Text>
        ) : null}

        <Text style={[styles.note, isDarkMode ? styles.textMutedLight : styles.textMutedDark]}>
          题目原图会发送给你配置的云端模型；已入库的错题、复习记录与解析保存在本机，可离线查阅。
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  backgroundLight: { backgroundColor: '#F5F5F4' },
  backgroundDark: { backgroundColor: '#18181B' },
  content: { padding: 20, gap: 12 },
  title: { fontSize: 24, fontWeight: '500', marginBottom: 2 },
  subtitle: { fontSize: 13, marginBottom: 8 },
  sectionTitle: { fontSize: 15, fontWeight: '500', marginTop: 8 },
  card: { borderRadius: 12, padding: 16, gap: 12 },
  cardLight: { backgroundColor: '#FFFFFF' },
  cardDark: { backgroundColor: '#27272A' },
  statusLine: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  label: { fontSize: 13, flexShrink: 0 },
  value: { fontSize: 13, flex: 1, textAlign: 'right' },
  textDark: { color: '#18181B' },
  textLight: { color: '#F4F4F5' },
  textMutedDark: { color: '#52525B' },
  textMutedLight: { color: '#A1A1AA' },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
  },
  inputLight: { backgroundColor: '#FFFFFF', borderColor: '#D4D4D8' },
  inputDark: { backgroundColor: '#27272A', borderColor: '#3F3F46' },
  inputRow: { flexDirection: 'row', gap: 8 },
  inputFlex: { flex: 1 },
  button: {
    backgroundColor: '#185FA5',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
  },
  buttonSecondary: { backgroundColor: '#0F6E56' },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: '#FFFFFF', fontSize: 15 },
  message: { fontSize: 13, lineHeight: 18 },
  note: { fontSize: 12, lineHeight: 18 },
  errorText: { color: '#DC2626', fontSize: 13 },
});
