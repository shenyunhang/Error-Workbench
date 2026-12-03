import RNFS from 'react-native-fs';

export const ATTACHMENT_DIRECTORY = `${RNFS.DocumentDirectoryPath}/attachments`;

const MIME_TYPE_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'application/pdf': 'pdf',
};

function resolveExtension(mimeType: string): string {
  return MIME_TYPE_EXTENSIONS[mimeType] ?? 'bin';
}

export function buildAttachmentRelativePath(
  sha256: string,
  mimeType: string,
): string {
  return `${sha256.slice(0, 2)}/${sha256}.${resolveExtension(mimeType)}`;
}

export async function ensureAttachmentDirectory(relativePath: string): Promise<void> {
  const absolutePath = `${ATTACHMENT_DIRECTORY}/${relativePath}`;
  const parentDirectory = absolutePath.slice(0, absolutePath.lastIndexOf('/'));
  await RNFS.mkdir(parentDirectory);
}

export async function writeAttachment(
  sha256: string,
  mimeType: string,
  base64Content: string,
): Promise<string> {
  const relativePath = buildAttachmentRelativePath(sha256, mimeType);
  await ensureAttachmentDirectory(relativePath);
  const absolutePath = `${ATTACHMENT_DIRECTORY}/${relativePath}`;
  if (!(await RNFS.exists(absolutePath))) {
    await RNFS.writeFile(absolutePath, base64Content, 'base64');
  }
  return relativePath;
}

export async function readAttachmentBase64(
  relativePath: string,
): Promise<string> {
  return RNFS.readFile(`${ATTACHMENT_DIRECTORY}/${relativePath}`, 'base64');
}

export async function attachmentExists(relativePath: string): Promise<boolean> {
  return RNFS.exists(`${ATTACHMENT_DIRECTORY}/${relativePath}`);
}

export function resolveAttachmentAbsolutePath(relativePath: string): string {
  return `${ATTACHMENT_DIRECTORY}/${relativePath}`;
}
