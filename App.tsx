import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, AppState, BackHandler, Image, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import {
  CameraView, useCameraPermissions, useMicrophonePermissions,
  type CameraCapturedPicture, type CameraType,
} from 'expo-camera';
import { StatusBar } from 'expo-status-bar';
import { File } from 'expo-file-system';
import { SQLiteProvider, useSQLiteContext, type SQLiteDatabase } from 'expo-sqlite';
import { releaseCapture } from 'react-native-view-shot';
import { currentTemplate, emptyDetails, formatStamp, initialize, flowLabel, lastFlow, rememberFlow, type Flow } from './database';
import { Home } from './Home';
import { Notebook } from './NotebookScreen';
import { DetailsForm } from './DetailsForm';
import { acceptMedia, discardDraft, keepVideoAwake, prepareMedia, type Draft, supportsVideo, type Frame } from './media';
import { Composer, Watermark, type RenderJob } from './Watermark';
import { Album, Editor, Movie, gold, Icon } from './Panels';
import { LensControls } from './LensControls';
import { useCloud } from './cloud';
import { CloudPanel } from './CloudPanel';
import { cameraConfig, CaptureError, clipTime, MAX_CLIP_SECONDS, startClip, watchPreview, type CaptureMode, type PreviewProbe, type RecordingPhase } from './capture';

const init = async (db: SQLiteDatabase) => initialize(db);
const checkPreview = Platform.OS === 'ios' && supportsVideo;
function releaseSource(uri: string) {
  try { new File(uri).delete(); } catch { /* Camera cache may have been cleared. */ }
}

class StartupBoundary extends React.Component<React.PropsWithChildren, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <View style={s.center}>
      <Text style={s.label}>暂时无法打开相机和本机相册</Text>
      <Text style={s.help}>请检查存储空间或更新应用。不要卸载，以免丢失本机作品。</Text>
      <Pressable onPress={() => this.setState({ failed: false })} style={s.button}><Text>重试</Text></Pressable>
    </View>;
  }
}

export default function App() {
  return <SafeAreaProvider>
    <SafeAreaView style={s.page}>
      <StatusBar style="light" />
      <StartupBoundary>
        <SQLiteProvider databaseName="sunward.sqlite" onInit={init}>
          <CameraScreen />
        </SQLiteProvider>
      </StartupBoundary>
    </SafeAreaView>
  </SafeAreaProvider>;
}

function CameraScreen() {
  const db = useSQLiteContext();
  const [template, setTemplate] = useState(() => currentTemplate(db));
  const [page, setPage] = useState<'home' | 'camera' | 'album' | 'editor' | 'cloud' | 'notebook'>('home');
  const origin=useRef<'home'|'camera'>('home');
  const cloud = useCloud(db);
  const [movement,setMovement]=useState<Flow>(()=>lastFlow(db));
  const [draft,setDraft]=useState<Draft>();
  const [details,setDetails]=useState(emptyDetails);
  const currentDraft=useRef<Draft | undefined>(undefined);
  const [committing,setCommitting]=useState(false);
  const [toast,setToast]=useState('');
  const [zoom, setZoom] = useState(0);
  const [permission, askCamera, refresh] = useCameraPermissions();
  const requestedCamera = useRef(false);
  const [microphone, askMic, refreshMic] = useMicrophonePermissions();
  const camera = useRef<CameraView>(null);
  const busy = useRef(false);
  const [ready, setReady] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [foreground, setForeground] = useState(AppState.currentState !== 'background');
  const [restarting, setRestarting] = useState(false);
  const clip = useRef<ReturnType<typeof startClip> | undefined>(undefined);
  const [mode, setMode] = useState<CaptureMode>('picture');
  const [silentPrimed, setSilentPrimed] = useState(false);
  const [facing, setFacing] = useState<CameraType>('back');
  const [flash, setFlash] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [frame, setFrame] = useState<Frame>();
  const [job, setJob] = useState<RenderJob>();
  const [status, setStatus] = useState<'idle' | 'permission' | RecordingPhase | 'saving'>('idle');
  const [seconds, setSeconds] = useState(0);
  const [saved, setSaved] = useState(0);
  const video = mode !== 'picture';
  const silent = mode === 'silent';
  const config = cameraConfig(mode, checkPreview && !silentPrimed);
  const recording = status === 'recording' || status === 'starting';
  const locked = status !== 'idle';
  const keepAwake = foreground && ((video && locked && status !== 'permission') ||
    (committing && draft?.item.kind === 'video') || cloud.progress?.kind === 'video');
  useEffect(() => {
    if (keepAwake) return keepVideoAwake();
  }, [keepAwake]);
  const inCamera = !!(cloud.loaded && cloud.operator && cloud.address && permission?.granted &&
    page === 'camera' && !draft && !previewError && !restarting);

  function resetPreview() {
    setPreviewError('');
    setReady(false);
    setSilentPrimed(false);
    setZoom(0);
  }
  function restartCamera() {
    if (busy.current) return;
    setRestarting(true);
    setFlash(false);
    resetPreview();
  }
  function failPreview(message: string) {
    clip.current?.stop(true);
    setReady(false);
    setPreviewError(message);
    setFlash(false);
  }

  useEffect(() => {
    if (!inCamera || !foreground || ready) return;
    if (!checkPreview) {
      const timeout = setTimeout(() => failPreview('相机没有响应，请重新打开相机。'), 10000);
      return () => clearTimeout(timeout);
    }
    return watchPreview(async () => {
      const view = camera.current?._cameraRef.current as unknown as PreviewProbe | null;
      if (!view) return 'session';
      return view.sunwardPreviewStatus(config.video, facing === 'front');
    }, error => {
      if (error) failPreview(error);
      else if (config.priming) setSilentPrimed(true);
      else setReady(true);
    });
  }, [inCamera, foreground, ready, facing, mode, config.video, config.priming]);

  useEffect(() => {
    if (!restarting) return;
    // The old view is now detached. Give its capture queue time to stop.
    const timer = setTimeout(() => setRestarting(false), 500);
    return () => clearTimeout(timer);
  }, [restarting]);

  useEffect(() => {
    if (!cloud.loaded || !cloud.operator || page !== 'camera' || !permission ||
        permission.status !== 'undetermined' || requestedCamera.current) return;
    requestedCamera.current = true;
    void askCamera().catch(() => { /* The manual camera permission control stays available. */ });
  }, [cloud.loaded, cloud.operator, page, permission, askCamera]);

  useEffect(()=>{
    if(cloud.completed){
      setSaved(cloud.completed);
      setToast((cloud.finishedKind==='video'?'视频':'照片')+'已上传到网站相册');
    }
  },[cloud.completed]);
  useEffect(()=>{
    if(cloud.failure){
      setSaved(cloud.failure.at);
      setToast((cloud.failure.kind==='video'?'视频':'照片')+'上传失败，点「上传」查看原因');
    }
  },[cloud.failure]);
  useEffect(() => {
    let current = true;
    const changing = AppState.addEventListener('change', state => {
      if (state === 'active') {
        setForeground(true);
        void refresh();
        if (mode === 'video') void refreshMic().then(result => {
          if (current && !result.granted && !busy.current) {
            resetPreview();
            setMode('picture');
          }
        }).catch(() => {});
      }
      if (state === 'background' || (checkPreview && state === 'inactive')) {
        setForeground(false);
        if (checkPreview) setReady(false);
        if (state === 'background') clip.current?.stop(true);
      }
    });
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (locked || draft) return true;
      if (!cloud.operator || page === 'home' || page === 'notebook') return false;
      if (page === 'camera') goHome();
      else setPage(origin.current);
      return true;
    });
    return () => { current = false; changing.remove(); back.remove(); };
  }, [page, locked, mode, refresh, refreshMic, draft,cloud.operator]);

  useEffect(() => {
    if (page !== 'camera' || locked || draft) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [page, locked, draft]);

  function goHome() {
    resetPreview();
    setFlash(false);
    setMode('picture');
    setPage('home');
  }
  function open(next: 'camera'|'editor' | 'album' | 'cloud' | 'notebook') {
    if(busy.current)return;
    origin.current=page==='camera'?'camera':'home';
    resetPreview();
    setPage(next);
  }
  async function changeMode(next: CaptureMode) {
    if (mode === next || busy.current) return;
    if (next !== 'picture' && !supportsVideo) {
      Alert.alert('需要安装原生版', '当前运行环境没有视频水印组件。请安装 Sunward记事本原生版后再录制。');
      return;
    }
    if (next === 'video' && !microphone?.granted) {
      busy.current = true;
      setStatus('permission');
      try {
        if (!(await askMic()).granted) {
          Alert.alert('需要麦克风权限', '有声视频需要麦克风权限。也可以选择无声录像，只录画面。', [
            { text: '取消', style: 'cancel' }, { text: '无声录像', onPress: () => void changeMode('silent') },
            { text: '去设置', onPress: () => void Linking.openSettings() },
          ]);
          return;
        }
      } catch {
        Alert.alert('无法访问麦克风', '可选择「无声录像」继续拍摄，或检查麦克风权限后重试。');
        return;
      } finally {
        busy.current = false;
        setStatus('idle');
      }
    }
    // Discard the interrupted audio session, even when its queue is stuck.
    if (checkPreview && mode === 'video' && next === 'silent') restartCamera();
    else { resetPreview(); setFlash(false); }
    setMode(next);
  }

  async function shoot() {
    const device = camera.current;
    if (clip.current) {
      clip.current.stop();
      return;
    }
    if (!device || !foreground || !ready || config.priming || busy.current || !cloud.address) return;
    busy.current = true;
    let snapshot: string | undefined;
    let source: string | undefined;
    try {
      const time = Date.now();
      const current = { template, address: cloud.address, movement, operator:cloud.operator,member:cloud.member, capturedAt: time, stamp: formatStamp(time) };
      setFrame(current);
      let picture: CameraCapturedPicture | undefined;
      if (video) {
        clip.current = startClip(device, (phase, elapsed) => {
          setStatus(phase);
          setSeconds(elapsed);
        }, releaseSource);
        try { source = await clip.current.result; }
        finally { clip.current = undefined; }
        setStatus('saving');
      } else {
        setStatus('saving');
        picture = await device.takePictureAsync({ quality: 0.95 });
        source = picture.uri;
      }
      snapshot = await new Promise<string>((resolve, reject) =>
        setJob({ frame: current, picture, resolve, reject }));
      setJob(undefined);
      const preview=await prepareMedia(current,snapshot,video?source:undefined);
      currentDraft.current=preview;
      resetPreview();setDetails(emptyDetails);setDraft(preview);
    } catch (error) {
      if (__DEV__) console.error(error);
      if (video && !source) {
        failPreview(error instanceof CaptureError ? error.message : silent
          ? '无声录像中断，请检查镜头是否被占用和手机剩余空间。'
          : '录像中断，请检查麦克风和剩余空间，或改用无声录像。');
      } else {
        Alert.alert('未能保存作品', '请检查相机权限和剩余空间后重试。视频合成时请保持应用在前台。');
      }
    } finally {
      if(source)releaseSource(source);
      if (snapshot) releaseCapture(snapshot);
      setJob(undefined);
      setFrame(undefined);
      setStatus('idle');
      busy.current = false;
    }
  }

  async function decide(action:'undo'|'upload'|'local'){
    if(!draft||currentDraft.current!==draft||busy.current)return;
    busy.current=true;setCommitting(true);
    try {
      if(action!=='undo'){
        const send=action==='upload';
        const id=await acceptMedia(db,{...draft,item:{...draft.item,...details}},send);
        setSaved(Date.now());
        setToast(send?'已加入上传队列，可点「上传」查看进度':'已保存到本机相册');
        cloud.added(send,id);
      }
      currentDraft.current=undefined;
      discardDraft(draft);setDraft(undefined);setDetails(emptyDetails);
    } catch {Alert.alert('未能保存作品或上传任务','请检查手机存储空间，预览仍然保留，可以重试。');}
    finally {busy.current=false;setCommitting(false);}
  }
  const close = () => setPage(origin.current);
  if(!cloud.loaded)return <View style={s.center}><ActivityIndicator color={gold}/></View>;
  if(cloud.readFailed)return <View style={s.center}>
    <Text style={s.label}>暂时无法读取登记信息</Text>
    <Text style={s.help}>请解锁手机后重试，无需重新登记。</Text>
    <Pressable style={s.button} onPress={cloud.retryIdentity}><Text style={s.dark}>重试</Text></Pressable>
  </View>;
  if(!cloud.operator)return <CloudPanel key="registration" cloud={cloud} close={goHome}/>;
  if(page==='home')return <Home cloud={cloud} open={open}/>;
  if(page==='notebook')return <Notebook key={cloud.member} cloud={cloud} close={goHome}/>;
  if(draft) return <KeyboardAvoidingView style={{flex:1}} behavior={Platform.OS==='ios'?'padding':undefined}>
    <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={{flexGrow:1}}>
    <View style={[s.top,{justifyContent:'space-between'}]}>
      <Text style={s.label}>{flowLabel(draft.item.movement)} · {draft.item.kind==='photo'?'照片':silent?'无声视频':'视频'}预览</Text>
      <Text style={s.small}>尚未上传</Text>
    </View>
    <View style={[s.finder,{minHeight:130}]}>
      {draft.item.kind==='photo'?<Image source={{uri:draft.file.uri}} resizeMode="contain" style={{flex:1}}/>:<Movie uri={draft.file.uri} silent={silent}/>}
    </View>
    <View style={s.review}>
      <Text style={s.reviewBy}>{draft.item.operator}  ·  {draft.item.stamp}</Text>
      <Text style={s.reviewAddress}>{cloud.address}</Text>
    </View>
    <DetailsForm member={draft.item.member} value={details} change={setDetails} disabled={committing}/>
    <View style={{flexDirection:'row',gap:14,paddingHorizontal:16,paddingBottom:16}}>
      <Pressable accessibilityRole="button" accessibilityHint="放弃本次拍摄并返回相机，不保存或上传" style={[s.button,{flex:1,backgroundColor:'#293237'}]} disabled={committing} onPress={()=>void decide('undo')}><Text style={s.label}>撤销</Text></Pressable>
      <Pressable accessibilityRole="button" accessibilityHint="将当前作品保存并上传到负责人相册" style={[s.button,{flex:1}]} disabled={committing} onPress={()=>void decide('upload')}><Text style={[s.label,s.dark]}>{committing?'处理中…':'上传'}</Text></Pressable>
    </View>
    {!cloud.member&&<Pressable disabled={committing} style={{paddingBottom:14}} onPress={()=>void decide('local')}><Text style={[s.small,{textAlign:'center'}]}>仅存本机</Text></Pressable>}
    </ScrollView>
  </KeyboardAvoidingView>;
  if (page === 'cloud') return <CloudPanel cloud={cloud} close={close} />;
  if (page === 'album') return <Album cloud={cloud} close={close} />;
  if (!cloud.address) return <View style={s.center}>
    {!cloud.addressStatus && <ActivityIndicator color={gold}/>}
    <Text style={s.help}>{cloud.addressStatus || '正在获取仓库地址…'}</Text>
    <Pressable onPress={goHome}><Text style={s.active}>返回首页</Text></Pressable>
    {!!cloud.addressStatus && <>
      <Pressable style={s.button} onPress={cloud.retryAddress}><Text style={s.dark}>重试</Text></Pressable>
      <Pressable style={s.button} onPress={()=>open('cloud')}><Text style={s.dark}>上传管理</Text></Pressable>
    </>}
  </View>;
  if (page === 'editor') return <Editor initial={template} address={cloud.address} close={close}
    apply={value => { setTemplate(value); close(); }} />;

  return <>
    <View style={s.top}>
      <Pressable style={s.brand} accessibilityLabel="返回首页" hitSlop={8} disabled={locked} onPress={goHome}>
        <Icon name="back"/><Text style={s.wordmark}>首页</Text>
      </Pressable>
      <Pressable accessibilityLabel="上传管理" hitSlop={8} disabled={locked} onPress={() => open('cloud')}>
        <Text style={[s.small,cloud.enabled&&s.active,!!cloud.summary.failed&&!cloud.progress&&{color:'#FFA692'}]}>上传{cloud.progress?' '+cloud.progress.percent+'%':cloud.summary.failed?' · 失败 '+cloud.summary.failed:cloud.summary.pending?' · '+cloud.summary.pending:''}</Text>
      </Pressable>
      <Pressable disabled={locked || facing === 'front'} hitSlop={10} onPress={() => setFlash(!flash)}>
        <Text style={[s.small, flash && s.active]}>{video ? '补光' : '闪光'}  {flash ? '开' : '关'}</Text>
      </Pressable>
      <Pressable accessibilityLabel="翻转镜头" hitSlop={12} disabled={locked} onPress={() => {
        resetPreview(); setFlash(false); setFacing(facing === 'back' ? 'front' : 'back');
      }}><Icon name="flip" /></Pressable>
    </View>
    <View style={s.finder}>
      {previewError ? <View style={s.center}>
        <Text style={s.label}>{video ? '暂时无法录像' : '取景未就绪'}</Text>
        <Text style={s.help}>{previewError}</Text>
        {mode === 'video' && <Pressable style={s.button} disabled={locked} onPress={() => changeMode('silent')}>
          <Text style={s.dark}>通话中？改用无声录像</Text>
        </Pressable>}
        <Pressable style={mode === 'video' ? s.retry : s.button} disabled={locked} onPress={restartCamera}>
          <Text style={mode === 'video' ? s.small : s.dark}>重新打开相机</Text>
        </Pressable>
      </View> : restarting ? <View style={s.center}><ActivityIndicator color={gold}/></View> : permission?.granted ? <>
        <CameraView key={checkPreview ? 'camera' : facing + mode} ref={camera} style={StyleSheet.absoluteFill}
          facing={facing} zoom={zoom} mute={config.mute} mode={config.video ? 'video' : 'picture'} flash={flash && !video ? 'on' : 'off'}
          enableTorch={flash && video} videoQuality="1080p"
          onRecordingProgress={event => clip.current?.progress(event.duration)}
          onCameraReady={() => { if (!checkPreview) setReady(true); }}
          onMountError={() => failPreview('相机连接中断，请重新打开相机。')} />
        <View style={s.bottom} pointerEvents="none">
          <Watermark frame={frame ?? { template, address:cloud.address, movement,operator:cloud.operator,capturedAt: now, stamp: formatStamp(now) }} />
        </View>
        <LensControls key={facing + mode} camera={camera} ready={ready}
          disabled={locked && status !== 'recording'} onZoom={setZoom} />
        {(recording || status === 'stopping') && <Text style={s.rec}>
          {silent ? '无声  ' : ''}{status === 'starting' ? '正在启动录像…' : status === 'stopping' ? '正在结束录像…' : '●  ' + clipTime(seconds) + ' / ' + clipTime(MAX_CLIP_SECONDS)}
        </Text>}
        {silent && !locked && ready && now - saved >= 3200 &&
          <Text pointerEvents="none" style={s.silent}>无声录像 · 只录画面</Text>}
        {status === 'permission' && <Text style={s.toast}>正在检查麦克风权限…</Text>}
        {video && !locked && ready && now - saved >= 3200 &&
          <Pressable accessibilityRole="button" accessibilityLabel="重新打开相机" hitSlop={8}
            style={s.restart} onPress={restartCamera}>
            <Text style={s.small}>重开镜头</Text>
          </Pressable>}
        {!locked && !ready && <Text style={s.toast}>{video ? '正在准备录像…' : '正在启动相机…'}</Text>}
        {!locked && ready && now - saved < 3200 && <Text style={s.toast}>{toast}</Text>}
      </> : <View style={s.center}>
        <Text style={s.label}>Sunward记事本</Text>
        <Text style={s.help}>先选入库或出库。拍完可预览，确认后再上传。</Text>
        {permission && <Pressable style={s.button} onPress={() =>
          permission.canAskAgain ? void askCamera() : void Linking.openSettings()}>
          <Text style={s.dark}>{permission.canAskAgain ? '开启相机' : '去设置开启相机'}</Text>
        </Pressable>}
      </View>}
    </View>
    <View style={s.modes}>
      {(['in','out'] as Flow[]).map(value=><Pressable key={value} disabled={locked}
        onPress={()=>{rememberFlow(db,value);setMovement(value);}}
        style={{paddingVertical:9,paddingHorizontal:14,borderRadius:17,backgroundColor:value===movement?gold:'#263136'}}>
        <Text style={[s.small,value===movement&&s.dark]}>{flowLabel(value)}</Text>
      </Pressable>)}
      {(['picture','video','silent'] as const).map(value =>
        <Pressable key={value} accessibilityRole="button" accessibilityState={{selected:mode === value}}
          accessibilityHint={value === 'silent' ? '通话时只录画面，不使用麦克风' : undefined}
          style={s.mode} disabled={locked} onPress={() => changeMode(value)}>
          <Text style={[s.small, mode === value && s.active]}>{value === 'picture' ? '照片' : value === 'video' ? '视频' : '无声录像'}</Text>
        </Pressable>)}
    </View>
    <View style={s.controls}>
      <Pressable disabled={locked} style={s.side} onPress={() => open('album')}>
        <Icon name="album" /><Text style={s.small}>相册</Text>
      </Pressable>
      <Pressable accessibilityLabel={recording ? '停止录制' : video ? '开始录制' : '拍照'}
        disabled={!recording && (!ready || !foreground || !permission?.granted || locked)} onPress={shoot}
        style={[s.ring, !recording && (!ready || locked) && { opacity: 0.4 }]}>
        <View style={[s.shutter, video && { backgroundColor: '#FF5949' }, recording && s.stop]} />
      </Pressable>
      <Pressable disabled={locked} style={s.side} onPress={() => open('editor')}>
        <Icon name="edit" /><Text style={s.small}>水印</Text>
      </Pressable>
    </View>
    {job && <Composer job={job} />}
    {status === 'saving' && <View style={[StyleSheet.absoluteFill, s.center, { backgroundColor: '#101416DE' }]}>
      <ActivityIndicator size="large" color={gold} />
      <Text style={s.label}>{video ? '正在合成视频，请保持应用在前台' : '正在生成预览'}</Text>
      {video&&<Text style={s.help}>长视频需要更多处理时间，合成后可预览并选择上传。</Text>}
    </View>}
  </>;
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#101416' },
  top: { height: 58, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 16 },
  brand: { flexDirection: 'row', alignItems: 'center', flex: 1, gap: 9 },
  wordmark: { color: '#FFF', fontWeight: '900', fontSize: 16, letterSpacing: 0.1, flexShrink:1 },
  finder: { flex: 1, overflow: 'hidden', backgroundColor: '#1B2226', borderRadius: 20 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 16, paddingHorizontal: 32 },
  bottom: { position: 'absolute', bottom: 0, left: 0, right: 0 },
  label: { color: 'white', fontSize: 18, fontWeight: '600', textAlign: 'center' },
  review: { alignItems:'center', paddingHorizontal:16, paddingVertical:14, gap:5 },
  reviewBy: { color:'#FAFBFC', fontSize:14, fontWeight:'600', textAlign:'center' },
  reviewAddress: { color:'#B7C1C6', fontSize:13, lineHeight:18, textAlign:'center' },
  help: { color: '#B7C1C6', fontSize: 15, lineHeight: 24, textAlign: 'center' },
  dark: { fontWeight: '700', color: '#1A1A1A' },
  button: { backgroundColor: gold, paddingVertical: 14, paddingHorizontal: 24, borderRadius: 24 },
  small: { color: '#D1D6D9', fontSize: 14, fontWeight: '500' },
  active: { color: gold, fontWeight: '800' },
  modes: { flexDirection: 'row', justifyContent: 'space-evenly', alignItems: 'center', minHeight: 64 },
  mode: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center' },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-evenly', paddingBottom: 22 },
  side: { width: 66, alignItems: 'center', gap: 7, paddingVertical: 6 },
  ring: { width: 78, height: 78, borderRadius: 40, borderWidth: 3, borderColor: 'white',
    alignItems: 'center', justifyContent: 'center' },
  shutter: { width: 62, height: 62, borderRadius: 32, backgroundColor: 'white' },
  stop: { width: 30, height: 30, borderRadius: 6 },
  rec: { position: 'absolute', alignSelf: 'center', color: '#FFF', backgroundColor: '#AC2935',
    minWidth:142, textAlign:'center', fontVariant:['tabular-nums'],
    top: 16, borderRadius: 18, overflow: 'hidden', paddingHorizontal: 14, paddingVertical: 6 },
  restart: { position:'absolute', top:12, right:12, backgroundColor:'#101416CC', paddingHorizontal:12,
    paddingVertical:8, borderRadius:18 },
  retry: { paddingVertical:12, paddingHorizontal:20 },
  silent: { position:'absolute', top:12, left:12, color:gold, backgroundColor:'#101416E6',
    fontSize:14, fontWeight:'600', paddingHorizontal:12, paddingVertical:8, borderRadius:18, overflow:'hidden' },
  toast: { position: 'absolute', alignSelf: 'center', top: 22, backgroundColor: '#101416CC',
    paddingHorizontal: 18, paddingVertical: 10, color: 'white', borderRadius: 20, overflow: 'hidden' },
});
