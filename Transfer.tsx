import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Cloud, UploadProgress } from './cloud';
import { flowLabel, type Transfer } from './database';

const gold='#FFCB56';
const mb=(bytes:number)=>(bytes/1048576).toFixed(2);
export function transferLabel(item:Transfer,cloud:Cloud) {
  if(item.uploaded_at!==null)return '已上传';
  if(item.id===cloud.progress?.id)return '上传中 '+cloud.progress.percent+'%';
  if(item.queued===null)return '仅本机';
  if(item.last_error)return '上传失败';
  return cloud.enabled?'等待上传':'已暂停';
}

function Meter({value}:{value:UploadProgress}) {
  return <View style={{gap:6}}>
    <View accessibilityRole="progressbar" accessibilityValue={{min:0,max:100,now:value.percent}} style={s.track}>
      <View style={[s.bar,{width:`${value.percent}%`}]}/>
    </View>
    <Text style={s.hint}>已确认 {mb(value.sent)} / {mb(value.size)} MB</Text>
  </View>;
}

export function TransferCard({item,cloud}:{item:Transfer;cloud:Cloud}) {
  const done=item.uploaded_at!==null;
  const active=cloud.progress?.id===item.id?cloud.progress:undefined;
  const failed=!done&&!active&&!!item.last_error;
  const local=item.queued===null;
  const retrying=failed && cloud.enabled && item.retry_at!==Number.MAX_SAFE_INTEGER;
  const action=local?'单独补传':failed?'重试上传':cloud.enabled?'立即上传':'继续上传';
  return <View style={s.card}>
    <View style={s.row}>
      <View style={{flex:1,gap:4}}>
        <Text style={s.title}>{item.kind==='video'?'视频':'照片'} · {flowLabel(item.movement)}</Text>
        <Text style={s.hint}>{item.stamp}</Text>
      </View>
      <Text accessibilityLiveRegion="polite" style={[s.status,done?s.done:failed?s.error:null]}>{transferLabel(item,cloud)}</Text>
    </View>
    {active&&<Meter value={active}/>}
    {failed&&<Text selectable style={s.error}>{item.last_error}{retrying?'。稍后自动重试。':''}</Text>}
    {!done&&!active&&<Pressable accessibilityRole="button" accessibilityLabel={action+' '+item.stamp}
      style={({pressed})=>[s.action,pressed&&{opacity:0.65}]} onPress={()=>cloud.retryOne(item.id)}>
      <Text style={s.actionText}>{action}</Text>
    </Pressable>}
  </View>;
}
const s=StyleSheet.create({
  card:{backgroundColor:'#20292D',borderWidth:1,borderColor:'#334046',padding:14,borderRadius:16,gap:12},
  row:{flexDirection:'row',alignItems:'center',gap:8},
  title:{color:'white',fontSize:16,fontWeight:'700'},hint:{color:'#B9C8CF',fontSize:13,lineHeight:18},
  status:{color:gold,fontSize:14,fontWeight:'700'},done:{color:'#71DDB0'},
  error:{color:'#FFA692',lineHeight:20,fontSize:14},track:{height:7,borderRadius:5,backgroundColor:'#425156',overflow:'hidden'},
  bar:{backgroundColor:gold,height:'100%',borderRadius:5},
  action:{alignItems:'center',justifyContent:'center',minHeight:44,backgroundColor:gold,borderRadius:12},
  actionText:{fontSize:16,color:'#161B1D',fontWeight:'700'},
});
