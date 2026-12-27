import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { FileMode } from 'expo-file-system';
import { fetch } from 'expo/fetch';
import * as SecureStore from 'expo-secure-store';
import { autoUpload, nextUpload, queueHistory, retryUploads, setAutoUpload, uploadFailure,
  uploadSuccess, uploadSummary, type Capture, type Connection } from './database';
import { mediaFile } from './media';

export const GALLERY = process.env.EXPO_PUBLIC_GALLERY_URL ?? '';
export const TEAM = process.env.EXPO_PUBLIC_TEAM_URL ?? '';
const KEY = 'sunward.private.gallery.v1';
const CHUNK = 2 * 1024 * 1024;
type Reply = { ok: boolean; next: number; done: boolean; protocol: string; member?:string; operator?:string; token?:string; address?:string };
class SyncError extends Error {}

async function request(key: string, suffix = '', body?: string | Uint8Array<ArrayBuffer>, join=false) {
  const staff=key.startsWith('sw3.');
  const base=staff ? TEAM : GALLERY;
  if (!/^https:\/\/[a-z0-9.-]+$/.test(base)) throw new SyncError('此安装包未配置云相册');
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), body === undefined ? 12000 : 90000);
  try {
    const res = await fetch(base + (join?'/api/join':'/api/sync') + suffix, {
      method: body === undefined ? 'GET' : typeof body === 'string' ? 'POST' : 'PUT',
      signal: abort.signal, redirect: 'error', credentials: 'omit',
      headers: {
        ...(join?{}:staff?{'X-Sunward-Session':key}:{'OAI-Sites-Authorization': 'Bearer ' + key}),
        'Content-Type': typeof body === 'string' ? 'application/json' : 'application/octet-stream',
        'X-Sunward-Client': 'camera-v1'
      },
      body
    });
    if ([401,403].includes(res.status)) throw new SyncError(staff?'邀请码无效、已使用或权限已停用':'请重新扫描已有配对码');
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
  const meta = JSON.stringify({ filename, kind, title, note, captured_at, stamp, template_id, size, movement:row.movement,operator:row.operator });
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

type Identity = {member:string; operator:string; key:string; address?:string};
function siteAddress(value:unknown) {
  return typeof value === 'string' && value.trim() && value.length <= 128 && !/[\x00-\x1f\x7f]/.test(value)
    ? value.trim() : undefined;
}
const options={keychainAccessible:SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY};
async function loadIdentity():Promise<Identity|undefined>{
  const raw=await SecureStore.getItemAsync(KEY);
  if (!raw) return;
  if (!raw.startsWith('{'))return {member:'',key:raw,operator:''};
  return JSON.parse(raw);
}

export function useCloud(db: Connection) {
  const [completed,setCompleted]=useState(0);
  const [loaded,setLoaded]=useState(false);
  const [identity,setIdentity]=useState<Identity>();
  const [addressStatus,setAddressStatus]=useState('');
  const [addressAttempt,setAddressAttempt]=useState(0);
  const [enabled, setEnabled] = useState(() => autoUpload(db));
  const member=identity?.member ?? '';
  const [summary, setSummary] = useState(() => uploadSummary(db,member));
  const [status, setStatus] = useState('');
  const working = useRef(false);
  const mounted = useRef(true);
  const epoch = useRef(0);
  // Keep the warehouse address with the registered device. Existing sessions
  // from earlier releases fetch it once without consuming another invitation.
  useEffect(()=>{
    if(!identity?.operator || identity.address)return;
    let disposed=false;
    setAddressStatus('');
    const loadAddress=async()=>{
      const info=await request(identity.key);
      const address=siteAddress(info.address);
      if(disposed)return;
      if(!address)throw new SyncError('未取得仓库地址，请稍后重试');
      const updated={...identity,address};
      await SecureStore.setItemAsync(KEY,JSON.stringify(updated),options);
      if(!disposed)setIdentity(updated);
    };
    void loadAddress().catch(error=>{
      if(!disposed)setAddressStatus(error instanceof SyncError ? error.message : '请联网获取一次仓库地址');
    });
    return ()=>{disposed=true;};
  },[identity,addressAttempt]);
  const refresh = () => setSummary(uploadSummary(db,member));
  async function run() {
    if (!identity?.operator || !mounted.current || working.current || AppState.currentState !== 'active' || !autoUpload(db)) return;
    const session = epoch.current;
    const active = () => mounted.current && session === epoch.current && AppState.currentState === 'active';
    working.current = true;
    try {
      let row = nextUpload(db, Date.now(),member);
      while (row && active()) {
        setStatus('正在上传' + (row.kind === 'video' ? '视频' : '照片'));
        try {
          if (!await upload(row, identity.key, active, n => setStatus('正在上传 ' + n + '%'))) break;
          uploadSuccess(db, row.id, Date.now());
          setCompleted(Date.now());
          setStatus('');
        } catch (e) {
          if (!active()) break;
          const msg = e instanceof SyncError ? e.message : '网络中断，将自动重试';
          uploadFailure(db, row.id, Date.now() + Math.min(300000, 5000 * 2 ** Math.min(6,row.attempts)), msg);
          setStatus(msg);
        }
        refresh();
        row = nextUpload(db, Date.now(),member);
      }
    } catch { setStatus('上传暂缓，本机文件已保留'); }
    finally { working.current = false; }
  }
  useEffect(()=>{
    mounted.current=true;
    void loadIdentity().then(value=>{if(mounted.current)setIdentity(value)})
      .catch(()=>setStatus('暂时无法读取安全存储，请重新打开应用'))
      .finally(()=>setLoaded(true));
    return ()=>{mounted.current=false;epoch.current++;};
  },[]);
  useEffect(()=>{
    refresh();
    if(!identity?.operator)return;
    void run();
    const timer=setInterval(()=>void run(),6000);
    const sub=AppState.addEventListener('change',value=>{if(value==='active')void run();else epoch.current++;});
    return ()=>{epoch.current++;clearInterval(timer);sub.remove();};
  },[db,identity]);
  function toggle(on: boolean) {
    epoch.current++;
    setAutoUpload(db,on);
    setEnabled(on);
    setStatus('');
    if (on) void run();
  }
  async function connect(operator:string, code?:string, scan?:string) {
    operator=operator.trim();
    if (!operator || operator.length>24 || /[\x00-\x1f\x7f]/.test(operator)) throw Error('请填写姓名或工号，最多 24 个字符');
    let account: Identity;
    if(code!==undefined){
      const clean=code.replace(/[\s-]/g,'').toUpperCase();
      if(!/^[A-Z2-9]{12}$/.test(clean))throw Error('请输入 12 位邀请码');
      const data=await request('sw3.', '',JSON.stringify({operator,code:clean}),true);
      if (!data.token?.startsWith('sw3.')||!data.member||data.operator!==operator) throw Error('登记未完成，请重新获取邀请码');
      account={member:data.member,operator,key:data.token,address:siteAddress(data.address)};
    } else {
      const key=scan!==undefined ? /^sunward:v1:([a-zA-Z0-9_-]{35,150})$/.exec(scan.trim())?.[1] : identity?.key;
      if (!key||identity?.member) throw Error('请扫描电脑显示的管理端配对码');
      const info=await request(key);
      account={member:'',operator,key,address:siteAddress(info.address)};
    }
    await SecureStore.setItemAsync(KEY,JSON.stringify(account),options);
    epoch.current++;
    setIdentity(account);setStatus('');
    setAutoUpload(db,true);setEnabled(true);
  }
  return {
    address:identity?.address, addressStatus, retryAddress:()=>setAddressAttempt(count=>count+1),
    completed,loaded, enabled, member, operator:identity?.operator||'', paired:!!identity, summary, status, connect, toggle,
    added(send:boolean) {refresh();if(send)toggle(true);},
    syncOld() { if(!member){queueHistory(db);retryUploads(db);refresh();toggle(true);} },
    retry() { retryUploads(db);refresh();toggle(true); },
    async requestDeletion(){
      if(!identity?.member)throw Error('请联系相册管理员');
      await request(identity.key,'?action=erase',JSON.stringify({action:'erase'}));
      toggle(false);
    },
    async unpair() {toggle(false);await SecureStore.deleteItemAsync(KEY);setIdentity(undefined);}
  };
}
export type Cloud = ReturnType<typeof useCloud>;
