import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import { getEnabledProviderConfiguration } from '../../../data/database/repository';
import { readApiKey } from '../../../data/secure_storage';
import {
  inspectCloudConfiguration,
  testConfiguredCloudModel,
  type CloudConfigurationStatus,
} from '../../../feature/artificial_intelligence/cloudConfiguration';
import {
  describeConnectivityFailureReason,
  type ConnectivityTestResult,
} from '../../../feature/artificial_intelligence/connectivityTest';
import { STRUCTURE_PROBLEM_SYSTEM_PROMPT } from '../../../feature/artificial_intelligence/prompts';
import {
  CAPTURE_TIMEOUT_SECONDS_OPTIONS,
  DEFAULT_CAPTURE_TIMEOUT_SECONDS,
  readCaptureTimeoutSeconds,
  saveCaptureTimeoutSeconds,
} from '../../../feature/settings/capturePreferences';
import {
  DEFAULT_PROVIDER_IDENTIFIER,
  applyProviderConfigurationTransfer,
  readProviderConfigurationTransfer,
  saveCloudProviderSettings,
} from '../../../feature/settings/providerSettings';
import {
  ActionButton,
  Card,
  ChoiceChip,
  MessageText,
  SectionTitle,
  StatusLine,
  TextField,
  usePalette,
} from '../../components';
import { HandwritingRemovalSettingsCard } from '../../HandwritingRemovalSettingsCard';
import { applicationStyles } from '../../styles';

interface AiSettingsProps {
  isDarkMode: boolean;
  onMessage: (message: string) => void;
}

function CloudModelConfigurationSection({
  isDarkMode,
  onMessage,
}: AiSettingsProps) {
  const palette = usePalette(isDarkMode);
  const [providerForm, setProviderForm] = useState({
    baseUrl: '',
    modelName: '',
    apiKey: '',
    temperature: '0.2',
  });
  const [isTestingConnectivity, setIsTestingConnectivity] = useState(false);
  const [connectivityResult, setConnectivityResult] =
    useState<ConnectivityTestResult | null>(null);
  const [cloudStatus, setCloudStatus] =
    useState<CloudConfigurationStatus | null>(null);
  const [localMessage, setLocalMessage] = useState<string | null>(null);
  const [hasCredential, setHasCredential] = useState(false);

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
    // 凭据明文回填到输入框：用户能直接看到并编辑已保存的 API Key。
    readApiKey(provider?.identifier ?? DEFAULT_PROVIDER_IDENTIFIER)
      .then(savedKey => {
        setHasCredential(savedKey !== null);
        setProviderForm(current => ({
          ...current,
          apiKey: savedKey ?? current.apiKey,
        }));
      })
      .catch(() => setHasCredential(false));
    inspectCloudConfiguration()
      .then(setCloudStatus)
      .catch(() => setCloudStatus(null));
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const handleSaveProvider = useCallback(async () => {
    try {
      await saveCloudProviderSettings({
        baseUrl: providerForm.baseUrl,
        modelName: providerForm.modelName,
        apiKey: providerForm.apiKey,
      });
      setLocalMessage('模型配置已保存，API Key 明文显示在输入框中');
      setConnectivityResult(null);
      refresh();
      onMessage('云端模型配置已更新');
    } catch (error) {
      setLocalMessage(error instanceof Error ? error.message : '配置保存失败');
    }
  }, [onMessage, providerForm, refresh]);

  const handleCopyProviderConfiguration = useCallback(async () => {
    try {
      const serialized = await readProviderConfigurationTransfer();
      Clipboard.setString(serialized);
      setLocalMessage(
        '服务地址、模型名称与 API Key（明文）已复制到剪贴板；剪贴板是系统共享区域，请注意不要粘贴到不受信任的地方',
      );
      onMessage('大模型配置已复制到剪贴板');
    } catch (error) {
      setLocalMessage(error instanceof Error ? error.message : '配置导出失败');
    }
  }, [onMessage]);

  const handlePasteProviderConfiguration = useCallback(async () => {
    try {
      const text = await Clipboard.getString();
      const transfer = await applyProviderConfigurationTransfer(text);
      setLocalMessage(
        `已导入大模型配置：${transfer.modelName}${
          transfer.apiKey.trim().length > 0 ? '（含 API Key）' : '（未包含 API Key）'
        }`,
      );
      setConnectivityResult(null);
      refresh();
      onMessage('大模型配置已从剪贴板导入');
    } catch (error) {
      setLocalMessage(error instanceof Error ? error.message : '配置导入失败');
    }
  }, [onMessage, refresh]);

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

  return (
    <>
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
        label="API Key（明文显示，已保存的凭据会自动回填）"
        value={providerForm.apiKey}
        onChangeText={apiKey =>
          setProviderForm(current => ({ ...current, apiKey }))
        }
        isDarkMode={isDarkMode}
      />
      <Card isDarkMode={isDarkMode}>
        <StatusLine
          label="凭据状态"
          value={hasCredential ? '已保存 · 明文显示于上方' : '未保存'}
          isDarkMode={isDarkMode}
        />
        <StatusLine label="温度" value={providerForm.temperature} isDarkMode={isDarkMode} />
        <Text style={[applicationStyles.note, { color: palette.mutedText }]}>
          当前系统提示词（可同步配置，节选）：{STRUCTURE_PROBLEM_SYSTEM_PROMPT.slice(0, 80)}…
        </Text>
      </Card>
      <ActionButton label="保存模型配置" onPress={handleSaveProvider} />
      <View style={applicationStyles.compactButtonRow}>
        <ActionButton
          label="复制配置到剪贴板"
          onPress={handleCopyProviderConfiguration}
          tone="secondary"
          size="small"
          isDarkMode={isDarkMode}
        />
        <ActionButton
          label="从剪贴板导入配置"
          onPress={handlePasteProviderConfiguration}
          tone="secondary"
          size="small"
          isDarkMode={isDarkMode}
        />
      </View>
      <MessageText isDarkMode={isDarkMode}>
        导出内容只有服务地址、模型名称和 API Key 明文三项（不含温度与系统提示词），可用系统剪贴板粘到另一台设备再导入，导入时对方原有的温度与提示词保持不变；剪贴板由所有应用共享，用完建议复制其它内容覆盖。局域网同步也会把配置与凭据一起经加密信封发给已配对设备。
      </MessageText>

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
            value={describeConnectivityFailureReason(connectivityResult.reason)}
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

      {localMessage !== null ? (
        <MessageText isDarkMode={isDarkMode}>{localMessage}</MessageText>
      ) : null}
    </>
  );
}

/** 去手写实验开关与识别超时：都算影响大模型识别效果的设置，收在 AI 设置里。 */
function RecognitionEffectSection({
  isDarkMode,
  onMessage,
}: AiSettingsProps) {
  const palette = usePalette(isDarkMode);
  const [captureTimeoutSeconds, setCaptureTimeoutSeconds] = useState(
    DEFAULT_CAPTURE_TIMEOUT_SECONDS,
  );

  useEffect(() => {
    setCaptureTimeoutSeconds(readCaptureTimeoutSeconds());
  }, []);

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

  return (
    <>
      <SectionTitle isDarkMode={isDarkMode}>去手写（实验）</SectionTitle>
      <HandwritingRemovalSettingsCard isDarkMode={isDarkMode} onMessage={onMessage} />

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
          推理型视觉模型整页识别较慢，可调长上限；识别超时从照片上传完成后开始计时，上传阶段按同一秒数单独计时（上传超时会单独提示）。等待期间录入页会显示已用时与进度条，并可随时点「取消识别」。超时后照片保留并退回手动录入，不会丢图。此设置只保存在本机，不参与局域网同步。
        </Text>
      </Card>
    </>
  );
}

/** AI 设置：模型配置、连通性测试与影响识别效果的实验开关、超时都在同一页。 */
export default function AiSettings({
  isDarkMode,
  onMessage,
}: AiSettingsProps) {
  return (
    <>
      <CloudModelConfigurationSection
        isDarkMode={isDarkMode}
        onMessage={onMessage}
      />
      <RecognitionEffectSection isDarkMode={isDarkMode} onMessage={onMessage} />
    </>
  );
}
