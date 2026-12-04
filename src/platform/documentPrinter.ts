import { NativeModules, Platform } from 'react-native';

interface DocumentPrinterNativeModule {
  printHtml(html: string, jobName: string, baseDirectory: string): Promise<boolean>;
  performHapticFeedback(kind: string): void;
}

const documentPrinter = NativeModules.DocumentPrinter as
  | DocumentPrinterNativeModule
  | undefined;

export function isDocumentPrinterAvailable(): boolean {
  return Platform.OS === 'android' && documentPrinter !== undefined;
}

/**
 * 交给系统打印框架：对话框里可选实体打印机或「另存为 PDF」。
 * baseDirectory 是题目原图所在目录，HTML 里的相对路径据此解析。
 */
export async function printHtmlDocument(
  html: string,
  jobName: string,
  baseDirectory: string,
): Promise<void> {
  if (!isDocumentPrinterAvailable() || documentPrinter === undefined) {
    throw new Error('当前设备不支持系统打印，请改用 Markdown 导出');
  }
  await documentPrinter.printHtml(html, jobName, baseDirectory);
}

export type HapticKind = 'tap' | 'selection' | 'success' | 'warning';

/** 轻触觉反馈；原生模块缺失或失败时静默忽略。 */
export function triggerHaptic(kind: HapticKind = 'tap'): void {
  if (!isDocumentPrinterAvailable() || documentPrinter === undefined) {
    return;
  }
  try {
    documentPrinter.performHapticFeedback(kind);
  } catch {
    // 触觉反馈不影响业务流程。
  }
}
