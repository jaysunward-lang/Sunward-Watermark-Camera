import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, AppState, BackHandler, Linking, Pressable, StyleSheet, Text, View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import {
  CameraView, useCameraPermissions, useMicrophonePermissions,
  type CameraCapturedPicture, type CameraMode, type CameraType,
} from 'expo-camera';
import { StatusBar } from 'expo-status-bar';
import { File } from 'expo-file-system';
import { SQLiteProvider, useSQLiteContext, type SQLiteDatabase } from 'expo-sqlite';
import { releaseCapture } from 'react-native-view-shot';
import { currentTemplate, formatStamp, initialize } from './database';
import { storeMedia, supportsVideo, type Frame } from './media';
import { Composer, Watermark, type RenderJob } from './Watermark';
import { Album, Editor, gold, Icon } from './Panels';
import { LensControls } from './LensControls';
import { useCloud } from './cloud';
import { CloudPanel } from './CloudPanel';

const init = async (db: SQLiteDatabase) => initialize(db);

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
  const [page, setPage] = useState<'camera' | 'album' | 'editor' | 'cloud'>('camera');
  const cloud = useCloud(db);
  const [zoom, setZoom] = useState(0);
  const [permission, askCamera, refresh] = useCameraPermissions();
  const [microphone, askMic] = useMicrophonePermissions();
  const camera = useRef<CameraView>(null);
  const busy = useRef(false);
  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState<CameraMode>('picture');
  const [facing, setFacing] = useState<CameraType>('back');
  const [flash, setFlash] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [frame, setFrame] = useState<Frame>();
  const [job, setJob] = useState<RenderJob>();
  const [status, setStatus] = useState<'idle' | 'recording' | 'saving'>('idle');
  const [seconds, setSeconds] = useState(0);
  const [saved, setSaved] = useState(0);
  const video = mode === 'video';
  const recording = status === 'recording';
  const locked = status !== 'idle';

  useEffect(() => {
    const changing = AppState.addEventListener('change', state => {
      if (state === 'active') void refresh();
      if (state === 'background' && recording) camera.current?.stopRecording();
    });
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (locked) return true;
      if (page === 'camera') return false;
      setPage('camera');
      return true;
    });
    return () => { changing.remove(); back.remove(); };
  }, [page, locked, recording, refresh]);

  useEffect(() => {
    if (page !== 'camera') return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [page]);

  function open(page: 'editor' | 'album' | 'cloud') {
    setReady(false);
    setZoom(0);
    setPage(page);
  }
  function changeMode(next: CameraMode) {
    if (mode === next) return;
    if (next === 'video' && !supportsVideo) {
      Alert.alert('需要安装原生版', '当前运行环境没有视频水印组件。请安装 Sunward 原生版后再录制。');
      return;
    }
    setReady(false);
    setFlash(false);
    setZoom(0);
    setMode(next);
  }

  async function shoot() {
    const device = camera.current;
    if (recording) {
      device?.stopRecording();
      return;
    }
    if (!device || !ready || busy.current) return;
    busy.current = true;
    let snapshot: string | undefined;
    let source: string | undefined;
    try {
      if (video && !microphone?.granted && !(await askMic()).granted) {
        Alert.alert('需要麦克风权限', '录制有声视频需要使用麦克风。', [
          { text: '取消' }, { text: '去设置', onPress: () => void Linking.openSettings() },
        ]);
        return;
      }
      if (device !== camera.current) return;
      const time = Date.now();
      const current = { template, capturedAt: time, stamp: formatStamp(time) };
      setFrame(current);
      let picture: CameraCapturedPicture | undefined;
      if (video) {
        setSeconds(0);
        setStatus('recording');
        const result = await device.recordAsync({ maxDuration: 60, progressUpdateInterval: 0.5 });
        if (!result?.uri) throw new Error('未收到视频文件');
        source = result.uri;
        setStatus('saving');
      } else {
        setStatus('saving');
        picture = await device.takePictureAsync({ quality: 0.95 });
        source = picture.uri;
      }
      snapshot = await new Promise<string>((resolve, reject) =>
        setJob({ frame: current, picture, resolve, reject }));
      setJob(undefined);
      await storeMedia(db, current, snapshot, video ? source : undefined);
      setSaved(Date.now());
      cloud.added();
      // The camera source is a temporary cache file. The watermarked copy is now durable.
      try { new File(source).delete(); } catch { /* The OS may already have cleared it. */ }
    } catch (error) {
      if (__DEV__) console.error(error);
      Alert.alert('未能保存作品', '请检查相机权限和剩余空间后重试。视频合成时请保持应用在前台。');
    } finally {
      if (snapshot) releaseCapture(snapshot);
      setJob(undefined);
      setFrame(undefined);
      setStatus('idle');
      busy.current = false;
    }
  }

  const close = () => setPage('camera');
  if (page === 'cloud') return <CloudPanel cloud={cloud} close={close} />;
  if (page === 'editor') return <Editor initial={template} close={close}
    apply={value => { setTemplate(value); close(); }} />;
  if (page === 'album') return <Album close={close} />;

  return <>
    <View style={s.top}>
      <View style={s.brand}><View style={s.sun} /><Text style={s.wordmark}>SUNWARD</Text></View>
      <Pressable accessibilityLabel="私人云相册" hitSlop={8} disabled={locked} onPress={() => open('cloud')}>
        <Text style={[s.small, cloud.enabled && s.active]}>云相册{cloud.summary.pending ? ' · '+cloud.summary.pending : ''}</Text>
      </Pressable>
      <Pressable disabled={locked || facing === 'front'} hitSlop={10} onPress={() => setFlash(!flash)}>
        <Text style={[s.small, flash && s.active]}>{video ? '补光' : '闪光'}  {flash ? '开' : '关'}</Text>
      </Pressable>
      <Pressable accessibilityLabel="翻转镜头" hitSlop={12} disabled={locked} onPress={() => {
        setReady(false); setZoom(0); setFlash(false); setFacing(facing === 'back' ? 'front' : 'back');
      }}><Icon name="flip" /></Pressable>
    </View>
    <View style={s.finder}>
      {permission?.granted ? <>
        <CameraView key={facing + mode} ref={camera} style={StyleSheet.absoluteFill}
          facing={facing} zoom={zoom} mode={mode} flash={flash && !video ? 'on' : 'off'}
          enableTorch={flash && video} videoQuality="720p"
          onRecordingProgress={event => setSeconds(Math.floor(event.duration))}
          onCameraReady={() => setReady(true)}
          onMountError={() => { setReady(false); Alert.alert('相机不可用', '请确认其他应用已释放相机。'); }} />
        <View style={s.bottom} pointerEvents="none">
          <Watermark frame={frame ?? { template, capturedAt: now, stamp: formatStamp(now) }} />
        </View>
        <LensControls key={facing + mode} camera={camera} ready={ready} onZoom={setZoom} />
        {recording && <Text style={s.rec}>●  {seconds} / 60 秒</Text>}
        {!locked && now - saved < 1800 && <Text style={s.toast}>已保存到本机相册</Text>}
      </> : <View style={s.center}>
        <Text style={s.label}>Sunward 水印相机</Text>
        <Text style={s.help}>开启相机后即可拍摄。作品默认仅保存在此设备的应用内。</Text>
        {permission && <Pressable style={s.button} onPress={() =>
          permission.canAskAgain ? void askCamera() : void Linking.openSettings()}>
          <Text style={s.dark}>{permission.canAskAgain ? '开启相机' : '去设置开启相机'}</Text>
        </Pressable>}
      </View>}
    </View>
    <View style={s.modes}>
      <Pressable hitSlop={10} disabled={locked} onPress={() => changeMode('picture')}>
        <Text style={[s.small, !video && s.active]}>照片</Text>
      </Pressable>
      <Pressable hitSlop={10} disabled={locked} onPress={() => changeMode('video')}>
        <Text style={[s.small, video && s.active]}>视频</Text>
      </Pressable>
    </View>
    <View style={s.controls}>
      <Pressable disabled={locked} style={s.side} onPress={() => open('album')}>
        <Icon name="album" /><Text style={s.small}>相册</Text>
      </Pressable>
      <Pressable accessibilityLabel={recording ? '停止录制' : video ? '开始录制' : '拍照'}
        disabled={!ready || !permission?.granted || status === 'saving'} onPress={shoot}
        style={[s.ring, !ready && { opacity: 0.4 }]}>
        <View style={[s.shutter, video && { backgroundColor: '#FF5949' }, recording && s.stop]} />
      </Pressable>
      <Pressable disabled={locked} style={s.side} onPress={() => open('editor')}>
        <Icon name="edit" /><Text style={s.small}>水印</Text>
      </Pressable>
    </View>
    {job && <Composer job={job} />}
    {status === 'saving' && <View style={[StyleSheet.absoluteFill, s.center, { backgroundColor: '#101416DE' }]}>
      <ActivityIndicator size="large" color={gold} />
      <Text style={s.label}>{video ? '正在合成视频，请保持应用在前台' : '正在保存照片'}</Text>
    </View>}
  </>;
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#101416' },
  top: { height: 58, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 16 },
  brand: { flexDirection: 'row', alignItems: 'center', flex: 1, gap: 9 },
  wordmark: { color: '#FFF', fontWeight: '900', fontSize: 16, letterSpacing: 1.5 },
  sun: { width: 17, height: 17, borderRadius: 9, backgroundColor: gold },
  finder: { flex: 1, overflow: 'hidden', backgroundColor: '#1B2226', borderRadius: 20 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 16, paddingHorizontal: 32 },
  bottom: { position: 'absolute', bottom: 0, left: 0, right: 0 },
  label: { color: 'white', fontSize: 18, fontWeight: '600', textAlign: 'center' },
  help: { color: '#B7C1C6', fontSize: 15, lineHeight: 24, textAlign: 'center' },
  dark: { fontWeight: '700', color: '#1A1A1A' },
  button: { backgroundColor: gold, paddingVertical: 14, paddingHorizontal: 24, borderRadius: 24 },
  small: { color: '#D1D6D9', fontSize: 14, fontWeight: '500' },
  active: { color: gold, fontWeight: '800' },
  modes: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', height: 56, gap: 44 },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-evenly', paddingBottom: 22 },
  side: { width: 66, alignItems: 'center', gap: 7, paddingVertical: 6 },
  ring: { width: 78, height: 78, borderRadius: 40, borderWidth: 3, borderColor: 'white',
    alignItems: 'center', justifyContent: 'center' },
  shutter: { width: 62, height: 62, borderRadius: 32, backgroundColor: 'white' },
  stop: { width: 30, height: 30, borderRadius: 6 },
  rec: { position: 'absolute', alignSelf: 'center', color: '#FFF', backgroundColor: '#AC2935',
    top: 16, borderRadius: 18, overflow: 'hidden', paddingHorizontal: 14, paddingVertical: 6 },
  toast: { position: 'absolute', alignSelf: 'center', top: 22, backgroundColor: '#101416CC',
    paddingHorizontal: 18, paddingVertical: 10, color: 'white', borderRadius: 20, overflow: 'hidden' },
});
