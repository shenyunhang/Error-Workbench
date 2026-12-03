import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  SafeAreaView,
  Text,
  TouchableOpacity,
  useColorScheme,
  View,
} from 'react-native';
import { initializeDatabase } from '../data/database/migrations';
import {
  captureAndStoreAllProblems,
  captureManualProblemCandidates,
  captureProblemCandidates,
  type CaptureCandidateBatch,
  type CaptureScope,
  type CaptureSource,
} from '../feature/capture/capturePipeline';
import { inspectCloudConfiguration } from '../feature/artificial_intelligence/cloudConfiguration';
import { refreshInstalledVersionCode } from '../feature/update/updateFlow';
import { useAutomaticUpdate } from './useAutomaticUpdate';
import { MessageText, usePalette } from './components';
import AiChatScreen from './screens/AiChatScreen';
import CaptureReviewScreen from './screens/CaptureReviewScreen';
import HomeScreen from './screens/HomeScreen';
import LibraryScreen from './screens/LibraryScreen';
import ProblemDetailScreen from './screens/ProblemDetailScreen';
import ReviewScreen from './screens/ReviewScreen';
import SettingsScreen from './screens/SettingsScreen';
import StatisticsScreen from './screens/StatisticsScreen';
import SynchronizationScreen from './screens/SynchronizationScreen';
import { applicationStyles } from './styles';

type TabKey =
  | 'home'
  | 'library'
  | 'review'
  | 'statistics'
  | 'synchronization'
  | 'settings';

const TAB_DEFINITIONS: Array<{ key: TabKey; icon: string; label: string }> = [
  { key: 'home', icon: '⌂', label: '首页' },
  { key: 'library', icon: '▤', label: '错题库' },
  { key: 'review', icon: '↻', label: '复习' },
  { key: 'statistics', icon: '▦', label: '统计' },
  { key: 'synchronization', icon: '⇄', label: '同步' },
  { key: 'settings', icon: '⚙', label: '设置' },
];

interface ActiveConversation {
  problemIdentifier: string;
  conversationIdentifier: string | null;
}

export default function WorkbenchApp() {
  const isDarkMode = useColorScheme() === 'dark';
  const palette = usePalette(isDarkMode);
  const [activeTab, setActiveTab] = useState<TabKey>('home');
  const [detailIdentifier, setDetailIdentifier] = useState<string | null>(null);
  const [captureBatch, setCaptureBatch] =
    useState<CaptureCandidateBatch | null>(null);
  const [activeConversation, setActiveConversation] =
    useState<ActiveConversation | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [isCapturing, setIsCapturing] = useState(false);
  const [captureElapsedSeconds, setCaptureElapsedSeconds] = useState(0);
  const [canCancelCapture, setCanCancelCapture] = useState(false);
  const [capturePhase, setCapturePhase] = useState<
    'idle' | 'camera' | 'cloud' | 'quick'
  >('idle');
  const captureControllerRef = useRef<AbortController | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [initializationError, setInitializationError] = useState<string | null>(
    null,
  );
  // 自动更新要读数据库配置与真实 versionCode，必须等启动初始化完成再开启。
  const [startupReady, setStartupReady] = useState(false);

  const notifyDataChanged = useCallback(() => {
    setRefreshVersion(current => current + 1);
  }, []);

  useEffect(() => {
    try {
      initializeDatabase();
      refreshInstalledVersionCode()
        .then(() => {
          notifyDataChanged();
          setStartupReady(true);
        })
        .catch(() => {
          notifyDataChanged();
          setStartupReady(true);
        });
    } catch (error) {
      setInitializationError(
        error instanceof Error ? error.message : '本地数据库初始化失败',
      );
    }
  }, [notifyDataChanged]);

  const automaticUpdate = useAutomaticUpdate(startupReady);

  // 识别等待期间每秒刷新已用时，让用户知道请求仍在进行、还剩多少上限。
  useEffect(() => {
    if (!isCapturing) {
      setCaptureElapsedSeconds(0);
      return undefined;
    }
    const startedAt = Date.now();
    const timer = setInterval(() => {
      setCaptureElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, [isCapturing]);

  const handleCancelCapture = useCallback(() => {
    const controller = captureControllerRef.current;
    if (controller === null) {
      return;
    }
    controller.abort();
    setMessage('正在取消识别…');
  }, []);

  const handleCapture = useCallback(
    async (
      source: CaptureSource,
      skipReview: boolean,
      scope: CaptureScope,
    ) => {
      setIsCapturing(true);
      setCapturePhase('camera');
      const controller = new AbortController();
      captureControllerRef.current = controller;
      setCanCancelCapture(true);
      try {
        // 配置检查放在打开相机之前：没配置时不再让用户白拍一张。
        const cloudStatus = await inspectCloudConfiguration();
        if (skipReview) {
          if (!cloudStatus.isReady) {
            setMessage(`快速录入需要云端模型：${cloudStatus.message}`);
            setActiveTab('settings');
            return;
          }
          setCapturePhase('quick');
          setMessage('正在识别并直接入库…');
          const result = await captureAndStoreAllProblems(
            source,
            scope,
            controller.signal,
          );
          setMessage(`已直接录入 ${result.problemIdentifiers.length} 道题`);
          notifyDataChanged();
          return;
        }
        if (!cloudStatus.isReady) {
          setCanCancelCapture(false);
          setMessage('正在打开相机…将进入手动录入（照片会保留）');
          const batch = await captureManualProblemCandidates(source, scope);
          setCaptureBatch(batch);
          setMessage(null);
          return;
        }
        setCapturePhase('cloud');
        setMessage('正在调用云端模型分割并识别题目…');
        const batch = await captureProblemCandidates(source, undefined, {
          scope,
          signal: controller.signal,
        });
        setCaptureBatch(batch);
        setMessage(null);
      } catch (error) {
        setMessage(error instanceof Error ? error.message : '录入失败');
      } finally {
        captureControllerRef.current = null;
        setCanCancelCapture(false);
        setCapturePhase('idle');
        setIsCapturing(false);
      }
    },
    [notifyDataChanged],
  );

  const handleManualCapture = useCallback(
    async (source: CaptureSource, scope: CaptureScope) => {
      setIsCapturing(true);
      setCapturePhase('camera');
      setMessage('正在打开相机…手动录入不会调用云端模型');
      try {
        const batch = await captureManualProblemCandidates(source, scope);
        setCaptureBatch(batch);
        setMessage(null);
      } catch (error) {
        setMessage(error instanceof Error ? error.message : '录入失败');
      } finally {
        setCapturePhase('idle');
        setIsCapturing(false);
      }
    },
    [],
  );

  const handleOpenAiChat = useCallback(
    (problemIdentifier: string, conversationIdentifier: string | null) => {
      setActiveConversation({ problemIdentifier, conversationIdentifier });
    },
    [],
  );

  const handleCaptureCommitted = useCallback(
    (problemCount: number) => {
      setCaptureBatch(null);
      setMessage(`已录入 ${problemCount} 道题，可在错题库继续校对`);
      setActiveTab('library');
      notifyDataChanged();
    },
    [notifyDataChanged],
  );

  const handleOpenDetail = useCallback((problemIdentifier: string) => {
    setDetailIdentifier(problemIdentifier);
  }, []);

  const renderActiveScreen = () => {
    if (activeConversation !== null) {
      return (
        <AiChatScreen
          isDarkMode={isDarkMode}
          problemIdentifier={activeConversation.problemIdentifier}
          conversationIdentifier={activeConversation.conversationIdentifier}
          onBack={() => setActiveConversation(null)}
          onMessage={setMessage}
        />
      );
    }
    if (captureBatch !== null) {
      return (
        <CaptureReviewScreen
          isDarkMode={isDarkMode}
          batch={captureBatch}
          onCancel={() => setCaptureBatch(null)}
          onCommitted={handleCaptureCommitted}
        />
      );
    }
    if (detailIdentifier !== null) {
      return (
        <ProblemDetailScreen
          isDarkMode={isDarkMode}
          problemIdentifier={detailIdentifier}
          onBack={() => setDetailIdentifier(null)}
          onDataChanged={notifyDataChanged}
          onMessage={setMessage}
          onOpenAiChat={handleOpenAiChat}
        />
      );
    }

    switch (activeTab) {
      case 'library':
        return (
          <LibraryScreen
            isDarkMode={isDarkMode}
            refreshVersion={refreshVersion}
            onOpenDetail={handleOpenDetail}
            onMessage={setMessage}
          />
        );
      case 'review':
        return (
          <ReviewScreen
            isDarkMode={isDarkMode}
            refreshVersion={refreshVersion}
            onDataChanged={notifyDataChanged}
            onMessage={setMessage}
            onOpenDetail={handleOpenDetail}
          />
        );
      case 'statistics':
        return (
          <StatisticsScreen
            isDarkMode={isDarkMode}
            refreshVersion={refreshVersion}
            onMessage={setMessage}
          />
        );
      case 'synchronization':
        return (
          <SynchronizationScreen
            isDarkMode={isDarkMode}
            onDataChanged={notifyDataChanged}
            onMessage={setMessage}
          />
        );
      case 'settings':
        return (
          <SettingsScreen
            isDarkMode={isDarkMode}
            onMessage={setMessage}
            onAutomaticUpdateSettingsChanged={automaticUpdate.checkNow}
          />
        );
      default:
        return (
          <HomeScreen
            isDarkMode={isDarkMode}
            isCapturing={isCapturing}
            captureElapsedSeconds={captureElapsedSeconds}
            capturePhase={capturePhase}
            canCancelCapture={canCancelCapture}
            onCancelCapture={handleCancelCapture}
            refreshVersion={refreshVersion}
            onCapture={handleCapture}
            onManualCapture={handleManualCapture}
            onMessage={setMessage}
            onOpenPermissionGuide={() => setActiveTab('settings')}
            onOpenProviderSettings={() => setActiveTab('settings')}
            automaticUpdate={automaticUpdate}
          />
        );
    }
  };

  const isOverlayVisible =
    captureBatch !== null ||
    detailIdentifier !== null ||
    activeConversation !== null;

  return (
    <SafeAreaView
      style={[
        applicationStyles.container,
        { backgroundColor: palette.background },
      ]}>
      {initializationError !== null ? (
        <MessageText isDarkMode={isDarkMode} tone="error">
          {initializationError}
        </MessageText>
      ) : null}
      {message !== null && !isOverlayVisible ? (
        <View style={applicationStyles.messageContainer}>
          <MessageText isDarkMode={isDarkMode}>{message}</MessageText>
        </View>
      ) : null}

      <View style={applicationStyles.flexFill}>{renderActiveScreen()}</View>

      {!isOverlayVisible ? (
        <View
          style={[
            applicationStyles.tabBar,
            {
              borderTopColor: palette.border,
              backgroundColor: palette.surface,
            },
          ]}>
          {TAB_DEFINITIONS.map(tab => (
            <TouchableOpacity
              key={tab.key}
              style={applicationStyles.tabItem}
              onPress={() => {
                setActiveTab(tab.key);
                setMessage(null);
              }}>
              <Text
                style={[
                  applicationStyles.tabIcon,
                  {
                    color:
                      activeTab === tab.key ? palette.primary : palette.mutedText,
                  },
                ]}>
                {tab.icon}
              </Text>
              <Text
                style={[
                  applicationStyles.tabLabel,
                  {
                    color:
                      activeTab === tab.key ? palette.primary : palette.mutedText,
                  },
                ]}>
                {tab.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}
    </SafeAreaView>
  );
}
