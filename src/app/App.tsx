/* eslint-disable react-native/no-inline-styles -- 全局提示条与导航选中态随主题色动态着色。 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  StatusBar,
  Text,
  TouchableOpacity,
  useColorScheme,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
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
import { useRealtimeSynchronization } from './useRealtimeSynchronization';
import { useDimensions } from './DimensionContext';
import { DimensionDrawer } from './DimensionDrawer';
import { DimensionSummaryBar } from './DimensionSummaryBar';
import { MessageText, usePalette } from './components';
import { RADIUS, SPACING } from './styles';
import AiChatScreen from './screens/AiChatScreen';
import CaptureReviewScreen from './screens/CaptureReviewScreen';
import DimensionManagementScreen from './screens/DimensionManagementScreen';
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
  | 'dimensions'
  | 'settings';

/** 手机端保持五个常规 tab；局域网同步收进设置页，避免六项挤压。 */
const TAB_DEFINITIONS: Array<{ key: TabKey; icon: string; label: string }> = [
  { key: 'home', icon: '⌂', label: '首页' },
  { key: 'library', icon: '▤', label: '错题库' },
  { key: 'review', icon: '↻', label: '复习' },
  { key: 'statistics', icon: '▥', label: '统计' },
  { key: 'settings', icon: '⚙', label: '设置' },
];

/** 这四个 tab 的数据按当前学生 / 学科划分，顶部只显示只读摘要，切换统一在侧滑抽屉。 */
const DIMENSION_SUMMARY_TABS: readonly TabKey[] = [
  'home',
  'library',
  'review',
  'statistics',
];

interface ActiveConversation {
  problemIdentifier: string;
  conversationIdentifier: string | null;
}

export default function WorkbenchApp() {
  const isDarkMode = useColorScheme() === 'dark';
  const palette = usePalette(isDarkMode);
  const dimensions = useDimensions();
  const [activeTab, setActiveTab] = useState<TabKey>('home');
  const [detailIdentifier, setDetailIdentifier] = useState<string | null>(null);
  const [captureBatch, setCaptureBatch] =
    useState<CaptureCandidateBatch | null>(null);
  const [activeConversation, setActiveConversation] =
    useState<ActiveConversation | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [isDimensionDrawerVisible, setDimensionDrawerVisible] =
    useState(false);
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
      const initialization = initializeDatabase();
      if (initialization.reassignedLegacyProblemCount > 0) {
        setMessage(
          `已将 ${initialization.reassignedLegacyProblemCount} 道原有错题归入「默认学生」，可在档案管理页改名或调整归属`,
        );
      }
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
  // 配对一次之后，前台持续自动同步；进后台自动暂停，回前台自动恢复。
  const realtimeSynchronization = useRealtimeSynchronization({
    enabled: startupReady,
    onDataChanged: notifyDataChanged,
  });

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
            dimensions.captureAssignment,
          );
          setMessage(`已直接录入 ${result.problemIdentifiers.length} 道题`);
          notifyDataChanged();
          return;
        }
        if (!cloudStatus.isReady) {
          setCanCancelCapture(false);
          setMessage('正在打开相机…将进入手动录入（照片会保留）');
          const batch = await captureManualProblemCandidates(
            source,
            scope,
            dimensions.captureAssignment,
          );
          setCaptureBatch(batch);
          setMessage(null);
          return;
        }
        setCapturePhase('cloud');
        setMessage('正在调用云端模型分割并识别题目…');
        const batch = await captureProblemCandidates(source, undefined, {
          scope,
          signal: controller.signal,
          assignment: dimensions.captureAssignment,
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
    [notifyDataChanged, dimensions.captureAssignment],
  );

  const handleManualCapture = useCallback(
    async (source: CaptureSource, scope: CaptureScope) => {
      setIsCapturing(true);
      setCapturePhase('camera');
      setMessage('正在打开相机…手动录入不会调用云端模型');
      try {
        const batch = await captureManualProblemCandidates(
          source,
          scope,
          dimensions.captureAssignment,
        );
        setCaptureBatch(batch);
        setMessage(null);
      } catch (error) {
        setMessage(error instanceof Error ? error.message : '录入失败');
      } finally {
        setCapturePhase('idle');
        setIsCapturing(false);
      }
    },
    [dimensions.captureAssignment],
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

  const handleOpenSynchronization = useCallback(() => {
    setActiveTab('synchronization');
    setMessage(null);
  }, []);

  const handleOpenDimensionManagement = useCallback(() => {
    setActiveTab('dimensions');
    setMessage(null);
  }, []);

  const handleOpenDimensionDrawer = useCallback(() => {
    setDimensionDrawerVisible(true);
  }, []);

  const handleCloseDimensionDrawer = useCallback(() => {
    setDimensionDrawerVisible(false);
  }, []);

  /** 抽屉里的「＋ 新增科目」复用档案划分页，不在抽屉里再做一套表单。 */
  const handleManageDimensionsFromDrawer = useCallback(() => {
    setDimensionDrawerVisible(false);
    handleOpenDimensionManagement();
  }, [handleOpenDimensionManagement]);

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
            onMessage={setMessage}
            realtime={realtimeSynchronization}
          />
        );
      case 'dimensions':
        return (
          <DimensionManagementScreen
            isDarkMode={isDarkMode}
            onMessage={setMessage}
            onDataChanged={notifyDataChanged}
            onBack={() => setActiveTab('settings')}
          />
        );
      case 'settings':
        return (
          <SettingsScreen
            isDarkMode={isDarkMode}
            onMessage={setMessage}
            onAutomaticUpdateSettingsChanged={automaticUpdate.checkNow}
            onOpenSynchronization={handleOpenSynchronization}
            onOpenDimensionManagement={handleOpenDimensionManagement}
            automaticUpdate={automaticUpdate}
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
          />
        );
    }
  };

  const isOverlayVisible =
    captureBatch !== null ||
    detailIdentifier !== null ||
    activeConversation !== null;
  const highlightedTab: TabKey =
    activeTab === 'synchronization' || activeTab === 'dimensions'
      ? 'settings'
      : activeTab;

  return (
    <SafeAreaView
      edges={['top', 'right', 'bottom', 'left']}
      style={[
        applicationStyles.container,
        { backgroundColor: palette.background },
      ]}>
      <StatusBar barStyle={isDarkMode ? 'light-content' : 'dark-content'} />
      {initializationError !== null ? (
        <MessageText isDarkMode={isDarkMode} tone="error">
          {initializationError}
        </MessageText>
      ) : null}
      {message !== null && !isOverlayVisible ? (
        <TouchableOpacity
          style={{
            marginHorizontal: SPACING.large,
            marginTop: SPACING.small,
          }}
          onPress={() => setMessage(null)}
          activeOpacity={0.9}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: SPACING.small,
              borderRadius: RADIUS.medium,
              paddingHorizontal: SPACING.medium,
              paddingVertical: 10,
              backgroundColor: palette.primarySoft,
            }}>
            <Text style={{ color: palette.primary, fontSize: 14 }}>✦</Text>
            <Text
              style={{
                flex: 1,
                color: palette.primary,
                fontSize: 13,
                lineHeight: 18,
                fontWeight: '600',
              }}>
              {message}
            </Text>
            <Text style={{ color: palette.primary, fontSize: 13 }}>✕</Text>
          </View>
        </TouchableOpacity>
      ) : null}

      {!isOverlayVisible && DIMENSION_SUMMARY_TABS.includes(activeTab) ? (
        <DimensionSummaryBar
          isDarkMode={isDarkMode}
          onOpenDimensionDrawer={handleOpenDimensionDrawer}
        />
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
          {TAB_DEFINITIONS.map(tab => {
            const isActive = highlightedTab === tab.key;
            return (
              <TouchableOpacity
                key={tab.key}
                style={applicationStyles.tabItem}
                onPress={() => {
                  setActiveTab(tab.key);
                  setMessage(null);
                }}
                activeOpacity={0.8}>
                <View
                  style={[
                    applicationStyles.tabIconWrap,
                    {
                      backgroundColor: isActive
                        ? palette.primarySoft
                        : 'transparent',
                    },
                  ]}>
                  <Text
                    style={[
                      applicationStyles.tabIcon,
                      {
                        color: isActive ? palette.primary : palette.mutedText,
                        fontWeight: isActive ? '700' : '400',
                      },
                    ]}>
                    {tab.icon}
                  </Text>
                </View>
                <Text
                  style={[
                    applicationStyles.tabLabel,
                    {
                      color: isActive ? palette.primary : palette.mutedText,
                    },
                  ]}>
                  {tab.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      ) : null}

      {isDimensionDrawerVisible && !isOverlayVisible ? (
        <DimensionDrawer
          refreshVersion={refreshVersion}
          hasPairedPeers={realtimeSynchronization.pairedPeers.length > 0}
          lastSyncedAt={realtimeSynchronization.lastSyncedAt}
          onClose={handleCloseDimensionDrawer}
          onManageDimensions={handleManageDimensionsFromDrawer}
        />
      ) : null}
    </SafeAreaView>
  );
}
