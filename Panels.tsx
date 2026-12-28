import React, { useState } from 'react';
import {
  Alert, FlatList, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView,
  StyleSheet, Text, TextInput, View,
} from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import { useVideoPlayer, VideoView } from 'expo-video';
import Svg, { Path } from 'react-native-svg';
import {
  flowLabel, formatStamp, transfers, saveTemplate, templates, type Template,
} from './database';
import { mediaFile, shareCapture } from './media';
import { Watermark } from './Watermark';
import type { Cloud } from './cloud';
import { TransferCard, transferLabel } from './Transfer';

export const gold = '#FFCB56';
const paths = {
  flip: 'M3 10a9 9 0 0 1 15-5l3 3m0-5v5h-5m5 6a9 9 0 0 1-15 5l-3-3m0 5v-5h5',
  album: 'M5 3H19Q21 3 21 5V19Q21 21 19 21H5Q3 21 3 19V5Q3 3 5 3ZM3 17L9 11L14 16L17 13L21 17M15 8h1',
  edit: 'M14 5l5 5M4 20l5-1L21 7a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0L5 15Z',
  back: 'M15 5l-7 7 7 7',
  play: 'M6 4v16l13-8Z',
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return <Svg width={23} height={23} viewBox="0 0 24 24">
    <Path d={paths[name]} stroke="white" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none" />
  </Svg>;
}

function Header({ label, close }: { label: string; close: () => void }) {
  return <View style={s.header}>
    <Pressable accessibilityLabel="返回" hitSlop={12} onPress={close}><Icon name="back" /></Pressable>
    <Text style={s.title}>{label}</Text><View style={{ width: 23 }} />
  </View>;
}

export function Editor({ initial, address, close, apply }: {
  initial: Template; address: string; close: () => void; apply: (template: Template) => void;
}) {
  const db = useSQLiteContext();
  const [options] = useState(() => templates(db));
  const [draft, setDraft] = useState(initial);
  const [time] = useState(Date.now);
  function save() {
    try { apply(saveTemplate(db, draft)); }
    catch { Alert.alert('保存失败', '请检查水印文字后重试。'); }
  }
  return <KeyboardAvoidingView style={s.full} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <Header label="水印设置" close={close} />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.body}>
      <View style={s.preview}><Watermark frame={{ template: draft, address, stamp: formatStamp(time), capturedAt: time }} /></View>
      <Text style={s.hint}>选择模板</Text>
      <View style={s.row}>{options.map((item, i) =>
        <Pressable key={item.id} style={[s.chip, item.id === draft.id && s.selected]} onPress={() => setDraft(item)}>
          <Text style={{ color: draft.id === item.id ? gold : '#fff' }}>模板 {i + 1}</Text>
        </Pressable>)}</View>
      <Text style={s.hint}>标题</Text>
      <TextInput style={s.input} value={draft.title} maxLength={20} placeholder="公司、团队或项目名称"
        placeholderTextColor="#949B9F" onChangeText={title => setDraft({ ...draft, title })} />
      <Text style={s.hint}>备注（选填）</Text>
      <TextInput style={s.input} value={draft.note} maxLength={36} placeholder="工作内容或单号"
        placeholderTextColor="#949B9F" onChangeText={note => setDraft({ ...draft, note })} />
      <Pressable disabled={!draft.title.trim()} onPress={save}
        style={[s.action, !draft.title.trim() && { opacity: 0.4 }]}><Text style={s.actionText}>保存并使用</Text></Pressable>
    </ScrollView>
  </KeyboardAvoidingView>;
}

export function Movie({ uri, silent = false }: { uri: string; silent?: boolean }) {
  const player = useVideoPlayer(uri, player => {
    if (silent) {
      player.muted = true;
      player.audioMixingMode = 'mixWithOthers';
    }
  });
  return <VideoView style={s.full} player={player} contentFit="contain" nativeControls />;
}

export function Album({ close, cloud }: { close: () => void; cloud:Cloud }) {
  const db = useSQLiteContext();
  const [limit,setLimit]=useState(30);
  const items=React.useMemo(()=>transfers(db,cloud.member,limit),[db,cloud.member,cloud.summary,limit]);
  const [selectedId,setSelected] = useState<number>();
  const selected=items.find(item=>item.id===selectedId);
  if (selected) {
    const uri = mediaFile(selected.filename).uri;
    return <View style={s.full}>
      <Header label={selected.title} close={() => setSelected(undefined)} />
      {selected.kind === 'photo'
        ? <Image style={s.full} source={{ uri }} resizeMode="contain" />
        : <Movie uri={uri} />}
      <ScrollView style={{flexGrow:0,maxHeight:'48%'}} contentContainerStyle={{paddingHorizontal:16,paddingTop:12,gap:6}}>
        {!!selected.carrier&&<Text style={s.hint}>承运商　{selected.carrier}</Text>}
        {!!selected.customer_code&&<Text style={s.hint}>客户代码　{selected.customer_code}</Text>}
        {!!selected.remark&&<Text style={s.hint}>备注　{selected.remark}</Text>}
        <TransferCard item={selected} cloud={cloud}/>
        {!!cloud.status&&<Text style={s.hint}>{cloud.status}</Text>}
      </ScrollView>
      <Pressable style={[s.chip,{flex:0,marginHorizontal:16,marginVertical:12,minHeight:48}]} onPress={() =>
        shareCapture(selected).catch(() => Alert.alert('无法分享', '请检查文件是否存在。'))}>
        <Text style={{color:'white',fontWeight:'600'}}>分享作品</Text>
      </Pressable>
    </View>;
  }
  return <View style={s.full}>
    <Header label="本机相册" close={close} />
    <FlatList contentContainerStyle={s.body} data={items} extraData={cloud.progress} keyExtractor={item => String(item.id)}
      ListEmptyComponent={<Text style={s.hint}>还没有作品。拍摄的照片和视频会保存在这里。</Text>}
      ListFooterComponent={items.length < cloud.summary.total ?
        <Pressable style={s.chip} onPress={()=>setLimit(n=>n+30)}><Text style={s.hint}>加载更多</Text></Pressable> : undefined}
      renderItem={({ item }) => <Pressable style={s.row} onPress={() => {
        if (mediaFile(item.filename).exists) setSelected(item.id);
        else Alert.alert('本机文件已不存在');
      }}>
        {item.kind === 'photo'
          ? <Image source={{ uri: mediaFile(item.filename).uri }} style={s.thumb} />
          : <View style={s.thumb}><Icon name="play" /></View>}
        <View style={s.full}>
          <Text numberOfLines={1} style={s.title}>{flowLabel(item.movement)} · {item.operator || item.title}</Text>
          <Text style={s.hint}>{item.kind === 'photo' ? '照片' : '视频'}  ·  {item.stamp}</Text>
          {!!(item.carrier||item.customer_code||item.remark)&&<Text numberOfLines={1} style={s.hint}>
            {[item.carrier,item.customer_code,item.remark].filter(Boolean).join(' · ')}
          </Text>}
          <Text style={{color:item.uploaded_at!==null?'#71DDB0':item.last_error?'#FFA692':gold,fontWeight:'600'}}>{transferLabel(item,cloud)}</Text>
        </View>
      </Pressable>} />
  </View>;
}

const s = StyleSheet.create({
  full: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 56, paddingHorizontal: 20 },
  title: { color: 'white', fontSize: 18, fontWeight: '700' },
  body: { gap: 14, padding: 20 },
  preview: { backgroundColor: '#303D44', borderRadius: 16, minHeight: 164, justifyContent: 'flex-end' },
  hint: { color: '#B9C2C6', fontSize: 14, lineHeight: 22 },
  row: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  chip: { flex: 1, borderRadius: 12, borderWidth: 1, borderColor: '#384044', alignItems: 'center', paddingVertical: 12 },
  selected: { borderColor: gold, backgroundColor: '#342C1B' },
  input: { backgroundColor: '#20272B', color: 'white', padding: 14, borderRadius: 12, fontSize: 16 },
  action: { paddingVertical: 16, alignItems: 'center', backgroundColor: gold, borderRadius: 16, marginTop: 14 },
  actionText: { fontSize: 16, color: '#171509', fontWeight: '700' },
  thumb: { width: 70, height: 76, borderRadius: 10, backgroundColor: '#283238', justifyContent: 'center', alignItems: 'center' },
});
