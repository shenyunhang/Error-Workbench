/**
 * 录入页的纯逻辑：三种录入方式、识别范围说明、识别阶段文案与进度换算。
 *
 * 首页只有一个「录入错题」入口，点了进入录入页；录入方式、识别范围、开始按钮、
 * 识别进度与取消都在录入页完成，首页不再显示任何识别中的状态。
 */
import type { CaptureScope } from '../feature/capture/capturePipeline';
import type { CaptureEntryMethod } from '../feature/settings/capturePreferences';

export type { CaptureEntryMethod };

export type CapturePhase = 'idle' | 'camera' | 'cloud';

export interface CaptureEntryMethodDefinition {
  key: CaptureEntryMethod;
  label: string;
  icon: string;
  startLabel: string;
  description: string;
  usesCloudRecognition: boolean;
}

export const CAPTURE_ENTRY_METHODS: readonly CaptureEntryMethodDefinition[] = [
  {
    key: 'camera',
    label: '拍照识别',
    icon: '◉',
    startLabel: '开始拍照',
    description: '拍一张整页或单题，云端模型按最小判分单位拆题，校对后入库。',
    usesCloudRecognition: true,
  },
  {
    key: 'library',
    label: '相册识别',
    icon: '▧',
    startLabel: '从相册选择',
    description: '选一张已有的照片或截图，识别与校对流程和拍照相同。',
    usesCloudRecognition: true,
  },
  {
    key: 'manual',
    label: '手动录入',
    icon: '✎',
    startLabel: '拍照后手动填写',
    description: '只拍照保留原图，不调用云端模型；题干、答案在校对页自己填。',
    usesCloudRecognition: false,
  },
];

export function findCaptureEntryMethod(
  method: CaptureEntryMethod,
): CaptureEntryMethodDefinition {
  return (
    CAPTURE_ENTRY_METHODS.find(definition => definition.key === method) ??
    CAPTURE_ENTRY_METHODS[0]
  );
}

export const CAPTURE_SCOPE_CHOICES: ReadonlyArray<{
  key: CaptureScope;
  label: string;
  description: string;
}> = [
  {
    key: 'incorrect-only',
    label: '只收错题',
    description:
      '按每个可独立判分的格子或填空拆成独立题目，带编号的小题以整行为一道题；只保存学生答错、有批改标记或与答案不一致的项目。',
  },
  {
    key: 'entire-page',
    label: '整页全部',
    description:
      '按每个格子或填空拆成独立题目，带编号的小题以整行为一道题；整页全部保存，答对的也入库；一页 24 格就是 24 道题，并归到同一大题下。',
  },
];

export function describeCaptureScope(scope: CaptureScope): string {
  return (
    CAPTURE_SCOPE_CHOICES.find(choice => choice.key === scope)?.description ??
    CAPTURE_SCOPE_CHOICES[0].description
  );
}

export function describeCapturePhase(
  phase: CapturePhase,
  method: CaptureEntryMethod,
): string {
  if (phase === 'camera') {
    return method === 'library' ? '正在打开相册…' : '正在打开相机…';
  }
  if (phase === 'cloud') {
    return '正在调用云端模型分割并识别题目…';
  }
  return '';
}

/** 已用时 / 超时上限，限制在 0～1；上限为 0 时不显示进度。 */
export function computeCaptureProgress(
  elapsedSeconds: number,
  timeoutSeconds: number,
): number {
  if (timeoutSeconds <= 0) {
    return 0;
  }
  return Math.min(1, Math.max(0, elapsedSeconds / timeoutSeconds));
}

export function describeCaptureElapsed(
  phase: CapturePhase,
  elapsedSeconds: number,
  timeoutSeconds: number,
): string {
  return `已用时 ${elapsedSeconds} 秒${
    phase === 'cloud' ? ` · 上限 ${timeoutSeconds} 秒` : ''
  }`;
}
