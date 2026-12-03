import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import {
  getDeviceIdentifier,
  getEnabledProviderConfiguration,
  getSetting,
} from '../../data/database/repository';
import { hasApiKey } from '../../data/secure_storage';
import {
  inspectCloudConfiguration,
  testConfiguredCloudModel,
  type CloudConfigurationStatus,
} from '../../feature/artificial_intelligence/cloudConfiguration';
import type { ConnectivityTestResult } from '../../feature/artificial_intelligence/connectivityTest';
import { STRUCTURE_PROBLEM_SYSTEM_PROMPT } from '../../feature/artificial_intelligence/prompts';
import {
  CAPTURE_TIMEOUT_SECONDS_OPTIONS,
  DEFAULT_CAPTURE_TIMEOUT_SECONDS,
  readCaptureTimeoutSeconds,
  saveCaptureTimeoutSeconds,
} from '../../feature/settings/capturePreferences';
import {
  DEFAULT_GITHUB_REPOSITORY,
  DEFAULT_PROVIDER_IDENTIFIER,
  readRepositorySettings,
  saveCloudProviderSettings,
  saveRepositorySettings,
} from '../../feature/settings/providerSettings';
import {
  DEFAULT_AUTOMATIC_UPDATE_PREFERENCES,
  type AutomaticUpdatePreferences,
} from '../../feature/update/autoUpdatePolicy';
import {
  clearSkippedAutomaticReleaseVersion,
  describeLastAutomaticCheck,
  readAutomaticUpdatePreferences,
  saveAutomaticUpdatePreferences,
} from '../../feature/update/automaticUpdateStorage';
import {
  BACKUP_DIRECTORY,
  exportBackupArchive,
  getBackupStatus,
  importBackupArchive,
  listBackupFiles,
} from '../../feature/backup/backupArchive';
import {
  ActionButton,
  Card,
  ChoiceChip,
  MessageText,
  PageHeader,
  SectionTitle,
  StatusLine,
  TextField,
  ToggleRow,
  usePalette,
} from '../components';
import PermissionCenter from '../PermissionCenter';
import { applicationStyles } from '../styles';

interface SettingsScreenProps {
  isDarkMode: boolean;
  onMessage: (message: string) => void;
  onAutomaticUpdateSettingsChanged: () => void;
  onOpenSynchronization: () => void;
  onOpenDimensionManagement: () => void;
}

export default function SettingsScreen({
  isDarkMode,
  onMessage,
  onAutomaticUpdateSettingsChanged,
  onOpenSynchronization,
  onOpenDimensionManagement,
}: SettingsScreenProps) {
  const palette = usePalette(isDarkMode);
  const [providerForm, setProviderForm] = useState({
    baseUrl: '',
    modelName: '',
    apiKey: '',
    temperature: '0.2',
  });
  const [repositoryForm, setRepositoryForm] = useState({
    owner: 'shenyunhang',
    repository: DEFAULT_GITHUB_REPOSITORY,
  });
  const [backupFiles, setBackupFiles] = useState<string[]>([]);
  const [selectedBackupFile, setSelectedBackupFile] = useState<string | null>(
    null,
  );
  const [isExporting, setIsExporting] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [isTestingConnectivity, setIsTestingConnectivity] = useState(false);
  const [connectivityResult, setConnectivityResult] =
    useState<ConnectivityTestResult | null>(null);
  const [cloudStatus, setCloudStatus] =
    useState<CloudConfigurationStatus | null>(null);
  const [localMessage, setLocalMessage] = useState<string | null>(null);
  const [hasCredential, setHasCredential] = useState(false);
  const [backupStatus, setBackupStatus] = useState<ReturnType<
    typeof getBackupStatus
  > | null>(null);
  const [localInformation, setLocalInformation] = useState({
    deviceIdentifier: '',
    installedVersionCode: '1',
    releaseEtag: '未缓存',
    lastSynchronizationAt: '从未',
  });
  const [automaticUpdatePreferences, setAutomaticUpdatePreferences] =
    useState<AutomaticUpdatePreferences>(
      DEFAULT_AUTOMATIC_UPDATE_PREFERENCES,
    );
  const [captureTimeoutSeconds, setCaptureTimeoutSeconds] = useState(
    DEFAULT_CAPTURE_TIMEOUT_SECONDS,
  );

  const refresh = useCallback(() => {
    const provider = getEnabledProviderConfiguration();
    setProviderForm(current => ({
      ...current,
      baseUrl: provider?.baseUrl ?? current.baseUrl,
      modelName: provider?.modelName ?? current.modelName,
      temperature:
        provider === undefined || provider === null
          ? current.temperature
          : String(provider.temperature),
    }));
    setRepositoryForm(readRepositorySettings());
    setBackupStatus(getBackupStatus());
    setAutomaticUpdatePreferences(readAutomaticUpdatePreferences());
    setCaptureTimeoutSeconds(readCaptureTimeoutSeconds());
    const lastSynchronization = getSetting('last_synchronization_at');
    setLocalInformation({
      deviceIdentifier: getDeviceIdentifier(),
      installedVersionCode: getSetting('current_version_code') ?? '1',
      releaseEtag: getSetting('release_etag') ?? '未缓存',
      lastSynchronizationAt:
        lastSynchronization === null
          ? '从未'
          : new Date(Number(lastSynchronization)).toLocaleString(),
    });
    hasApiKey(provider?.identifier ?? DEFAULT_PROVIDER_IDENTIFIER)
      .then(setHasCredential)
      .catch(() => setHasCredential(false));
    inspectCloudConfiguration()
      .then(setCloudStatus)
      .catch(() => setCloudStatus(null));
    listBackupFiles()
      .then(setBackupFiles)
      .catch(() => setBackupFiles([]));
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const handleChangeCaptureTimeout = useCallback(
    (seconds: number) => {
      try {
        saveCaptureTimeoutSeconds(seconds);
        setCaptureTimeoutSeconds(seconds);
        onMessage(`识别超时已设为 ${seconds} 秒`);
      } catch (error) {
        onMessage(error instanceof Error ? error.message : '保存识别超时失败');
      }
    },
    [onMessage],
  );

  const handleSaveProvider = useCallback(async () => {
    try {
      await saveCloudProviderSettings({
        baseUrl: providerForm.baseUrl,
        modelName: providerForm.modelName,
        apiKey: providerForm.apiKey,
      });
      setLocalMessage('模型配置已保存，API Key 存入系统钥匙串');
      setProviderForm(current => ({ ...current, apiKey: '' }));
      setConnectivityResult(null);
      refresh();
      onMessage('云端模型配置已更新');
    } catch (error) {
      setLocalMessage(error instanceof Error ? error.message : '配置保存失败');
    }
  }, [onMessage, providerForm, refresh]);

  const handleTestConnectivity = useCallback(async () => {
    setIsTestingConnectivity(true);
    setConnectivityResult(null);
    try {
      const result = await testConfiguredCloudModel();
      setConnectivityResult(result);
      setLocalMessage(
        result.isSuccess
          ? '连通性测试通过，云端模型可以正常调用'
          : `连通性测试失败：${result.message}`,
      );
    } catch (error) {
      setLocalMessage(
        error instanceof Error ? error.message : '连通性测试执行失败',
      );
    } finally {
      setIsTestingConnectivity(false);
      refresh();
    }
  }, [refresh]);

  const handleSaveRepository = useCallback(() => {
    saveRepositorySettings(repositoryForm.owner, repositoryForm.repository);
    setLocalMessage('GitHub 仓库信息已保存，首页可直接检查更新');
    onMessage('GitHub 仓库信息已更新');
  }, [onMessage, repositoryForm]);

  const handleAutomaticUpdateChange = useCallback(
    (patch: Partial<Pick<
      AutomaticUpdatePreferences,
      | 'automaticCheckEnabled'
      | 'automaticDownloadEnabled'
      | 'downloadOnlyOnWifi'
    >>) => {
      const next = saveAutomaticUpdatePreferences(patch);
      setAutomaticUpdatePreferences(next);
      setLocalMessage('自动更新设置已保存');
      // 刚打开自动检查时立刻跑一次；关闭时不需要额外网络请求。
      if (patch.automaticCheckEnabled === true) {
        onAutomaticUpdateSettingsChanged();
      }
    },
    [onAutomaticUpdateSettingsChanged],
  );

  const handleClearSkippedVersion = useCallback(() => {
    clearSkippedAutomaticReleaseVersion();
    const next = readAutomaticUpdatePreferences();
    setAutomaticUpdatePreferences(next);
    setLocalMessage('已清除跳过的版本');
    onAutomaticUpdateSettingsChanged();
  }, [onAutomaticUpdateSettingsChanged]);

  const handleExport = useCallback(async () => {
    setIsExporting(true);
    try {
      const result = await exportBackupArchive();
      setLocalMessage(
        `已导出 ${result.recordCount} 条记录、${result.attachmentCount} 个附件到 ${result.filePath}`,
      );
      refresh();
    } catch (error) {
      setLocalMessage(error instanceof Error ? error.message : '导出失败');
    } finally {
      setIsExporting(false);
    }
  }, [refresh]);

  const handleImport = useCallback(async () => {
    if (selectedBackupFile === null) {
      setLocalMessage('请先选择一个备份文件');
      return;
    }
    setIsImporting(true);
    try {
      const result = await importBackupArchive(selectedBackupFile);
      setLocalMessage(
        `导入完成：读取 ${result.recordCount} 条记录，LWW 写入 ${result.writtenRecordCount} 条，写入附件 ${result.writtenAttachmentCount} 个`,
      );
      refresh();
      onMessage('备份导入完成');
    } catch (error) {
      setLocalMessage(error instanceof Error ? error.message : '导入失败');
    } finally {
      setIsImporting(false);
    }
  }, [onMessage, refresh, selectedBackupFile]);

  return (
    <ScrollView
      style={[applicationStyles.container, { backgroundColor: palette.background }]}
      contentContainerStyle={applicationStyles.content}>
      <PageHeader
        title="设置"
        subtitle="档案管理 · 云端模型 · 更新 · 备份 · 权限"
        isDarkMode={isDarkMode}
      />

      <PermissionCenter isDarkMode={isDarkMode} />

      <SectionTitle isDarkMode={isDarkMode}>学科与学生</SectionTitle>
      <Card isDarkMode={isDarkMode} compact tone="primary">
        <Text style={[applicationStyles.note, { color: palette.textSubtle }]}>
          按学生隔离错题、复习与统计，按学科筛选与分组。档案改动会随局域网同步传播；「当前学生 / 当前学科」只保存在本机。
        </Text>
        <ActionButton
          label="管理学科与学生档案"
          icon="▦"
          onPress={onOpenDimensionManagement}
          tone="secondary"
          isDarkMode={isDarkMode}
        />
      </Card>

      <SectionTitle isDarkMode={isDarkMode}>局域网同步</SectionTitle>
      <Card isDarkMode={isDarkMode} compact tone="info">
        <Text style={[applicationStyles.note, { color: palette.textSubtle }]}>
          同一 WiFi 下临时启服务，用六位 PIN 配对后同步错题、复习记录与附件；两端需保持前台运行。
        </Text>
        <ActionButton
          label="打开局域网同步"
          icon="⇄"
          onPress={onOpenSynchronization}
          tone="secondary"
          isDarkMode={isDarkMode}
        />
      </Card>

      <SectionTitle isDarkMode={isDarkMode}>云端模型</SectionTitle>
      <TextField
        label="服务地址（OpenAI 兼容 /v1，或完整 chat/completions 地址）"
        value={providerForm.baseUrl}
        onChangeText={baseUrl =>
          setProviderForm(current => ({ ...current, baseUrl }))
        }
        placeholder="https://api.example.com/v1"
        keyboardType="url"
        isDarkMode={isDarkMode}
      />
      <TextField
        label="模型名称"
        value={providerForm.modelName}
        onChangeText={modelName =>
          setProviderForm(current => ({ ...current, modelName }))
        }
        placeholder="多模态模型名称"
        isDarkMode={isDarkMode}
      />
      <TextField
        label="API Key（留空表示沿用已保存凭据）"
        value={providerForm.apiKey}
        onChangeText={apiKey =>
          setProviderForm(current => ({ ...current, apiKey }))
        }
        secureTextEntry
        isDarkMode={isDarkMode}
      />
      <Card isDarkMode={isDarkMode}>
        <StatusLine
          label="凭据状态"
          value={hasCredential ? '已保存' : '未保存'}
          isDarkMode={isDarkMode}
        />
        <StatusLine label="温度" value={providerForm.temperature} isDarkMode={isDarkMode} />
        <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
          当前系统提示词（可同步配置，节选）：{STRUCTURE_PROBLEM_SYSTEM_PROMPT.slice(0, 80)}…
        </Text>
      </Card>
      <ActionButton label="保存模型配置" onPress={handleSaveProvider} />

      <SectionTitle isDarkMode={isDarkMode}>识别超时</SectionTitle>
      <Card isDarkMode={isDarkMode}>
        <StatusLine
          label="当前上限"
          value={`${captureTimeoutSeconds} 秒`}
          isDarkMode={isDarkMode}
        />
        <View style={applicationStyles.chipRow}>
          {CAPTURE_TIMEOUT_SECONDS_OPTIONS.map(seconds => (
            <ChoiceChip
              key={seconds}
              label={`${seconds} 秒`}
              isSelected={captureTimeoutSeconds === seconds}
              onPress={() => handleChangeCaptureTimeout(seconds)}
              isDarkMode={isDarkMode}
            />
          ))}
        </View>
        <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
          推理型视觉模型整页识别较慢，可调长上限；等待期间首页会显示已用时，并可随时点「取消识别」。超时后照片保留并退回手动录入，不会丢图。此设置只保存在本机，不参与局域网同步。
        </Text>
      </Card>

      <SectionTitle isDarkMode={isDarkMode}>大模型连通性测试</SectionTitle>
      <Card isDarkMode={isDarkMode}>
        <StatusLine
          label="配置状态"
          value={
            cloudStatus === null
              ? '检查中'
              : cloudStatus.isReady
                ? `已就绪 · ${cloudStatus.modelName ?? ''}`
                : '未就绪'
          }
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="钥匙串凭据"
          value={
            cloudStatus === null
              ? '检查中'
              : cloudStatus.hasCredential
                ? '已保存'
                : '未保存'
          }
          isDarkMode={isDarkMode}
        />
        {cloudStatus?.isReady === false ? (
          <MessageText isDarkMode={isDarkMode} tone="error">
            {cloudStatus.message}
          </MessageText>
        ) : null}
        <MessageText isDarkMode={isDarkMode}>
          只发一条极短文本请求，不上传任何题目图片、不写业务数据、不产生复习记录，15 秒超时。
        </MessageText>
      </Card>
      <ActionButton
        label={isTestingConnectivity ? '正在测试…' : '测试模型连通性'}
        onPress={handleTestConnectivity}
        disabled={isTestingConnectivity}
      />
      {connectivityResult !== null ? (
        <Card isDarkMode={isDarkMode}>
          <StatusLine
            label="结果"
            value={connectivityResult.isSuccess ? '连接成功' : '连接失败'}
            isDarkMode={isDarkMode}
          />
          <StatusLine
            label="耗时"
            value={`${(connectivityResult.durationMilliseconds / 1000).toFixed(2)} 秒`}
            isDarkMode={isDarkMode}
          />
          <StatusLine
            label="HTTP 状态"
            value={
              connectivityResult.httpStatus === null
                ? '未发出请求'
                : String(connectivityResult.httpStatus)
            }
            isDarkMode={isDarkMode}
          />
          <StatusLine
            label="请求模型"
            value={connectivityResult.requestedModelName || '未配置'}
            isDarkMode={isDarkMode}
          />
          <StatusLine
            label="返回模型"
            value={connectivityResult.respondedModelName ?? '未返回'}
            isDarkMode={isDarkMode}
          />
          <StatusLine
            label="结束原因"
            value={connectivityResult.finishReason ?? '未返回'}
            isDarkMode={isDarkMode}
          />
          <StatusLine
            label="失败分类"
            value={connectivityResult.reason ?? '无'}
            isDarkMode={isDarkMode}
          />
          <StatusLine
            label="接口地址"
            value={connectivityResult.endpoint || '未配置'}
            isDarkMode={isDarkMode}
          />
          {connectivityResult.responsePreview !== null ? (
            <MessageText isDarkMode={isDarkMode}>
              返回内容：{connectivityResult.responsePreview}
            </MessageText>
          ) : null}
          <MessageText
            isDarkMode={isDarkMode}
            tone={connectivityResult.isSuccess ? 'success' : 'error'}>
            {connectivityResult.message}
          </MessageText>
        </Card>
      ) : null}

      <SectionTitle isDarkMode={isDarkMode}>GitHub 自更新</SectionTitle>
      <TextField
        label="仓库所有者"
        value={repositoryForm.owner}
        onChangeText={owner =>
          setRepositoryForm(current => ({ ...current, owner }))
        }
        isDarkMode={isDarkMode}
      />
      <TextField
        label="仓库名"
        value={repositoryForm.repository}
        onChangeText={repository =>
          setRepositoryForm(current => ({ ...current, repository }))
        }
        isDarkMode={isDarkMode}
      />
      <ActionButton label="保存仓库信息" onPress={handleSaveRepository} />

      <Card isDarkMode={isDarkMode}>
        <ToggleRow
          label="自动检查最新版本"
          description="冷启动、回到前台和前台轮询时按间隔检查 GitHub /releases/latest；ETag 条件请求避免触发限流"
          value={automaticUpdatePreferences.automaticCheckEnabled}
          onValueChange={value =>
            handleAutomaticUpdateChange({ automaticCheckEnabled: value })
          }
          isDarkMode={isDarkMode}
        />
        <ToggleRow
          label="发现新版本后自动下载"
          description="关闭后只在首页提示，由你手动点下载"
          value={automaticUpdatePreferences.automaticDownloadEnabled}
          onValueChange={value =>
            handleAutomaticUpdateChange({ automaticDownloadEnabled: value })
          }
          isDarkMode={isDarkMode}
        />
        <ToggleRow
          label="仅在 WiFi 下自动下载"
          description="APK 约百 MB，蜂窝网络下会等待 WiFi；已下载且校验通过的包会复用，不重复下载"
          value={automaticUpdatePreferences.downloadOnlyOnWifi}
          onValueChange={value =>
            handleAutomaticUpdateChange({ downloadOnlyOnWifi: value })
          }
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="已安装 versionCode"
          value={localInformation.installedVersionCode}
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="上次自动检查"
          value={describeLastAutomaticCheck(automaticUpdatePreferences)}
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="检查间隔"
          value={`${Math.round(
            automaticUpdatePreferences.checkIntervalMilliseconds / 3_600_000,
          )} 小时（失败后 1 小时重试）`}
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="跳过的版本"
          value={
            automaticUpdatePreferences.skippedVersionCode > 0
              ? `versionCode ${automaticUpdatePreferences.skippedVersionCode}`
              : '无'
          }
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="Release ETag"
          value={localInformation.releaseEtag}
          isDarkMode={isDarkMode}
        />
      </Card>
      <ActionButton
        label="清除跳过的版本并重新检查"
        onPress={handleClearSkippedVersion}
        tone="secondary"
      />
      <MessageText isDarkMode={isDarkMode}>
        Android 不允许静默安装：自动流程的终点是校验 SHA-256 后唤起系统安装器，仍需在系统弹窗里确认。更新包必须与已装版本使用同一签名，否则无法覆盖安装。
      </MessageText>

      <SectionTitle isDarkMode={isDarkMode}>本地备份</SectionTitle>
      <Card isDarkMode={isDarkMode}>
        <StatusLine
          label="同步游标"
          value={String(backupStatus?.cursor ?? 0)}
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="上次导出"
          value={
            backupStatus?.lastExportedAt == null
              ? '从未'
              : new Date(backupStatus.lastExportedAt).toLocaleString()
          }
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="上次导入"
          value={
            backupStatus?.lastImportedAt == null
              ? '从未'
              : new Date(backupStatus.lastImportedAt).toLocaleString()
          }
          isDarkMode={isDarkMode}
        />
        <MessageText isDarkMode={isDarkMode}>
          备份目录：{BACKUP_DIRECTORY}
        </MessageText>
        <MessageText isDarkMode={isDarkMode}>
          归档为单个 JSON 文件（记录 + 附件 base64），导入按 LWW 合并而非整库覆盖。请自行把文件复制到其它设备或网盘。
        </MessageText>
      </Card>
      <ActionButton
        label={isExporting ? '正在导出…' : '导出本机备份'}
        onPress={handleExport}
        disabled={isExporting}
      />
      {backupFiles.length === 0 ? (
        <MessageText isDarkMode={isDarkMode}>备份目录里还没有归档文件</MessageText>
      ) : (
        backupFiles.map(filePath => (
          <TouchableOpacity
            key={filePath}
            style={[
              applicationStyles.listItem,
              {
                backgroundColor: palette.surface,
                borderColor:
                  selectedBackupFile === filePath
                    ? palette.primary
                    : palette.border,
              },
            ]}
            onPress={() => setSelectedBackupFile(filePath)}>
            <Text
              style={[applicationStyles.listItemMeta, { color: palette.text }]}
              numberOfLines={1}
              ellipsizeMode="middle">
              {filePath}
            </Text>
          </TouchableOpacity>
        ))
      )}
      <ActionButton
        label={isImporting ? '正在导入…' : '导入选中的备份'}
        onPress={handleImport}
        disabled={isImporting || selectedBackupFile === null}
        tone="secondary"
      />

      <SectionTitle isDarkMode={isDarkMode}>本机信息</SectionTitle>
      <Card isDarkMode={isDarkMode}>
        <StatusLine
          label="设备标识"
          value={localInformation.deviceIdentifier}
          isDarkMode={isDarkMode}
        />
        <StatusLine
          label="最近同步"
          value={localInformation.lastSynchronizationAt}
          isDarkMode={isDarkMode}
        />
        <MessageText isDarkMode={isDarkMode}>
          数据全部保存在本机，没有账号体系和云端数据库。API Key 只存系统钥匙串，不写入 SQLite，也不写同步日志。
        </MessageText>
      </Card>

      {localMessage !== null ? (
        <MessageText isDarkMode={isDarkMode}>{localMessage}</MessageText>
      ) : null}
    </ScrollView>
  );
}
