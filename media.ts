import { requireOptionalNativeModule, uuid } from 'expo';
import { Directory, File, Paths } from 'expo-file-system';
import { shareAsync } from 'expo-sharing';
import { addCapture, emptyDetails, type Connection, type Capture, type Template, type Flow } from './database';

// Expo Go doesn't include this native module. Keep photos and the database usable there.
const renderer = requireOptionalNativeModule<{
  watermarkVideo(video: string, overlay: string, destination: string): Promise<string>;
}>('ExpoVideoWatermark');
export const supportsVideo = !!renderer;
// Expo already embeds this module in the native build. Release only our own tag.
const awake = requireOptionalNativeModule<{
  activate(tag:string):Promise<void>; deactivate(tag:string):Promise<void>;
}>('ExpoKeepAwake');
export function keepVideoAwake(){
  const tag='sunward-video';
  void awake?.activate?.(tag).catch(()=>{});
  return ()=>{void awake?.deactivate?.(tag).catch(()=>{});};
}
const folder = new Directory(Paths.document, 'captures');
export const mediaFile = (name: string) => new File(folder, name);

export type Frame = { template: Template; address: string; capturedAt: number; stamp: string; movement?: Flow; operator?: string; member?: string };

export type Draft = { file: File; item: Omit<Capture, "id"> };

export async function prepareMedia(
  frame: Frame, image: string, sourceVideo?: string
) {
  // Drafts stay in disposable cache until a decision is made.
  const filename = uuid.v4() + (sourceVideo ? '.mp4' : '.jpg');
  const file = new File(Paths.cache, filename);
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
    return {file, item:{ ...emptyDetails, movement:frame.movement ?? "",operator:frame.operator ?? "",member:frame.member ?? "",
      filename, kind: sourceVideo ? 'video' : 'photo',
      // Preserve each capture's address in the searchable note without changing the user's template.
      title: template.title, note: [template.note,frame.address].filter(Boolean).join(' · '), template_id: template.id,
      stamp, captured_at: capturedAt,
    }} satisfies Draft;
  } catch (error) {
    // Don't accumulate half-written exports when rendering or indexing fails.
    if (file.exists) file.delete();
    throw error;
  }
}

export async function acceptMedia(db:Connection, draft:Draft, upload:boolean) {
  if(draft.item.member && !upload)throw Error('请确认上传或撤销');
  folder.create({idempotent:true});
  const dest=mediaFile(draft.item.filename);
  if(dest.exists)throw Error('相同文件已保存，请先查看本机相册');
  const size=draft.file.size;
  if(!draft.file.exists||!size)throw Error('预览文件已失效，请重新拍摄');
  try {
    await draft.file.copy(dest);
    if(!dest.exists||dest.size!==size)throw Error('文件复制不完整');
    return addCapture(db,draft.item,upload);
  } catch(e) {
    try { if(dest.exists)dest.delete(); } catch { /* Keep original draft for the next attempt. */ }
    throw e;
  }
}

export function discardDraft(draft:Draft) {
  try { if(draft.file.exists)draft.file.delete(); } catch { /* disposable cache */ }
}

export async function shareCapture(item: Capture) {
  const file = mediaFile(item.filename);
  if (!file.exists) throw new Error('找不到本机文件。');
  await shareAsync(file.uri, {
    mimeType: item.kind === 'photo' ? 'image/jpeg' : 'video/mp4',
    dialogTitle: '分享水印作品',
  });
}
