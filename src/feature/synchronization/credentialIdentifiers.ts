import { IMAGE_EDIT_CREDENTIAL_IDENTIFIER } from '../handwriting_removal/imageEditProtocol';

/**
 * 需要随局域网同步加密发送的凭据标识：每个大模型配置一条，再加上去手写用的
 * 图像编辑 API Key。去重后返回，钥匙串里没有的标识由调用方跳过。
 */
export function listSynchronizedCredentialIdentifiers(
  providerIdentifiers: readonly string[],
): string[] {
  return Array.from(
    new Set([...providerIdentifiers, IMAGE_EDIT_CREDENTIAL_IDENTIFIER]),
  );
}
