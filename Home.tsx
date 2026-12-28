import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { gold, Icon } from './Panels';
import type { Cloud } from './cloud';

function Illustration({ book=false }:{ book?:boolean }) {
  return <Svg width={116} height={110} viewBox="0 0 128 120" accessible={false}>
    {book ? <>
      <Circle cx="68" cy="60" r="53" fill="#34494C"/>
      <Rect x="37" y="19" width="66" height="86" rx="8" fill="#99C1BE"/>
      <Rect x="41" y="25" width="57" height="76" rx="5" fill="#E1EBE8"/>
      <Rect x="34" y="16" width="65" height="79" rx="7" fill="#57817E"/>
      <Path d="M47 16v79M59 40h26M59 50h16" stroke="#C3E0DA" strokeWidth="3" strokeLinecap="round"/>
      <Path d="M75 77h11v30l-5.5-5-5.5 5Z" fill="#FFCB56"/>
    </> : <>
      <Circle cx="69" cy="60" r="54" fill="#FFDA84"/>
      <Path d="M25 38h18l7-12h27l7 12h21a9 9 0 0 1 9 9v40a9 9 0 0 1-9 9H25a9 9 0 0 1-9-9V47a9 9 0 0 1 9-9Z" fill="#153436"/>
      <Rect x="25" y="31" width="13" height="7" rx="2" fill="#34716A"/>
      <Rect x="92" y="46" width="13" height="6" rx="2" fill="#FFF6DD"/>
      <Circle cx="62" cy="66" r="28" fill="#F2F5E6"/>
      <Circle cx="62" cy="66" r="22" fill="#3C756F"/>
      <Circle cx="62" cy="66" r="14" fill="#0F2A31"/>
      <Circle cx="55" cy="58" r="5" fill="#D6F4EE"/>
    </>}
  </Svg>;
}

export function Home({cloud,open}:{cloud:Cloud;open:(page:'camera'|'album'|'cloud'|'notebook')=>void}) {
  const {pending,failed,synced}=cloud.summary;
  const status=cloud.progress?'上传中 '+cloud.progress.percent+'%':failed?failed+' 项上传失败':
    pending?pending+' 项待上传':synced?'已上传 '+synced+' 项':'暂无上传';
  return <ScrollView contentContainerStyle={h.page}>
    <View style={h.line}>
      <View style={h.sun}/><Text style={h.brand}>Sunward记事本</Text>
    </View>
    <View style={h.welcome}>
      <Text style={h.by} numberOfLines={2}>你好，{cloud.operator}</Text>
      <Text style={h.title}>今天想记录什么？</Text>
    </View>
    <Pressable accessibilityRole="button" accessibilityLabel="拍照机" onPress={()=>open('camera')}
      style={({pressed})=>[h.card,{backgroundColor:gold,opacity:pressed?0.84:1}]}>
      <View style={h.copy}><Text style={[h.name,h.ink]}>拍照机</Text>
        <Text style={[h.subtitle,h.ink]}>拍照 · 录像</Text></View>
      <Illustration/>
    </Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel="记事本" onPress={()=>open('notebook')}
      style={({pressed})=>[h.card,{opacity:pressed?0.84:1}]}>
      <View style={h.copy}><Text style={h.name}>记事本</Text>
        <Text style={h.subtitle}>工作记录</Text></View>
      <Illustration book/>
    </Pressable>
    <View style={h.links}>
      <Pressable accessibilityRole="button" style={h.link} onPress={()=>open('album')}>
        <Icon name="album"/><Text style={h.action}>本机相册</Text>
      </Pressable>
      <Pressable accessibilityRole="button" style={h.link} onPress={()=>open('cloud')}>
        <Text style={h.action}>上传管理</Text>
        <Text style={[h.status,failed>0&&{color:'#FFAA96'}]}>{status}</Text>
      </Pressable>
    </View>
  </ScrollView>;
}
const h=StyleSheet.create({
  page:{flexGrow:1,padding:20,paddingBottom:30,gap:16},
  line:{flexDirection:'row',alignItems:'center',gap:10},
  sun:{width:19,height:19,borderRadius:10,backgroundColor:gold},
  brand:{color:'#fff',fontSize:19,fontWeight:'800'},
  welcome:{marginTop:24,marginBottom:12,gap:8},
  by:{color:'#BAD0D0',fontSize:16},title:{color:'#FFF',fontSize:28,fontWeight:'800'},
  card:{borderRadius:24,flexDirection:'row',alignItems:'center',justifyContent:'space-between',
    minHeight:155,padding:16,paddingLeft:22,backgroundColor:'#223235'},
  copy:{gap:8,flex:1},name:{fontWeight:'800',fontSize:25,color:'#F7FAF9'},
  subtitle:{fontSize:16,color:'#C4D3D3'},ink:{color:'#173235'},
  links:{flexDirection:'row',gap:14,paddingTop:4},
  link:{flex:1,borderWidth:1,borderColor:'#38464A',minHeight:86,borderRadius:18,
    padding:10,alignItems:'center',justifyContent:'center',gap:6},
  action:{fontSize:16,fontWeight:'600',color:'white'},status:{fontSize:14,color:'#C5D4D4'},
});
