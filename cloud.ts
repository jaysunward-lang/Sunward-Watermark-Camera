import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { FileMode } from 'expo-file-system';
import { fetch } from 'expo/fetch';
import * as SecureStore from 'expo-secure-store';
import { autoUpload, nextUpload, queueHistory, retryUploads, setAutoUpload, uploadFailure,
  uploadSuccess, uploadSummary, type Capture, type Connection } from './database';
import { mediaFile } from './media';

export const GALLERY = process.env.EXPO_PUBLIC_GALLERY_URL ?? '';
const KEY = 'sunward.private.gallery.v1';
const CHUNK = 2 * 1024 * 1024;
type Reply = { ok: boolean; next: number; done: boolean; protocol: string };
class SyncError extends Error {}

async function request(key: string, suffix = '', body?: string | Uint8Array<ArrayBuffer>) {
  if (!/^https:\/\/[a-z0-9.-]+$/.test(GALLERY)) throw new SyncError('此安装包未配置云相册');
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 90000);
  try {
    const res = await fetch(GALLERY + '/api/sync' + suffix, {
      method: body === undefined ? 'GET' : typeof body === 'string' ? 'POST' : 'PUT',
      signal: abort.signal, redirect: 'error', credentials: 'omit',
      headers: {
        'OAI-Sites-Authorization': 'Bearer ' + key,
        'Content-Type': typeof body === 'string' ? 'application/json' : 'application/octet-stream',
        'X-Sunward-Client': 'camera-v1'
      },
      body
    });
    if ([401,403].includes(res.status)) throw new SyncError('请重新扫描相册配对码');
    if (res.status === 413) throw new SyncError('文件过大，请保留本机作品');
    if (!res.ok) throw new SyncError('相册服务暂不可用（' + res.status + '）');
    const data = await res.json() as Reply;
    if (!data.ok || data.protocol !== 'sunward-1') throw new SyncError('云相册响应异常');
    return data;
  } finally {
    clearTimeout(timer);
  }
}

async function upload(row: Capture, key: string, active: () => boolean, report: (n: number) => void) {
  const file = mediaFile(row.filename);
  if (!file.exists || !file.size) throw new SyncError('本机作品文件不存在');
  const size = file.size;
  const { filename, kind, title, note, captured_at, stamp, template_id } = row;
  const meta = JSON.stringify({ filename, kind, title, note, captured_at, stamp, template_id, size });
  let info = await request(key, '', meta);
  if (info.done) return true;
  const handle = file.open(FileMode.ReadOnly);
  try {
    while (!info.done && active()) {
      const index = info.next;
      const offset = CHUNK * index;
      if (!Number.isSafeInteger(index) || offset < 0 || offset >= size) throw new SyncError('上传进度异常');
      handle.offset = offset;
      const count = Math.min(CHUNK, size - offset);
      const bytes = await handle.readBytes(count);
      if (bytes.length !== count) throw new SyncError('读取本机文件失败');
      if (!active()) return false;
      info = await request(key, '?file=' + encodeURIComponent(filename) + '&part=' + index, bytes);
      if (!info.done && info.next !== index + 1) throw new SyncError('分段上传中断');
      report(Math.min(100, Math.round((offset + count) * 100 / size)));
    }
    return info.done;
  } finally {
    handle.close();
  }
}

export function useCloud(db: Connection) {
  const [enabled, setEnabled] = useState(() => autoUpload(db));
  const [paired, setPaired] = useState(false);
  const [summary, setSummary] = useState(() => uploadSummary(db));
  const [status, setStatus] = useState('');
  const working = useRef(false);
  const mounted = useRef(true);
  const epoch = useRef(0);
  const refresh = () => setSummary(uploadSummary(db));
  async function run() {
    if (!mounted.current || working.current || AppState.currentState !== 'active' || !autoUpload(db)) return;
    const session = epoch.current;
    const active = () => mounted.current && session === epoch.current && AppState.currentState === 'active';
    working.current = true;
    try {
      let row = nextUpload(db, Date.now());
      if (!row) return;
      const key = await SecureStore.getItemAsync(KEY);
      if (!key) { setStatus('请扫描相册配对码'); return; }
      while (row && active()) {
        setStatus('正在上传' + (row.kind === 'video' ? '视频' : '照片'));
        try {
          if (!await upload(row, key, active, n => setStatus('正在上传 ' + n + '%'))) break;
          uploadSuccess(db, row.id, Date.now());
          setStatus('');
        } catch (e) {
          if (!active()) break;
          const msg = e instanceof SyncError ? e.message : '网络中断，将自动重试';
          uploadFailure(db, row.id, Date.now() + Math.min(300000, 5000 * 2 ** Math.min(6,row.attempts)), msg);
          setStatus(msg);
        }
        refresh();
        row = nextUpload(db, Date.now());
      }
    } catch { setStatus('上传暂缓，本机文件已保留'); }
    finally { working.current = false; }
  }
  useEffect(() => {
    mounted.current = true;
    void SecureStore.getItemAsync(KEY).then(key => {
      if (!mounted.current) return;
      setPaired(!!key);
      if (!key) {setAutoUpload(db,false); setEnabled(false);}
      else void run();
    }).catch(() => setStatus('暂时无法读取安全存储'));
    const timer = setInterval(() => void run(), 6000);
    const sub = AppState.addEventListener('change', value => {
      if (value === 'active') void run();
      else epoch.current++;
    });
    return () => {mounted.current = false; epoch.current++; clearInterval(timer); sub.remove();};
  }, [db]);
  function toggle(on: boolean) {
    epoch.current++;
    setAutoUpload(db,on);
    setEnabled(on);
    setStatus('');
    if (on) void run();
  }
  async function pair(data: string) {
    const code = /^sunward:v1:([a-zA-Z0-9_-]{35,150})$/.exec(data.trim());
    if (!code) throw new Error('请扫描电脑上显示的 Sunward 专用配对码');
    try {
      await request(code[1]);
      await SecureStore.setItemAsync(KEY, code[1], {keychainAccessible:SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY});
    } catch { throw new Error('配对失败，请检查网络和配对码后重试'); }
    setPaired(true); toggle(true);
  }
  return {
    enabled, paired, summary, status, pair, toggle,
    added() { refresh(); void run(); },
    syncOld() { queueHistory(db); retryUploads(db); refresh(); toggle(true); },
    retry() { retryUploads(db); refresh(); void run(); },
    async unpair() { toggle(false); await SecureStore.deleteItemAsync(KEY); setPaired(false); }
  };
}
export type Cloud = ReturnType<typeof useCloud>;
