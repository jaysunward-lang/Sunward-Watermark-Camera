import React, { useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { captureRef, releaseCapture } from 'react-native-view-shot';
import type { CameraCapturedPicture } from 'expo-camera';
import { flowLabel } from './database';
import type { Frame } from './media';

export function Watermark({ frame }: { frame: Frame }) {
  const split = frame.address.indexOf(', ');
  const address = split > 0 ? frame.address.slice(0, split+1)+'\n'+frame.address.slice(split+2) : frame.address;
  return (
    <View style={styles.area} pointerEvents="none">
      <View style={styles.plate}>
        <Text allowFontScaling={false} style={styles.title}>{frame.movement ? flowLabel(frame.movement)+'  ·  ' : ''}{frame.template.title}</Text>
        <Text allowFontScaling={false} style={styles.time}>{frame.stamp}</Text>
        {(!!frame.operator || !!frame.template.note) && <Text allowFontScaling={false} style={styles.note}>{[frame.operator,frame.template.note].filter(Boolean).join('  ·  ')}</Text>}
        <Text allowFontScaling={false} style={styles.address}>{address}</Text>
      </View>
    </View>
  );
}

export type RenderJob = {
  frame: Frame;
  picture?: CameraCapturedPicture;
  resolve: (uri: string) => void;
  reject: (error: Error) => void;
};

// Render only the captured image and the stamp. Never snapshot the live camera surface.
// Video needs just the transparent bottom strip, at the full width of the frame.
export function Composer({ job }: { job: RenderJob }) {
  const view = useRef<React.ComponentRef<typeof View>>(null);
  const { picture, frame } = job;
  const [loaded, setLoaded] = useState(!picture);
  const [laidOut, setLaidOut] = useState(false);
  useEffect(() => {
    const timeout = setTimeout(() => job.reject(new Error('水印合成超时')), 20000);
    return () => clearTimeout(timeout);
  }, [job]);
  useEffect(() => {
    if (!loaded || !laidOut) return;
    let active = true;
    const raf = requestAnimationFrame(() => {
      captureRef(view, { format: picture ? 'jpg' : 'png', quality: 0.94, result: 'tmpfile' })
        .then(uri => active ? job.resolve(uri) : releaseCapture(uri), job.reject);
    });
    return () => { active = false; cancelAnimationFrame(raf); };
  }, [job, picture, loaded, laidOut]);
  return (
    <View pointerEvents="none" style={styles.surface}>
      <View ref={view} collapsable={false} onLayout={() => setLaidOut(true)}
        style={picture ? { width: '100%', aspectRatio: picture.width / picture.height } : { width: '100%' }}>
        {picture && <Image style={StyleSheet.absoluteFill} source={{ uri: picture.uri }}
          resizeMode="contain" fadeDuration={0} onLoad={() => setLoaded(true)}
          onError={() => job.reject(new Error('无法读取照片'))} />}
        <View style={picture ? styles.bottom : undefined}><Watermark frame={frame} /></View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  surface: { ...StyleSheet.absoluteFill, justifyContent: 'center' },
  bottom: { position: 'absolute', bottom: 0, right: 0, left: 0 },
  area: { padding: 14, alignItems: 'flex-start' },
  plate: { paddingVertical: 10, paddingHorizontal: 13, backgroundColor: 'rgba(12,17,21,0.68)',
    borderLeftColor: '#FFCB56', borderLeftWidth: 4, borderRadius: 4, gap: 3, maxWidth: '100%' },
  title: { color: '#FFCF66', fontSize: 18, fontWeight: '800', lineHeight: 23 },
  time: { color: '#fff', fontSize: 16, fontVariant: ['tabular-nums'], fontWeight: '600' },
  note: { color: 'white', lineHeight: 18, fontSize: 14 },
  address: { color: '#F1F4F5', fontSize: 13, lineHeight: 17, fontWeight: '500', paddingTop: 4,
    marginTop: 2, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#FFFFFF64' },
});
