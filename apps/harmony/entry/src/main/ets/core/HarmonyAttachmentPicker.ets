import { picker } from '@kit.CoreFileKit';
import fs from '@ohos.file.fs';

export interface PickedAttachment {
  fileName: string;
  mediaType: string;
  data: ArrayBuffer;
}

/** Core 联调：系统文档选择器 → 读入内存供 multipart 上传。 */
export class HarmonyAttachmentPicker {
  private static readonly MAX_ATTACHMENT_BYTES: number = 20 * 1024 * 1024;

  static async pickOne(): Promise<PickedAttachment | null> {
    const list = await HarmonyAttachmentPicker.pickMany(1);
    return list.length > 0 ? list[0] : null;
  }

  static async pickMany(maxCount: number): Promise<PickedAttachment[]> {
    const options = new picker.DocumentSelectOptions();
    options.maxSelectNumber = Math.max(1, maxCount);
    const viewPicker = new picker.DocumentViewPicker();
    const uris = await viewPicker.select(options);
    const results: PickedAttachment[] = [];
    for (const uri of uris) {
      const fileName = HarmonyAttachmentPicker.fileNameFromUri(uri);
      const file = fs.openSync(uri, fs.OpenMode.READ_ONLY);
      try {
        const stat = fs.statSync(uri);
        const size = stat.size;
        if (size <= 0 || size > HarmonyAttachmentPicker.MAX_ATTACHMENT_BYTES) {
          continue;
        }
        const buffer = new ArrayBuffer(size);
        fs.readSync(file.fd, buffer);
        results.push({
          fileName,
          mediaType: HarmonyAttachmentPicker.guessMime(fileName),
          data: buffer,
        });
      } finally {
        fs.closeSync(file);
      }
    }
    return results;
  }

  private static fileNameFromUri(uri: string): string {
    const decoded = decodeURIComponent(uri);
    const slash = decoded.lastIndexOf('/');
    const raw = slash >= 0 ? decoded.substring(slash + 1) : decoded;
    return raw.length > 0 ? raw : 'upload.bin';
  }

  private static guessMime(fileName: string): string {
    const lower = fileName.toLowerCase();
    if (lower.endsWith('.png')) {
      return 'image/png';
    }
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) {
      return 'image/jpeg';
    }
    if (lower.endsWith('.pdf')) {
      return 'application/pdf';
    }
    if (lower.endsWith('.txt')) {
      return 'text/plain';
    }
    if (lower.endsWith('.md')) {
      return 'text/markdown';
    }
    return 'application/octet-stream';
  }
}
