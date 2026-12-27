import React, { useRef, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { GALLERY, type Cloud } from './cloud';
import { gold, Icon } from './Panels';

export function CloudPanel({ cloud, close }: { cloud: Cloud; close: () => void }) {
  const [perm, request] = useCameraPermissions();
  const [scan, setScan] = useState(false);
  const [loading, setLoading] = useState(false);
  const scanning = useRef(false);
  const {total, pending, synced, failed} = cloud.summary;
  const extra = total - pending - synced;
  async function read(data: string) {
    if (scanning.current) return;
    scanning.current = true;
    setLoading(true);
    setScan(false);
    try { await cloud.pair(data); }
    catch (e) { Alert.alert('暂未连接', (e as Error).message); }
    finally { scanning.current=false; setLoading(false); }
  }
  async function startScan() {
    if (perm?.granted || (await request()).granted) setScan(true);
    else Alert.alert('需要相机权限','请在手机设置里允许 Sunward 使用相机。');
  }
  return <View style={{flex:1}}>
    <View style={s.top}>
      <Pressable hitSlop={12} onPress={scan ? () => setScan(false) : close}><Icon name="back" /></Pressable>
      <Text style={s.heading}>{scan?'扫描配对码':'私人云相册'}</Text><View style={{width:23}} />
    </View>
    {scan ? <>
      <CameraView style={{flex:1}} facing="back" barcodeScannerSettings={{barcodeTypes:['qr']}}
        onBarcodeScanned={e => void read(e.data)} />
      <Text style={[s.text,{textAlign:'center',padding:20}]}>对准电脑上的 Sunward 相册配对码</Text>
    </> : <ScrollView contentContainerStyle={{padding:22,gap:18}}>
      <View style={s.box}>
        <Text style={{color:gold,fontWeight:'600'}}>{loading?'验证中…':cloud.paired ? '已配对' : '尚未配对'}</Text>
        <Text style={{fontSize:28,color:'#fff',fontWeight:'800'}}>已上传 {synced} 项</Text>
        <Text style={s.text}>待上传 {pending}  ·  未加入 {extra}  ·  本机共 {total} 项</Text>
        {!!(cloud.status || failed) && <Text style={{color:gold}}>{cloud.status || failed + ' 项稍后重试'}</Text>}
      </View>
      <Text style={s.text}>配对后，新拍的水印照片和视频会自动上传到你的私人网站。支持移动网络，视频可能消耗较多流量。上传时请保持应用在前台，断网后重新打开即可续传。</Text>
      {!cloud.paired && <Pressable style={s.primary} onPress={startScan} disabled={loading}>
        <Text style={s.strong}>{loading?'正在连接…':'扫码配对并开启上传'}</Text>
      </Pressable>}
      {cloud.paired && <>
        <View style={s.top}><Text style={s.heading}>自动上传新作品</Text>
          <Switch value={cloud.enabled} onValueChange={cloud.toggle} trackColor={{true:gold}} /></View>
        {extra>0 && <Pressable style={s.outline} onPress={()=>Alert.alert('补传本机作品',
          '将上传尚未加入的 '+extra+' 项照片或视频，并开启自动上传。',[
            {text:'取消'},{text:'确认上传',onPress:cloud.syncOld}])}>
          <Text style={s.link}>补传 {extra} 项本机作品</Text>
        </Pressable>}
        {pending>0 && cloud.enabled && <Pressable onPress={cloud.retry} style={s.outline}>
          <Text style={s.link}>立即重试</Text></Pressable>}
      </>}
      <Pressable style={s.outline} onPress={()=>Linking.openURL(GALLERY).catch(()=>Alert.alert('无法打开网页'))}>
        <Text style={s.link}>打开私人相册网站</Text>
      </Pressable>
      <Text style={s.text}>网站需要用创建相册的 ChatGPT 账号登录。配对码仅供本人使用，请勿分享。</Text>
      {cloud.paired && <Pressable onPress={()=>Alert.alert('断开配对？','停止上传并移除本机的相册凭据。手机和网站上的作品都会保留。', [
        {text:'取消'},{text:'断开',onPress:()=>void cloud.unpair().catch(()=>Alert.alert('请稍后再试'))}])}>
        <Text style={[s.text,{textAlign:'center'}]}>断开配对</Text></Pressable>}
    </ScrollView>}
  </View>;
}
const s=StyleSheet.create({
  top:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',minHeight:56,paddingHorizontal:16},
  heading:{fontSize:18,color:'white',fontWeight:'700'},
  box:{backgroundColor:'#222c30',borderRadius:18,gap:12,padding:20},
  text:{color:'#c2cdd0',fontSize:15,lineHeight:24},
  primary:{backgroundColor:gold,padding:16,borderRadius:14,alignItems:'center'},
  strong:{fontSize:16,color:'#141719',fontWeight:'700'},
  outline:{borderWidth:1,borderColor:'#475459',padding:15,borderRadius:14,alignItems:'center'},
  link:{fontSize:16,color:gold,fontWeight:'600'}
});
