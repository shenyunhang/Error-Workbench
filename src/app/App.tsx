/* eslint-disable react-native/no-inline-styles -- 全局提示条与导航选中态随主题色动态着色。 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AppState,
  BackHandler,
  StatusBar,
  Text,
  TouchableOpacity,
  useColorScheme,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { initializeDatabase } from '../data/database/migrations';
import {
  getSetting,
  listActiveDueTimestamps,
  searchProblems,
  setSetting,
} from '../data/database/repository';
import {
  captureManualProblemCandidates,
  captureProblemCandidates,
  reRecognizeCapturedImage,
  type CaptureCandidateBatch,
  type CaptureScope,
  type CaptureSource,
} from '../feature/capture/capturePipeline';
import { inspectCloudConfiguration } from '../feature/artificial_intelligence/cloudConfiguration';
import type { DimensionKind } from '../feature/dimensions/dimensionConstants';
import { refreshInstalledVersionCode } from '../feature/update/updateFlow';
import { useAutomaticUpdate } from './useAutomaticUpdate';
import { useRealtimeSynchronization } from './useRealtimeSynchronization';
import { useDimensions } from './DimensionContext';
import { DimensionDrawer } from './DimensionDrawer';
import { DimensionSummaryBar } from './DimensionSummaryBar';
import { ActionButton, MessageText, usePalette } from './components';
import { RADIUS, SPACING } from './styles';
import AiChatScreen from './screens/AiChatScreen';
import CaptureReviewScreen from './screens/CaptureReviewScreen';
import CaptureScreen from './screens/CaptureScreen';
import DimensionManagementScreen from './screens/DimensionManagementScreen';
import DimensionProfileEditorScreen from './screens/DimensionProfileEditorScreen';
import HomeScreen from './screens/HomeScreen';
import ImageViewerScreen from './screens/ImageViewerScreen';
import LibraryScreen from './screens/LibraryScreen';
import PrintComposerScreen from './screens/PrintComposerScreen';
import OnboardingScreen, {
  ONBOARDING_COMPLETED_SETTING_KEY,
} from './screens/OnboardingScreen';
import ProblemDetailScreen from './screens/ProblemDetailScreen';
import ReviewScreen from './screens/ReviewScreen';
import SettingsScreen from './screens/SettingsScreen';
import SettingsCategoryScreen from './screens/settings/SettingsCategoryScreen';
import SynchronizationScreen from './screens/SynchronizationScreen';
import { TAB_DEFINITIONS } from './navigationStructure';
import type { SettingsCategoryKey } from './settingsCategories';
import type { CaptureEntryMethod, CapturePhase } from './captureEntry';
import {
  EXIT_CONFIRMATION_MESSAGE,
  EXIT_CONFIRMATION_WINDOW_MS,
  INITIAL_NAVIGATION_STATE,
  describeBackTargetLabel,
  hasVisibleOverlay,
  isDimensionDrawerOpen,
  openRoute,
  replaceTopRoute,
  resolveBackAction,
  resolveHighlightedTab,
  shouldShowDimensionSummary,
  shouldShowGlobalMessage,
  switchToTab,
  topRoute,
  type BackAction,
  type ImageViewerTarget,
  type NavigationState,
} from './navigationStack';
import {
  consumeReminderLaunchTarget,
  updateReviewReminderSnapshot,
} from '../platform/reviewReminder';
import { applicationStyles } from './styles';

export default function WorkbenchApp() {
  const isDarkMode = useColorScheme() === 'dark';
  const palette = usePalette(isDarkMode);
  const dimensions = useDimensions();
  // 所有页面位置由这一条栈决定：主 tab 是底座，二级页与覆盖层记住来处。
  const [navigation, setNavigation] = useState<NavigationState>(
    INITIAL_NAVIGATION_STATE,
  );
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [isCapturing, setIsCapturing] = useState(false);
  /**
   * 计时从照片拍完 / 选完之后启动；null 表示还在相机 / 相册里，不计时。
   * 每秒刷新已用时的状态放在录入屏内部，避免整棵树在识别等待时每秒重渲染。
   */
  const [captureTimerStartedAt, setCaptureTimerStartedAt] = useState<number | null>(
    null,
  );
  /** 与本次云端请求同源的识别上限（秒）；计时未启动时为 0。 */
  const [captureTimeoutSeconds, setCaptureTimeoutSeconds] = useState(0);
  const [canCancelCapture, setCanCancelCapture] = useState(false);
  const [capturePhase, setCapturePhase] = useState<CapturePhase>('idle');
  // 重新识别会替换栈顶的校对页；换 key 才能让页面状态按新批次重新挂载。
  const [captureReviewRevision, setCaptureReviewRevision] = useState(0);
  const captureControllerRef = useRef<AbortController | null>(null);
  // 同步重入守卫：setIsCapturing 生效前的极快双击可能让两次识别同时进相机。
  const captureInFlightRef = useRef(false);
  const navigationRef = useRef(navigation);
  const lastExitPressAtRef = useRef(0);
  // 页面内的临时状态（例如错题库多选）可以先消费一次返回键；仍只有这一个订阅。
  const backInterceptorRef = useRef<(() => boolean) | null>(null);
  const exitMessageTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  navigationRef.current = navigation;
  const [message, setMessage] = useState<string | null>(null);
  const [initializationError, setInitializationError] = useState<string | null>(
    null,
  );
  // 自动更新要读数据库配置与真实 versionCode，必须等启动初始化完成再开启。
  const [startupReady, setStartupReady] = useState(false);
  /** 初始化失败时允许原地重试；initializeDatabase() 幂等，重跑不会重复迁移。 */
  const [initializationAttempt, setInitializationAttempt] = useState(0);

  const isOverlayVisible = hasVisibleOverlay(navigation);
  const highlightedTab = resolveHighlightedTab(navigation);
  const backLabel = describeBackTargetLabel(navigation);

  const notifyDataChanged = useCallback(() => {
    setRefreshVersion(current => current + 1);
  }, []);

  useEffect(() => {
    try {
      const initialization = initializeDatabase();
      setInitializationError(null);
      if (initialization.reassignedLegacyProblemCount > 0) {
        setMessage(
          `已将 ${initialization.reassignedLegacyProblemCount} 道原有错题归入「默认学生」，可在档案管理页改名或调整归属`,
        );
      }
      if (initialization.cleanedLegacyStemTextCount > 0) {
        setMessage(
          `已整理 ${initialization.cleanedLegacyStemTextCount} 道历史题干：去掉大题编号与冒号、大题要求单独一行，并清空题干公式`,
        );
      }
      if (getSetting(ONBOARDING_COMPLETED_SETTING_KEY) !== 'true') {
        const hasExistingProblems = searchProblems({ limit: 1 }).length > 0;
        setSetting(ONBOARDING_COMPLETED_SETTING_KEY, 'true');
        if (!hasExistingProblems) {
          setNavigation(current => openRoute(current, { kind: 'onboarding' }));
        }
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
  }, [initializationAttempt, notifyDataChanged]);

  // 复习提醒读取的是原生端快照，数据一变就重写一次；提醒关闭时也会写，开启后立即生效。
  useEffect(() => {
    if (!startupReady) {
      return;
    }
    try {
      updateReviewReminderSnapshot(listActiveDueTimestamps(), '');
    } catch {
      // 快照失败只影响通知里的题数，下一次数据变化会再写。
    }
  }, [refreshVersion, startupReady]);

  // 点通知进入 App 时原生端带上 open_tab=review：启动读一次，回前台再读一次。
  useEffect(() => {
    if (!startupReady) {
      return undefined;
    }
    const applyLaunchTarget = () => {
      consumeReminderLaunchTarget()
        .then(target => {
          if (target === 'review') {
            setNavigation(current => switchToTab(current, 'review'));
            setMessage(null);
          }
        })
        .catch(() => undefined);
    };
    applyLaunchTarget();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') {
        applyLaunchTarget();
      }
    });
    return () => subscription.remove();
  }, [startupReady]);

  const automaticUpdate = useAutomaticUpdate(startupReady);
  // 配对一次之后，前台持续自动同步；进后台自动暂停，回前台自动恢复。
  const realtimeSynchronization = useRealtimeSynchronization({
    enabled: startupReady,
    onDataChanged: notifyDataChanged,
    dataVersion: refreshVersion,
  });

  /** 离开录入页或校对页等于放弃这次识别：中止云端请求，不写入任何题目。 */
  const abortCaptureWhenLeaving = useCallback((action: BackAction) => {
    if (
      action.kind === 'pop' &&
      (action.closed.kind === 'capture' ||
        action.closed.kind === 'capture-review') &&
      captureControllerRef.current !== null
    ) {
      captureControllerRef.current.abort();
    }
  }, []);

  /** 系统返回键与 App 内返回按钮共用：逐层弹栈，根页不在这里退出。 */
  const goBack = useCallback(() => {
    lastExitPressAtRef.current = 0;
    abortCaptureWhenLeaving(resolveBackAction(navigationRef.current));
    setNavigation(current => {
      const action = resolveBackAction(current);
      return action.kind === 'exit-prompt' ? current : action.next;
    });
  }, [abortCaptureWhenLeaving]);

  // 全项目唯一的返回键订阅。抽屉不再自己注册，避免两个订阅者抢事件。
  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        if (
          backInterceptorRef.current !== null &&
          topRoute(navigationRef.current) === null &&
          backInterceptorRef.current()
        ) {
          return true;
        }
        const action = resolveBackAction(navigationRef.current);
        if (action.kind !== 'exit-prompt') {
          lastExitPressAtRef.current = 0;
          abortCaptureWhenLeaving(action);
          setNavigation(action.next);
          setMessage(current =>
            current === EXIT_CONFIRMATION_MESSAGE ? null : current,
          );
          return true;
        }
        const now = Date.now();
        if (now - lastExitPressAtRef.current <= EXIT_CONFIRMATION_WINDOW_MS) {
          // 两秒内的第二次返回交给系统默认处理，Activity 才会真正退出。
          return false;
        }
        lastExitPressAtRef.current = now;
        setMessage(EXIT_CONFIRMATION_MESSAGE);
        if (exitMessageTimerRef.current !== null) {
          clearTimeout(exitMessageTimerRef.current);
        }
        exitMessageTimerRef.current = setTimeout(() => {
          setMessage(current =>
            current === EXIT_CONFIRMATION_MESSAGE ? null : current,
          );
          exitMessageTimerRef.current = null;
        }, EXIT_CONFIRMATION_WINDOW_MS);
        return true;
      },
    );
    return () => {
      subscription.remove();
      if (exitMessageTimerRef.current !== null) {
        clearTimeout(exitMessageTimerRef.current);
        exitMessageTimerRef.current = null;
      }
    };
  }, [abortCaptureWhenLeaving]);

  const handleCancelCapture = useCallback(() => {
    const controller = captureControllerRef.current;
    if (controller === null) {
      return;
    }
    controller.abort();
    setMessage('正在取消识别…');
  }, []);

  /** 校对页叠在录入页之上：从校对页返回会回到录入页，可以直接重拍。 */
  const openCaptureReview = useCallback((batch: CaptureCandidateBatch) => {
    setNavigation(current =>
      topRoute(current)?.kind === 'capture'
        ? openRoute(current, { kind: 'capture-review', batch })
        : current,
    );
  }, []);

  const handleOpenCapture = useCallback(() => {
    setNavigation(current => openRoute(current, { kind: 'capture' }));
    setMessage(null);
  }, []);

  const handleCapture = useCallback(
    async (source: CaptureSource, scope: CaptureScope) => {
      if (captureInFlightRef.current) {
        return;
      }
      captureInFlightRef.current = true;
      setIsCapturing(true);
      setCapturePhase('camera');
      setMessage(null);
      const controller = new AbortController();
      captureControllerRef.current = controller;
      setCanCancelCapture(true);
      try {
        // 配置检查放在打开相机之前：没配置时不再让用户白拍一张。
        const cloudStatus = await inspectCloudConfiguration();
        if (controller.signal.aborted) {
          return;
        }
        if (!cloudStatus.isReady) {
          // 录入页已经用警告条说明会退回手动录入，这里不再弹提示。
          setCanCancelCapture(false);
          const batch = await captureManualProblemCandidates(
            source,
            scope,
            dimensions.captureAssignment,
          );
          openCaptureReview(batch);
          return;
        }
        const batch = await captureProblemCandidates(source, undefined, {
          scope,
          signal: controller.signal,
          assignment: dimensions.captureAssignment,
          subjects: dimensions.subjects,
          // 照片拍完 / 选完才启动录入页计时，上限直接取这次云端请求的值。
          onImageReady: ({ timeoutMilliseconds }) => {
            if (controller.signal.aborted) {
              return;
            }
            setCaptureTimeoutSeconds(Math.round(timeoutMilliseconds / 1000));
            setCapturePhase('cloud');
            setCaptureTimerStartedAt(Date.now());
          },
        });
        openCaptureReview(batch);
      } catch (error) {
        setMessage(error instanceof Error ? error.message : '录入失败');
      } finally {
        // 旧任务的 finally 不能清掉后来那次识别的 controller。
        if (captureControllerRef.current === controller) {
          captureControllerRef.current = null;
        }
        captureInFlightRef.current = false;
        setCanCancelCapture(false);
        setCapturePhase('idle');
        setCaptureTimerStartedAt(null);
        setCaptureTimeoutSeconds(0);
        setIsCapturing(false);
      }
    },
    [dimensions.captureAssignment, dimensions.subjects, openCaptureReview],
  );

  const handleManualCapture = useCallback(
    async (source: CaptureSource, scope: CaptureScope) => {
      if (captureInFlightRef.current) {
        return;
      }
      captureInFlightRef.current = true;
      setIsCapturing(true);
      setCapturePhase('camera');
      setMessage(null);
      try {
        const batch = await captureManualProblemCandidates(
          source,
          scope,
          dimensions.captureAssignment,
        );
        openCaptureReview(batch);
      } catch (error) {
        setMessage(error instanceof Error ? error.message : '录入失败');
      } finally {
        captureInFlightRef.current = false;
        setCapturePhase('idle');
        setCaptureTimerStartedAt(null);
        setCaptureTimeoutSeconds(0);
        setIsCapturing(false);
      }
    },
    [dimensions.captureAssignment, openCaptureReview],
  );

  const handleStartCapture = useCallback(
    (method: CaptureEntryMethod, scope: CaptureScope) => {
      if (method === 'manual') {
        handleManualCapture('camera', scope);
        return;
      }
      handleCapture(method, scope);
    },
    [handleCapture, handleManualCapture],
  );

  /** 录入页里「去设置 AI 设置」：放弃识别后直接落到 AI 设置那一页。 */
  const handleOpenSettingsFromCapture = useCallback(() => {
    captureControllerRef.current?.abort();
    setNavigation(current =>
      openRoute(switchToTab(current, 'settings'), {
        kind: 'settings-category',
        category: 'ai-settings',
      }),
    );
  }, []);

  const handleOpenAiChat = useCallback(
    (problemIdentifier: string, conversationIdentifier: string | null) => {
      setNavigation(current =>
        openRoute(current, {
          kind: 'ai-chat',
          problemIdentifier,
          conversationIdentifier,
        }),
      );
    },
    [],
  );

  /**
   * 校对页「重新识别」：复用同一张照片重跑云端识别，成功后替换当前校对页。
   * 返回 null 表示成功或已取消，返回字符串是给校对页显示的失败原因；
   * 失败时不动路由，用户已编辑但还没入库的内容原样保留。
   */
  const handleReRecognize = useCallback(
    async (batch: CaptureCandidateBatch): Promise<string | null> => {
      if (captureInFlightRef.current) {
        return '已有识别正在进行';
      }
      captureInFlightRef.current = true;
      const controller = new AbortController();
      captureControllerRef.current = controller;
      try {
        const nextBatch = await reRecognizeCapturedImage(batch.asset, {
          scope: batch.scope,
          signal: controller.signal,
          assignment: dimensions.captureAssignment,
          subjects: dimensions.subjects,
        });
        if (controller.signal.aborted) {
          return null;
        }
        setNavigation(current =>
          topRoute(current)?.kind === 'capture-review'
            ? replaceTopRoute(current, {
                kind: 'capture-review',
                batch: nextBatch,
              })
            : current,
        );
        setCaptureReviewRevision(current => current + 1);
        return null;
      } catch (error) {
        if (controller.signal.aborted) {
          return null;
        }
        return error instanceof Error ? error.message : '重新识别失败';
      } finally {
        // 旧任务的 finally 不能清掉后来那次识别的 controller。
        if (captureControllerRef.current === controller) {
          captureControllerRef.current = null;
        }
        captureInFlightRef.current = false;
      }
    },
    [dimensions.captureAssignment, dimensions.subjects],
  );

  const handleCaptureCommitted = useCallback(
    (problemCount: number) => {
      setNavigation(current => switchToTab(current, 'library'));
      setMessage(`已录入 ${problemCount} 道题，可在错题库继续校对`);
      notifyDataChanged();
    },
    [notifyDataChanged],
  );

  const handleOpenDetail = useCallback((problemIdentifier: string) => {
    setNavigation(current =>
      openRoute(current, { kind: 'problem-detail', problemIdentifier }),
    );
  }, []);

  const handleOpenImageViewer = useCallback((target: ImageViewerTarget) => {
    setNavigation(current => openRoute(current, { kind: 'image-viewer', target }));
  }, []);

  const handleOpenPrintComposer = useCallback(
    (problemIdentifiers: readonly string[]) => {
      if (problemIdentifiers.length === 0) {
        setMessage('当前没有可组卷的题目');
        return;
      }
      setNavigation(current =>
        openRoute(current, { kind: 'print-composer', problemIdentifiers }),
      );
    },
    [],
  );

  const handleOpenSynchronization = useCallback(() => {
    setNavigation(current => openRoute(current, { kind: 'synchronization' }));
    setMessage(null);
  }, []);

  const handleOpenDimensionManagement = useCallback(() => {
    setNavigation(current => openRoute(current, { kind: 'dimensions' }));
    setMessage(null);
  }, []);

  /** 档案划分列表的「编辑 / 新增」都跳到独立编辑页，返回时仍在列表上。 */
  const handleOpenProfileEditor = useCallback(
    (dimensionKind: DimensionKind, profileIdentifier: string | null) => {
      setNavigation(current =>
        openRoute(current, {
          kind: 'dimension-profile-editor',
          dimensionKind,
          profileIdentifier,
        }),
      );
      setMessage(null);
    },
    [],
  );

  const handleOpenSettingsCategory = useCallback((category: SettingsCategoryKey) => {
    setNavigation(current => openRoute(current, { kind: 'settings-category', category }));
    setMessage(null);
  }, []);

  const handleOpenDimensionDrawer = useCallback(() => {
    setNavigation(current => openRoute(current, { kind: 'dimension-drawer' }));
  }, []);

  /** 抽屉里的「＋ 新增科目」替换栈顶，返回时会回到打开抽屉的那个 tab。 */
  const handleManageDimensionsFromDrawer = useCallback(() => {
    setNavigation(current =>
      replaceTopRoute(current, { kind: 'dimensions' }),
    );
  }, []);

  const handleBackInterceptorChange = useCallback(
    (interceptor: (() => boolean) | null) => {
      backInterceptorRef.current = interceptor;
    },
    [],
  );

  const renderActiveScreen = () => {
    const route = topRoute(navigation);
    if (route !== null) {
      if (route.kind === 'ai-chat') {
        return (
          <AiChatScreen
            isDarkMode={isDarkMode}
            problemIdentifier={route.problemIdentifier}
            conversationIdentifier={route.conversationIdentifier}
            backLabel={backLabel}
            onBack={goBack}
            onMessage={setMessage}
          />
        );
      }
      if (route.kind === 'capture') {
        return (
          <CaptureScreen
            isDarkMode={isDarkMode}
            backLabel={backLabel}
            onBack={goBack}
            isCapturing={isCapturing}
            captureTimerStartedAt={captureTimerStartedAt}
            captureTimeoutSeconds={captureTimeoutSeconds}
            capturePhase={capturePhase}
            canCancelCapture={canCancelCapture}
            onCancelCapture={handleCancelCapture}
            onStart={handleStartCapture}
            onOpenSettings={handleOpenSettingsFromCapture}
          />
        );
      }
      if (route.kind === 'capture-review') {
        return (
          <CaptureReviewScreen
            key={captureReviewRevision}
            isDarkMode={isDarkMode}
            batch={route.batch}
            backLabel={backLabel}
            onBack={goBack}
            onCancel={goBack}
            onReRecognize={handleReRecognize}
            onCommitted={handleCaptureCommitted}
          />
        );
      }
      if (route.kind === 'problem-detail') {
        return (
          <ProblemDetailScreen
            isDarkMode={isDarkMode}
            problemIdentifier={route.problemIdentifier}
            backLabel={backLabel}
            onBack={goBack}
            onDataChanged={notifyDataChanged}
            onMessage={setMessage}
            onOpenAiChat={handleOpenAiChat}
            onOpenImageViewer={handleOpenImageViewer}
          />
        );
      }
      if (route.kind === 'image-viewer') {
        return (
          <ImageViewerScreen
            target={route.target}
            backLabel={backLabel}
            onBack={goBack}
          />
        );
      }
      if (route.kind === 'print-composer') {
        return (
          <PrintComposerScreen
            isDarkMode={isDarkMode}
            problemIdentifiers={route.problemIdentifiers}
            backLabel={backLabel}
            onBack={goBack}
            onMessage={setMessage}
          />
        );
      }
      if (route.kind === 'onboarding') {
        return (
          <OnboardingScreen
            isDarkMode={isDarkMode}
            onFinish={destination => {
              setSetting(ONBOARDING_COMPLETED_SETTING_KEY, 'true');
              setNavigation(current => {
                const withoutOnboarding = resolveBackAction(current);
                const base =
                  withoutOnboarding.kind === 'exit-prompt'
                    ? current
                    : withoutOnboarding.next;
                return destination === 'settings'
                  ? openRoute(switchToTab(base, 'settings'), {
                      kind: 'settings-category',
                      category: 'ai-settings',
                    })
                  : switchToTab(base, 'home');
              });
              setMessage(destination === 'settings' ? '先填好服务地址、模型名与 API Key，再测试连通性' : null);
            }}
          />
        );
      }
      if (route.kind === 'settings-category') {
        return (
          <SettingsCategoryScreen
            isDarkMode={isDarkMode}
            category={route.category}
            backLabel={backLabel}
            onBack={goBack}
            onMessage={setMessage}
            onAutomaticUpdateSettingsChanged={automaticUpdate.checkNow}
            automaticUpdate={automaticUpdate}
          />
        );
      }
      if (route.kind === 'synchronization') {
        return (
          <SynchronizationScreen
            isDarkMode={isDarkMode}
            backLabel={backLabel}
            onBack={goBack}
            onMessage={setMessage}
            onDataChanged={notifyDataChanged}
            realtime={realtimeSynchronization}
          />
        );
      }
      if (route.kind === 'dimensions') {
        return (
          <DimensionManagementScreen
            isDarkMode={isDarkMode}
            backLabel={backLabel}
            onBack={goBack}
            onMessage={setMessage}
            onDataChanged={notifyDataChanged}
            onOpenEditor={handleOpenProfileEditor}
            onOpenImageViewer={handleOpenImageViewer}
          />
        );
      }
      if (route.kind === 'dimension-profile-editor') {
        return (
          <DimensionProfileEditorScreen
            isDarkMode={isDarkMode}
            dimensionKind={route.dimensionKind}
            profileIdentifier={route.profileIdentifier}
            backLabel={backLabel}
            onBack={goBack}
            onMessage={setMessage}
            onDataChanged={notifyDataChanged}
            onFinish={goBack}
            onOpenImageViewer={handleOpenImageViewer}
          />
        );
      }
      // dimension-drawer 是覆盖层，底下继续按当前 tab 渲染。
    }

    switch (navigation.tab) {
      case 'library':
        return (
          <LibraryScreen
            isDarkMode={isDarkMode}
            refreshVersion={refreshVersion}
            onOpenDetail={handleOpenDetail}
            onOpenPrintComposer={handleOpenPrintComposer}
            onDataChanged={notifyDataChanged}
            onMessage={setMessage}
            onBackInterceptorChange={handleBackInterceptorChange}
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
            onOpenImageViewer={handleOpenImageViewer}
          />
        );
      case 'settings':
        return (
          <SettingsScreen
            isDarkMode={isDarkMode}
            onOpenSynchronization={handleOpenSynchronization}
            onOpenDimensionManagement={handleOpenDimensionManagement}
            onOpenCategory={handleOpenSettingsCategory}
            automaticUpdate={automaticUpdate}
          />
        );
      default:
        return (
          <HomeScreen
            isDarkMode={isDarkMode}
            refreshVersion={refreshVersion}
            onOpenCapture={handleOpenCapture}
            onMessage={setMessage}
          />
        );
    }
  };

  return (
    <SafeAreaView
      edges={['top', 'right', 'bottom', 'left']}
      style={[
        applicationStyles.container,
        { backgroundColor: palette.background },
      ]}>
      <StatusBar barStyle={isDarkMode ? 'light-content' : 'dark-content'} />
      {initializationError !== null ? (
        <View
          style={{
            marginHorizontal: SPACING.large,
            marginTop: SPACING.small,
            gap: SPACING.tiny,
          }}>
          <MessageText isDarkMode={isDarkMode} tone="error">
            {`本地数据还没准备好：${initializationError}。自动更新与提醒暂时不会启动，可以先重试一次。`}
          </MessageText>
          <ActionButton
            label="重试初始化"
            onPress={() => setInitializationAttempt(current => current + 1)}
            tone="secondary"
            size="small"
            isDarkMode={isDarkMode}
          />
        </View>
      ) : null}
      {message !== null && shouldShowGlobalMessage(navigation) ? (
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

      {!isOverlayVisible && shouldShowDimensionSummary(navigation) ? (
        <DimensionSummaryBar
          isDarkMode={isDarkMode}
          hasPairedPeers={realtimeSynchronization.pairedPeers.length > 0}
          lastSyncedAt={realtimeSynchronization.lastSyncedAt}
          onOpenDimensionDrawer={handleOpenDimensionDrawer}
          onOpenImageViewer={handleOpenImageViewer}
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
                  setNavigation(current => switchToTab(current, tab.key));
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
                    allowFontScaling={false}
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
                  allowFontScaling={false}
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

      {isDimensionDrawerOpen(navigation) && !isOverlayVisible ? (
        <DimensionDrawer
          refreshVersion={refreshVersion}
          hasPairedPeers={realtimeSynchronization.pairedPeers.length > 0}
          lastSyncedAt={realtimeSynchronization.lastSyncedAt}
          onClose={goBack}
          onManageDimensions={handleManageDimensionsFromDrawer}
          onOpenImageViewer={handleOpenImageViewer}
        />
      ) : null}
    </SafeAreaView>
  );
}
