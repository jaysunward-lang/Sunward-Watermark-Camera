import { requireOptionalNativeModule, uuid } from 'expo';
import { Directory, File, Paths } from 'expo-file-system';
import { shareAsync } from 'expo-sharing';
import { addCapture, type Connection, type Capture, type Template } from './database';

// Expo Go doesn't include this native module. Keep photos and the database usable there.
const renderer = requireOptionalNativeModule<{
  watermarkVideo(video: string, overlay: string, destination: string): Promise<string>;
}>('ExpoVideoWatermark');
export const supportsVideo = !!renderer;
const folder = new Directory(Paths.document, 'captures');
export const mediaFile = (name: string) => new File(folder, name);

export type Frame = { template: Template; capturedAt: number; stamp: string };

export async function storeMedia(
  db: Connection, frame: Frame, image: string, sourceVideo?: string
) {
  folder.create({ idempotent: true });
  const filename = uuid.v4() + (sourceVideo ? '.mp4' : '.jpg');
  const file = mediaFile(filename);
  try {
    if (sourceVideo) {
      if (!renderer) throw new Error('视频水印需要安装原生版。');
      await renderer.watermarkVideo(sourceVideo, image, file.uri);
    } else {
      // On iOS react-native-view-shot returns an absolute path, not a file URL.
      const imageUri = image.startsWith('/') ? 'file://' + image : image;
      await new File(imageUri).copy(file);
    }
    if (!file.exists || !file.size) throw new Error('未生成有效文件，请检查存储空间。');
    const { template, stamp, capturedAt } = frame;
    addCapture(db, {
      filename, kind: sourceVideo ? 'video' : 'photo',
      title: template.title, note: template.note, template_id: template.id,
      stamp, captured_at: capturedAt,
    });
  } catch (error) {
    // Don't accumulate half-written exports when rendering or indexing fails.
    if (file.exists) file.delete();
    throw error;
  }
}

export async function shareCapture(item: Capture) {
  const file = mediaFile(item.filename);
  if (!file.exists) throw new Error('找不到本机文件。');
  await shareAsync(file.uri, {
    mimeType: item.kind === 'photo' ? 'image/jpeg' : 'video/mp4',
    dialogTitle: '分享水印作品',
  });
}
