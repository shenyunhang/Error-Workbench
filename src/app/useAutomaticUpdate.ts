import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState } from 'react-native';
import { getNetworkConnectionType } from '../platform/androidInstaller';
import {
  describeInstallationResult,
  runAutomaticUpdate,
  type AutomaticUpdateDependencies,
} from '../feature/update/automaticUpdate';
import { FOREGROUND_POLL_INTERVAL_MILLISECONDS } from '../feature/update/autoUpdatePolicy';
import type {
  DownloadedUpdate,
  UpdateInstallationResult,
  UpdateProgress,
} from '../feature/update/androidUpdater';
import { hasVerifiedApk } from '../feature/update/androidUpdater';
import { describePendingUpdatePrompt } from '../feature/update/pendingUpdatePrompt';
import { shouldReportPercentProgress } from '../feature/update/progressThrottle';
import {
  discardPendingBackgroundDownload,
  downloadUpdateInBackground,
  readPendingBackgroundDownload,
} from '../feature/update/backgroundApkDownload';
import {
  readPendingUpdateConfirmation,
  writePendingUpdateConfirmation,
} from '../feature/update/pendingUpdateConfirmation';
import type { ReleaseInformation } from '../feature/update/releaseClient';
import {
  checkForApplicationUpdate,
  downloadApplicationUpdate,
  installDownloadedApplicationUpdate,
  discardObsoletePendingDownload,
  isStoredUpdateObsoleteNow,
  pruneStaleUpdateDownloads,
} from '../feature/update/updateFlow';
import {
  readAutomaticUpdatePreferences,
  skipAutomaticReleaseVersion,
  writeAutomaticUpdateCheckState,
} from '../feature/update/automaticUpdateStorage';

export type AutomaticUpdatePhase =
  | 'idle'
  | 'checking'
  | 'downloading'
  | 'awaiting-confirmation'
  | 'installing'
  | 'installed'
  | 'waiting'
  | 'failed';

export interface AutomaticUpdateViewState {
  phase: AutomaticUpdatePhase;
  message: string | null;
  release: ReleaseInformation | null;
  progressPercent: number | null;
  isBusy: boolean;
  /**
   * 下载完成、等待用户确认的更新包。会写进 app_setting：
   * 「稍后再说」只关掉本次会话的提示，下一次打开 App 仍然会重新提醒，
   * 直到用户真的安装或点了「跳过此版本」。
   */
  pendingConfirmation: DownloadedUpdate | null;
  checkNow: () => void;
  downloadNow: () => void;
  confirmInstall: () => void;
  dismissConfirmation: () => void;
  skipRelease: () => void;
}

function describeAwaitingReason(
  reason: 'manual' | 'offline' | 'waiting-for-wifi',
  versionName: string,
): string {
  if (reason === 'offline') {
    return `发现 ${versionName}，当前无网络，联网后 1 小时内会自动重试`;
  }
  if (reason === 'waiting-for-wifi') {
    return `发现 ${versionName}，当前非 WiFi，连接 WiFi 后 1 小时内会自动重试`;
  }
  return `发现 ${versionName}，已关闭自动下载，可手动下载更新包或跳过此版本`;
}

function toProgressPercent(progress: UpdateProgress): number {
  return progress.totalBytes > 0
    ? Math.round((progress.bytesWritten / progress.totalBytes) * 100)
    : 0;
}

/**
 * 冷启动、回前台与前台定时都会触发一次尝试；冷启动带 startup 标记，只绕开
 * 成功后的每日间隔，回前台与定时由 shouldRunAutomaticCheck 节流。
 * enabled 需等数据库与 versionCode 就绪后才置真。
 * 下载完成只落到「待确认」，只有用户点「立即安装」才会唤起系统安装器。
 */
export function useAutomaticUpdate(enabled: boolean): AutomaticUpdateViewState {
  const [phase, setPhase] = useState<AutomaticUpdatePhase>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const [release, setRelease] = useState<ReleaseInformation | null>(null);
  const [progressPercent, setProgressPercent] = useState<number | null>(null);
  const [pendingConfirmation, setPendingConfirmation] =
    useState<DownloadedUpdate | null>(null);
  /** 有包落到「待确认」时设一次，由下面的 Alert 直接问用户要不要装。 */
  const [confirmationPrompt, setConfirmationPrompt] =
    useState<DownloadedUpdate | null>(null);
  const busyRef = useRef(false);
  const releaseRef = useRef<ReleaseInformation | null>(null);
  const confirmationRef = useRef<DownloadedUpdate | null>(null);
  const hasRestoredConfirmationRef = useRef(false);
  /** 同一个版本在一次会话里只问一次，避免「稍后再说」后被复用包反复弹窗。 */
  const promptedVersionRef = useRef<number | null>(null);
  const reportedProgressRef = useRef<{ percent: number; at: number } | null>(null);

  const reportProgressPercent = useCallback((percent: number) => {
    const previous = reportedProgressRef.current;
    const now = Date.now();
    if (
      !shouldReportPercentProgress(
        percent,
        previous === null ? null : previous.percent,
        now,
        previous === null ? null : previous.at,
      )
    ) {
      return;
    }
    reportedProgressRef.current = { percent, at: now };
    setPhase('downloading');
    setProgressPercent(percent);
  }, []);

  const clearProgressPercent = useCallback(() => {
    reportedProgressRef.current = null;
    setProgressPercent(null);
  }, []);

  const setCurrentRelease = useCallback((next: ReleaseInformation | null) => {
    releaseRef.current = next;
    setRelease(next);
  }, []);

  /**
   * forget 决定是否连持久化记录一起清掉：
   * - 装上了、校验失败、下载失败：记录作废，forget 为真；
   * - 用户点「稍后再说」：只关本次会话的卡片，记录留着，下次打开继续提醒。
   */
  const setCurrentConfirmation = useCallback(
    (next: DownloadedUpdate | null, forget = true) => {
      confirmationRef.current = next;
      setPendingConfirmation(next);
      if (next !== null) {
        writePendingUpdateConfirmation(next);
      } else if (forget) {
        writePendingUpdateConfirmation(null);
      }
    },
    [],
  );

  const buildDependencies = useCallback(
    (forced: boolean, startup: boolean): AutomaticUpdateDependencies => ({
      now: () => Date.now(),
      readPreferences: readAutomaticUpdatePreferences,
      writePreferences: preferences =>
        writeAutomaticUpdateCheckState({
          lastCheckedAt: preferences.lastCheckedAt,
          lastCheckFailed: preferences.lastCheckFailed,
        }),
      checkLatest: checkForApplicationUpdate,
      readNetworkType: getNetworkConnectionType,
      download: downloadApplicationUpdate,
      onProgress: progress => {
        reportProgressPercent(toProgressPercent(progress));
      },
      forced,
      startup,
    }),
    [reportProgressPercent],
  );

  const applyDownloadResult = useCallback(
    (result: UpdateInstallationResult, target: ReleaseInformation) => {
      const summary = describeInstallationResult(result);
      setPhase(summary.phase);
      setMessage(summary.message);
      if (result.status === 'ready-to-install') {
        setCurrentConfirmation(result.downloadedUpdate);
        // 无论是自动检查、回前台附着系统下载器，还是本次打开 App 期间才下完，
        // 包一落地就问一次，不必等用户翻到设置页，也不必等下一次冷启动。
        setConfirmationPrompt(result.downloadedUpdate);
      } else if (
        result.status === 'installed' ||
        result.status === 'checksum-mismatch' ||
        result.status === 'download-failed' ||
        result.status === 'background-pending'
      ) {
        // 安装已唤起、包已损坏或还在下载中时都不该留着旧的确认卡。
        // permission-required 要保留：用户开启权限后回来还要再点一次「立即安装」。
        // 「稍后再说」之后 confirmationRef 已空但落盘记录还在：本次流程没有
        // 卡片可清，不能把另一份已保留的安装包记录一起抹掉。
        setCurrentConfirmation(null, confirmationRef.current !== null);
      }
      if (summary.keepRelease) {
        setCurrentRelease(target);
      } else {
        setCurrentRelease(null);
      }
    },
    [setCurrentConfirmation, setCurrentRelease],
  );

  const run = useCallback(
    async (forced: boolean, startup: boolean): Promise<void> => {
      if (!enabled || busyRef.current || confirmationRef.current !== null) {
        return;
      }
      busyRef.current = true;
      setPhase('checking');
      try {
        const outcome = await runAutomaticUpdate(
          buildDependencies(forced, startup),
        );
        switch (outcome.status) {
          case 'not-checked':
            // 后台轮询被节流时不要覆盖已有的提示。
            setPhase('idle');
            break;
          case 'up-to-date':
            setCurrentRelease(null);
            clearProgressPercent();
            setPhase('idle');
            setMessage(forced ? '当前已是 GitHub 上的最新版本' : null);
            break;
          case 'check-failed':
            setPhase('failed');
            // forced 是用户自己点的「立即检查」，再说成「自动检查」会让人
            // 以为失败的是后台那一次，和刚点的按钮无关。
            setMessage(
              `${forced ? '检查更新失败' : '自动检查失败'}：${outcome.message}`,
            );
            break;
          case 'skipped':
            setPhase('idle');
            break;
          case 'awaiting-user-action':
            setCurrentRelease(outcome.release);
            clearProgressPercent();
            setPhase('waiting');
            setMessage(
              describeAwaitingReason(outcome.reason, outcome.release.versionName),
            );
            break;
          case 'download-result':
            applyDownloadResult(outcome.downloadResult, outcome.release);
            break;
        }
      } catch (error) {
        setPhase('failed');
        setMessage(
          error instanceof Error ? error.message : '自动更新流程异常',
        );
      } finally {
        busyRef.current = false;
      }
    },
    [
      applyDownloadResult,
      buildDependencies,
      clearProgressPercent,
      enabled,
      setCurrentRelease,
    ],
  );

  /**
   * 冷启动 / 回前台先恢复挂起的系统下载：进程可能在上次下载途中被回收，
   * 而 DownloadManager 已经把包下完，这里重新附着、校验后停在待确认。
   * 已经有待确认的包时直接让出，避免重复检查把确认卡覆盖掉。
   */
  const resume = useCallback(
    async (forced: boolean, startup: boolean): Promise<void> => {
      if (!enabled || busyRef.current || confirmationRef.current !== null) {
        return;
      }
      const pending = readPendingBackgroundDownload();
      if (pending === null) {
        await run(forced, startup);
        return;
      }
      // 会话内跳过版本之后，冷启动的作废逻辑还来不及跑：直接附着会把包下完
      // 并弹出一张装不上的确认卡。这里用同一判据实时作废，再走一次检查。
      if (isStoredUpdateObsoleteNow(pending.release.versionCode)) {
        await discardPendingBackgroundDownload(pending);
        await run(forced, startup);
        return;
      }
      busyRef.current = true;
      setPhase('downloading');
      setCurrentRelease(pending.release);
      clearProgressPercent();
      setMessage(null);
      try {
        const result = await downloadUpdateInBackground(pending.release, {
          wifiOnly: pending.wifiOnly,
          onProgress: progress => {
            reportProgressPercent(toProgressPercent(progress));
          },
        });
        applyDownloadResult(result, pending.release);
      } catch (error) {
        setPhase('failed');
        setMessage(
          error instanceof Error ? error.message : '恢复后台下载失败',
        );
      } finally {
        busyRef.current = false;
      }
    },
    [applyDownloadResult, clearProgressPercent, enabled, reportProgressPercent, run, setCurrentRelease],
  );

  /**
   * 冷启动时把上次「下载完成、等待确认」的状态恢复出来，不受每日检查节流限制：
   * 包已经在磁盘上，用户每次打开 App 都应该被问一次要不要装。
   * 恢复前重新校验 SHA-256——包可能被清理过，也可能根本不是这个版本的。
   * 返回 true 表示已经恢复出确认卡，本次启动不必再跑检查；同时设一次
   * confirmationPrompt，由下面的 Alert 直接问用户要不要装。
   */
  const restorePendingConfirmation = useCallback(async (): Promise<boolean> => {
    if (hasRestoredConfirmationRef.current) {
      return false;
    }
    hasRestoredConfirmationRef.current = true;
    const stored = readPendingUpdateConfirmation();
    if (stored === null) {
      return false;
    }
    if (isStoredUpdateObsoleteNow(stored.release.versionCode)) {
      // 用户已经明确跳过这个版本，或者它已经不比已装版本新了——升级之后
      // 残留的记录就是这样，再提醒一次只会提醒出一张装不上的降级确认卡。
      writePendingUpdateConfirmation(null);
      return false;
    }
    if (!(await hasVerifiedApk(stored.apkPath, stored.release.sha256))) {
      writePendingUpdateConfirmation(null);
      return false;
    }
    confirmationRef.current = stored;
    setPendingConfirmation(stored);
    setConfirmationPrompt(stored);
    setCurrentRelease(stored.release);
    setPhase('awaiting-confirmation');
    setMessage(
      `${stored.release.versionName} 更新包已下载并通过 SHA-256 校验，点「立即安装」才会唤起系统安装器`,
    );
    return true;
  }, [setCurrentRelease]);

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    let cancelled = false;
    const bootstrap = async (): Promise<void> => {
      const restored = await restorePendingConfirmation();
      if (cancelled) {
        return;
      }
      // 升级或跳过版本之后，挂起的下载可能已经不比当前版本新了。不作废的话
      // 下面的 resume 会照着旧记录把它下完，最后弹出一张装不上的降级确认卡。
      await discardObsoletePendingDownload().catch(() => false);
      if (cancelled) {
        return;
      }
      // 清理放在这两步之后：恢复与作废都可能判定某个包没用了（版本被跳过、
      // 包已损坏、记录过期），这时清理才好把它一并带走。清理失败不影响检查。
      await pruneStaleUpdateDownloads().catch(() => 0);
      if (cancelled || restored) {
        return;
      }
      // 冷启动是唯一带 startup 标记的触发点：每次打开 App 都做一次后台检查，
      // 不受每日间隔影响；回前台与前台轮询仍按节流跑。
      await resume(false, true);
    };
    bootstrap().catch(error => {
      setMessage(error instanceof Error ? error.message : '自动更新流程异常');
    });
    const subscription = AppState.addEventListener('change', nextState => {
      if (nextState === 'active') {
        resume(false, false).catch(() => undefined);
      }
    });
    const timer = setInterval(() => {
      resume(false, false).catch(() => undefined);
    }, FOREGROUND_POLL_INTERVAL_MILLISECONDS);
    return () => {
      cancelled = true;
      subscription.remove();
      clearInterval(timer);
    };
  }, [enabled, restorePendingConfirmation, resume]);

  const checkNow = useCallback(() => {
    if (confirmationRef.current !== null) {
      setMessage('已有下载完成的更新包，请先点「立即安装」或「稍后再说」。');
      return;
    }
    resume(true, false).catch(error => {
      setMessage(error instanceof Error ? error.message : '检查更新失败');
    });
  }, [resume]);

  /** 手动下载与自动下载共用同一条链路：下完同样停在待确认，不自动安装。 */
  const downloadNow = useCallback(() => {
    const target = releaseRef.current;
    if (
      target === null ||
      busyRef.current ||
      confirmationRef.current !== null
    ) {
      return;
    }
    busyRef.current = true;
    setPhase('downloading');
    reportedProgressRef.current = null;
    setProgressPercent(0);
    downloadApplicationUpdate(target, progress => {
      reportProgressPercent(toProgressPercent(progress));
    })
      .then(result => {
        applyDownloadResult(result, target);
      })
      .catch(error => {
        setPhase('failed');
        setMessage(error instanceof Error ? error.message : '下载失败');
      })
      .finally(() => {
        busyRef.current = false;
      });
  }, [applyDownloadResult, reportProgressPercent]);

  /** 只有这个动作会调用 installApk；它会重新校验 SHA-256 并检查安装权限。 */
  const confirmInstall = useCallback(() => {
    const target = confirmationRef.current;
    if (target === null || busyRef.current) {
      return;
    }
    busyRef.current = true;
    setPhase('installing');
    setMessage(null);
    installDownloadedApplicationUpdate(target)
      .then(result => {
        const summary = describeInstallationResult(result);
        setPhase(summary.phase);
        setMessage(summary.message);
        if (
          result.status === 'installed' ||
          result.status === 'checksum-mismatch' ||
          result.status === 'download-failed'
        ) {
          setCurrentConfirmation(null);
        }
        if (!summary.keepRelease) {
          setCurrentRelease(null);
        }
      })
      .catch(error => {
        setPhase('failed');
        setMessage(error instanceof Error ? error.message : '安装失败');
      })
      .finally(() => {
        busyRef.current = false;
      });
  }, [setCurrentConfirmation, setCurrentRelease]);

  /**
   * 「稍后再说」只关掉本次会话的确认卡：APK 仍在磁盘，持久化记录也留着，
   * 下次打开 App 会再问一次。彻底不想被提醒要点「跳过此版本」。
   */
  const dismissConfirmation = useCallback(() => {
    const target = confirmationRef.current;
    if (target === null) {
      return;
    }
    setCurrentConfirmation(null, false);
    setPhase('idle');
    setMessage(
      `${target.release.versionName} 更新包已保留在本机，暂不安装。下次打开 App 会再次提醒；不想再被提醒请点「跳过此版本」。`,
    );
  }, [setCurrentConfirmation]);

  const skipRelease = useCallback(() => {
    const target = releaseRef.current;
    if (target === null) {
      return;
    }
    skipAutomaticReleaseVersion(target.versionCode);
    // 跳过的是「这个版本及更低」的版本：在途的挂起下载可能正好是它，
    // 立刻作废，否则回前台或前台唤醒会把它接着下完。
    discardObsoletePendingDownload().catch(() => undefined);
    setCurrentConfirmation(null);
    setCurrentRelease(null);
    setPhase('idle');
    clearProgressPercent();
    setMessage(`已跳过 ${target.versionName}，出现更高版本时仍会提醒`);
  }, [clearProgressPercent, setCurrentConfirmation, setCurrentRelease]);

  /**
   * 已校验的更新包落地就弹一次窗，不必等用户翻到设置页：冷启动从落盘记录
   * 恢复、以及本次会话里下载完成都走这里。三个动作与设置页确认卡共用同一组
   * 回调；同一版本本次会话只问一次，点外部关闭或「稍后再说」都保留安装包，
   * 下次打开 App 再问。
   */
  useEffect(() => {
    if (confirmationPrompt === null) {
      return;
    }
    const target = confirmationPrompt;
    setConfirmationPrompt(null);
    if (promptedVersionRef.current === target.release.versionCode) {
      return;
    }
    promptedVersionRef.current = target.release.versionCode;
    const prompt = describePendingUpdatePrompt(target.release);
    Alert.alert(prompt.title, prompt.message, [
      { text: '稍后再说', style: 'cancel', onPress: dismissConfirmation },
      { text: '跳过此版本', onPress: skipRelease },
      { text: '立即安装', onPress: confirmInstall },
    ]);
  }, [confirmationPrompt, confirmInstall, dismissConfirmation, skipRelease]);

  const isBusy =
    phase === 'checking' || phase === 'downloading' || phase === 'installing';

  return useMemo(
    () => ({
      phase,
      message,
      release,
      progressPercent,
      isBusy,
      pendingConfirmation,
      checkNow,
      downloadNow,
      confirmInstall,
      dismissConfirmation,
      skipRelease,
    }),
    [
      phase,
      message,
      release,
      progressPercent,
      isBusy,
      pendingConfirmation,
      checkNow,
      downloadNow,
      confirmInstall,
      dismissConfirmation,
      skipRelease,
    ],
  );
}
