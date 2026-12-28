import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { FileMode } from 'expo-file-system';
import { fetch } from 'expo/fetch';
import * as SecureStore from 'expo-secure-store';
import { autoUpload, nextUpload, queueHistory, queueOne, retryUploads, setAutoUpload, uploadFailure,
  uploadSuccess, uploadSummary, type Capture, type Connection } from './database';
import { mediaFile } from './media';
import type { Maintenance } from './notebook';

export const GALLERY = process.env.EXPO_PUBLIC_GALLERY_URL ?? '';
export const TEAM = process.env.EXPO_PUBLIC_TEAM_URL ?? '';
const KEY = 'sunward.private.gallery.v1';
const CHUNK = 2 * 1024 * 1024;
const MAX_UPLOAD = 1024 * 1024 * 1024;
type Reply = { ok: boolean; next: number; done: boolean; protocol: string; member?:string; operator?:string; token?:string; address?:string };
class SyncError extends Error {
  constructor(message:string,readonly retryable=false){super(message);}
}
export type UploadProgress = {
  id:number;kind:Capture['kind'];stamp:string;percent:number;sent:number;size:number;
};
function httpError(status:number,staff:boolean,joining:boolean) {
  switch(status){
    case 401: case 403:return new SyncError(staff
      ? joining?'邀请码无效、已使用或权限已停用':'当前设备没有上传权限，请联系负责人核对登记。请勿退出或卸载'
      :'相册授权无效，请重新扫描已有配对码');
    case 400: return new SyncError(joining?'请核对邀请码和姓名或工号':'作品信息无效，请检查登记信息和拍摄时间');
    case 404: return new SyncError('服务器未找到上传记录，请重新上传此作品',true);
    case 408: case 504:return new SyncError('上传超时，请检查网络',true);
    case 409: return new SyncError('文件与服务器的分段记录不一致，请重试',true);
    case 413: return new SyncError('上传数据超出服务器限制，单个作品最多 1 GB');
    case 422: return new SyncError('文件格式或数据长度异常，请先确认本机作品可以播放或打开');
    case 429: return new SyncError('请求过于频繁，请稍后再试',true);
    default:return new SyncError('相册服务暂不可用（HTTP '+status+'）',status>=500);
  }
}

export class NotebookDenied extends Error {
  constructor(){super('当前登记暂未开通记事本，请联系负责人。')}
}
async function request(key: string, suffix = '', body?: string | Uint8Array<ArrayBuffer>, join=false, notebook=false) {
  const staff=key.startsWith('sw3.');
  if(notebook&&!staff)throw new NotebookDenied();
  const base=staff ? TEAM : GALLERY;
  if (!/^https:\/\/[a-z0-9.-]+$/.test(base)) throw new SyncError('此安装包未配置云相册');
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), body === undefined || notebook ? 12000 : 90000);
  try {
    const res = await fetch(base + (notebook?'/api/notebook':join?'/api/join':'/api/sync') + suffix, {
      method: body === undefined ? 'GET' : typeof body === 'string' ? 'POST' : 'PUT',
      signal: abort.signal, redirect: 'error', credentials: 'omit',
      headers: {
        ...(join?{}:staff?{'X-Sunward-Session':key}:{'OAI-Sites-Authorization': 'Bearer ' + key}),
        'Content-Type': typeof body === 'string' ? 'application/json' : 'application/octet-stream',
        'X-Sunward-Client': 'camera-v1'
      },
      body
    });
    if (notebook && !res.ok) {
      if(res.status===401||res.status===403)throw new NotebookDenied();
      if(res.status===400||res.status===413)throw new SyncError('请检查叉车编号、日期和保养内容。');
      if(res.status===409)throw new SyncError('此记录已提交，请联系负责人核对。');
      throw new SyncError('记事本暂时无法连接，请稍后重试。');
    }
    if (!res.ok) throw httpError(res.status,staff,join);
    const data = await res.json().catch(()=>null) as Reply|null;
    if(notebook && (data?.ok!==true || data.protocol!=='sunward-1' || (body!==undefined&&data.done!==true)))
      throw new SyncError('未收到记事本确认，请稍后重试。');
    if (!data?.ok || data.protocol !== 'sunward-1') throw new SyncError('相册未返回有效确认，请检查网络后重试',true);
    return data;
  } catch(e) {
    if(e instanceof SyncError||e instanceof NotebookDenied)throw e;
    if(notebook)throw new SyncError('无法连接记事本，请联网后重试。');
    if(abort.signal.aborted)throw new SyncError('连接超时，请保持应用在前台并检查网络',true);
    throw new SyncError('网络中断或无法连接相册，请检查网络',true);
  } finally {
    clearTimeout(timer);
  }
}

async function upload(row: Capture, key: string, active: () => boolean, report: (p:UploadProgress) => void) {
  const file = mediaFile(row.filename);
  if (!file.exists) throw new SyncError('找不到本机文件，请检查本机相册');
  const size=file.size;
  if(!Number.isSafeInteger(size)||size<12)throw new SyncError('本机文件为空或不完整，请检查本机相册');
  if(size>MAX_UPLOAD)throw new SyncError('文件超过 1 GB，请先导出备份并缩短录像');
  const progress=(sent:number)=>report({id:row.id,kind:row.kind,stamp:row.stamp,sent,size,
    percent:sent===size?100:Math.min(99,Math.floor(sent*100/size))});
  progress(0);
  const { filename, kind, title, note, captured_at, stamp, template_id } = row;
  const meta = JSON.stringify({ filename, kind, title, note, captured_at, stamp, template_id, size, movement:row.movement,operator:row.operator,
    carrier:row.carrier,customer_code:row.customer_code,remark:row.remark });
  let info = await request(key, '', meta);
  const chunks=Math.ceil(size/CHUNK);
  function validate(reply:Reply,expected?:number){
    if(typeof reply.done!=='boolean'||!Number.isSafeInteger(reply.next)||reply.next<0||
      reply.next>chunks||reply.done!==(reply.next===chunks)||(expected!==undefined&&reply.next!==expected))
      throw new SyncError('服务器未确认文件进度，将从上次成功的分段续传',true);
  }
  validate(info);
  if(!active())return false;
  if (info.done) {progress(size);return true;}
  progress(info.next*CHUNK);
  let handle:ReturnType<typeof file.open>;
  try {handle=file.open(FileMode.ReadOnly);}
  catch {throw new SyncError('无法打开本机文件，请解锁手机并检查作品能否播放');}
  try {
    while (!info.done && active()) {
      const index = info.next;
      const offset = CHUNK * index;
      if (!Number.isSafeInteger(index) || offset < 0 || offset >= size) throw new SyncError('上传进度异常');
      const count = Math.min(CHUNK, size - offset);
      // iOS read(upToCount:) can return a short read. Assemble one exact part
      // so a partial native read never changes the boundaries at the server.
      const bytes=new Uint8Array(count);
      try {
        let filled=0;
        while(filled<count){
          if(!active())return false;
          handle.offset=offset+filled;
          const piece=await handle.readBytes(count-filled);
          if(!piece.length||piece.length>count-filled)throw Error('incomplete');
          bytes.set(piece,filled);
          filled+=piece.length;
        }
      } catch {throw new SyncError('读取本机文件失败，请检查存储空间及文件完整性',true);}
      if (!active()) return false;
      info = await request(key, '?file=' + encodeURIComponent(filename) + '&part=' + index, bytes);
      validate(info,index+1);
      if(!active())return false;
      progress(offset+count);
    }
    return info.done;
  } finally {
    try {handle.close();}catch { /* The server acknowledgement is authoritative. */ }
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
  const [readFailed,setReadFailed]=useState(false);
  const [readAttempt,setReadAttempt]=useState(0);
  const [identity,setIdentity]=useState<Identity>();
  const [addressStatus,setAddressStatus]=useState('');
  const [addressAttempt,setAddressAttempt]=useState(0);
  const [enabled, setEnabled] = useState(() => autoUpload(db));
  const member=identity?.member ?? '';
  const [summary, setSummary] = useState(() => uploadSummary(db,member));
  const [status, setStatus] = useState('');
  const [progress,setProgress]=useState<UploadProgress>();
  const [finishedKind,setFinishedKind]=useState<Capture['kind']>();
  const [failure,setFailure]=useState<{kind:Capture['kind'];reason:string;at:number}>();
  const manual=useRef(new Set<number>());
  const activeId=useRef<number | undefined>(undefined);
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
  function pick(){
    for(const id of manual.current){
      manual.current.delete(id);
      const item=nextUpload(db,Date.now(),member,id);
      if(item)return item;
    }
    return autoUpload(db)?nextUpload(db,Date.now(),member):null;
  }
  async function run() {
    if (!identity?.operator || !mounted.current || working.current || AppState.currentState !== 'active') return;
    const session = epoch.current;
    const active = () => mounted.current && session === epoch.current && AppState.currentState === 'active';
    working.current = true;
    try {
      while (active()) {
        const row=pick();
        if(!row)break;
        activeId.current=row.id;
        setStatus('');
        try {
          if (!await upload(row, identity.key, active, p=>{if(active())setProgress(p);})||!active())break;
          uploadSuccess(db, row.id, Date.now());
          setFinishedKind(row.kind);
          setCompleted(Date.now());
        } catch (e) {
          if (!active()) break;
          const msg = e instanceof SyncError ? e.message : '无法读取或处理本机作品，请在相册中检查文件';
          const after=e instanceof SyncError&&e.retryable
            ? Date.now()+Math.min(300000,5000*2**Math.min(6,row.attempts)):Number.MAX_SAFE_INTEGER;
          uploadFailure(db,row.id,after,msg);
          setFailure({kind:row.kind,reason:msg,at:Date.now()});
        } finally {
          activeId.current=undefined;
          if(mounted.current)setProgress(undefined);
        }
        refresh();
      }
    } catch { setStatus('上传暂缓，本机文件已保留'); }
    finally { working.current = false; }
  }
  useEffect(()=>{
    mounted.current=true;
    void loadIdentity().then(value=>{if(mounted.current)setIdentity(value)})
      .catch(()=>{if(mounted.current)setReadFailed(true);})
      .finally(()=>setLoaded(true));
    return ()=>{mounted.current=false;epoch.current++;};
  },[readAttempt]);
  useEffect(()=>{
    refresh();
    if(!identity?.operator)return;
    void run();
    const timer=setInterval(()=>void run(),6000);
    const sub=AppState.addEventListener('change',value=>{
      if(value==='active'){refresh();void run();}
      else {
        epoch.current++;
        if(activeId.current!==undefined)manual.current.add(activeId.current);
        setProgress(undefined);
      }
    });
    return ()=>{epoch.current++;manual.current.clear();clearInterval(timer);sub.remove();};
  },[db,identity]);
  function toggle(on: boolean) {
    if(!on){epoch.current++;manual.current.clear();setProgress(undefined);}
    setAutoUpload(db,on);
    setEnabled(on);
    setStatus('');
    if (on) void run();
  }
  function retryOne(id:number) {
    if(!identity?.operator||activeId.current===id||manual.current.has(id))return;
    try{
      if(!queueOne(db,member,id)){refresh();return;}
      manual.current.add(id);
      refresh();
      void run();
    }catch {setStatus('未能保存补传任务，请检查手机存储空间后重试');}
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
    async notebook(entry?:Maintenance & {id:string}){
      if(!identity?.member)throw new NotebookDenied();
      await request(identity.key,'',entry?JSON.stringify(entry):undefined,false,true);
    },
    address:identity?.address, addressStatus, retryAddress:()=>setAddressAttempt(count=>count+1),
    completed,finishedKind,progress,failure,loaded,enabled,member,operator:identity?.operator||'',paired:!!identity,summary,status,connect,toggle,retryOne,
    readFailed,retryIdentity(){setLoaded(false);setReadFailed(false);setReadAttempt(n=>n+1);},
    added(send:boolean,id:number) {
      if(send)manual.current.add(id);
      refresh();
      if(send)void run();
    },
    syncOld() { if(!member){queueHistory(db);retryUploads(db,member);refresh();toggle(true);} },
    retry() { retryUploads(db,member);refresh();toggle(true); },
    async requestDeletion(){
      if(!identity?.member)throw Error('请联系相册管理员');
      await request(identity.key,'?action=erase',JSON.stringify({action:'erase'}));
      toggle(false);
    },
    async unpair() {toggle(false);await SecureStore.deleteItemAsync(KEY);setIdentity(undefined);}
  };
}
export type Cloud = ReturnType<typeof useCloud>;
