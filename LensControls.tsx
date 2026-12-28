import React, { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import type { CameraView } from 'expo-camera';

type Lens = {
  sunwardZoomRange(): Promise<[number, number]>;
  sunwardFocus(x: number, y: number): Promise<boolean>;
};

type Props = {
  camera: React.RefObject<CameraView | null>;
  ready: boolean;
  disabled: boolean;
  onZoom: (value: number) => void;
};

function distance(e: GestureResponderEvent) {
  const [a, b] = e.nativeEvent.touches;
  return b ? Math.hypot(b.pageX - a.pageX, b.pageY - a.pageY) : 0;
}

export function LensControls({ camera, ready, disabled, onZoom }: Props) {
  const [limits, setLimits] = useState([1, 1]);
  const [ratio, setRatio] = useState(1);
  const [point, setPoint] = useState<{ x: number; y: number }>();
  const [hint, setHint] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const gesture = useRef({ start: 0, base: 1, moved: false, x: 0, y: 0 });
  const frame = useRef({width: 1, height: 1});
  const native = () => camera.current?._cameraRef.current as unknown as Lens | undefined;
  useEffect(() => {
    let active = true;
    if (ready) {
      native()?.sunwardZoomRange?.().then(([raw, max]) => {
        if (active && Number.isFinite(raw) && Number.isFinite(max)) {
          setLimits([raw, Math.max(1, Math.min(8, raw, max))]);
        }
      }).catch(() => {});
    }
    return () => { active = false; clearTimeout(timer.current); };
  }, [ready]);
  function change(value: number) {
    const [raw, max] = limits;
    if (disabled || raw <= 1 || max <= 1) return;
    const next = Math.min(max, Math.max(1, value));
    setRatio(next);
    onZoom(Platform.OS === 'ios' ? Math.log(next) / Math.log(raw) : next / raw);
  }
  function start(e: GestureResponderEvent) {
    const d = distance(e);
    gesture.current = { start: d, base: ratio, moved: !!d,
      x: e.nativeEvent.locationX, y: e.nativeEvent.locationY };
  }
  function move(e: GestureResponderEvent) {
    const g = gesture.current;
    const d = distance(e);
    if (d > 0) {
      g.moved = true;
      if (!g.start) { g.start = d; g.base = ratio; }
      change(g.base * d / g.start);
    } else if (Math.hypot(e.nativeEvent.locationX - g.x, e.nativeEvent.locationY - g.y) > 10) {
      g.moved = true;
    }
  }
  async function release() {
    const {x,y,moved} = gesture.current;
    const {width,height} = frame.current;
    if (disabled || !ready || moved || x < 0 || y < 0 || x > width || y > height) return;
    const focus = native();
    let ok = false;
    try { ok = !!(await focus?.sunwardFocus?.(x / width, y / height)); } catch {}
    clearTimeout(timer.current);
    setPoint(ok ? {x,y} : undefined);
    setHint(ok ? '' : '当前镜头不支持点按对焦');
    timer.current = setTimeout(() => { setPoint(undefined); setHint(''); }, 1300);
  }
  const buttons = [1, 2, 3, 5, 8].filter(n => n <= limits[1]);
  return <>
    <View style={StyleSheet.absoluteFill} onLayout={e => { frame.current = e.nativeEvent.layout; }}
      onStartShouldSetResponder={() => ready && !disabled}
      onResponderGrant={start} onResponderMove={move} onResponderRelease={release}>
      {point && <View pointerEvents="none" style={[s.square, { left: point.x - 32, top: point.y - 32 }]} />}
      {!!hint && <Text pointerEvents="none" style={s.hint}>{hint}</Text>}
    </View>
    {ready && limits[1] > 1 && <View style={s.zoom}>
      {buttons.map(n => <Pressable key={n} disabled={disabled} accessibilityLabel={n+' 倍变焦'} onPress={() => change(n)}
        style={[s.key, Math.abs(n - ratio) < .05 && s.active]}>
        <Text style={{ color: Math.abs(n - ratio) < .05 ? '#171509' : '#fff', fontWeight:'700' }}>{n}×</Text>
      </Pressable>)}
      {!buttons.some(n => Math.abs(n - ratio)<.05) &&
        <Text style={{ color:'#ffcb56', paddingHorizontal: 5 }}>{ratio.toFixed(1)}×</Text>}
    </View>}
  </>;
}
const s=StyleSheet.create({
  zoom:{ position:'absolute',top:60,alignSelf:'center',flexDirection:'row',alignItems:'center',
    backgroundColor:'#101416A6',borderRadius:24,padding:3,gap:2 },
  key:{width:38,height:38,borderRadius:20,alignItems:'center',justifyContent:'center'},
  active:{backgroundColor:'#FFCB56'},
  square:{width:64,height:64,borderColor:'#FFCB56',borderWidth:2,borderRadius:8,position:'absolute'},
  hint:{alignSelf:'center',top:'45%',color:'white',backgroundColor:'#14181ACC',padding:10,borderRadius:12}
});
