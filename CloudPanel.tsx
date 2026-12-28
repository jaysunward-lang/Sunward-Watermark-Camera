import React,{useRef,useState} from 'react';
import {Alert,KeyboardAvoidingView,Linking,Platform,Pressable,ScrollView,StyleSheet,Switch,Text,TextInput,View} from 'react-native';
import {CameraView,useCameraPermissions} from 'expo-camera';
import {gold,Icon} from './Panels';
import {GALLERY,TEAM,type Cloud} from './cloud';
import {useSQLiteContext} from 'expo-sqlite';
import {transfers,transferFor} from './database';
import {TransferCard} from './Transfer';

export function CloudPanel({cloud,close}:{cloud:Cloud;close:()=>void}){
  const [perm,request]=useCameraPermissions();
  const [scan,setScan]=useState(false);
  const [name,setName]=useState(cloud.operator);
  const [code,setCode]=useState('');
  const [busy,setBusy]=useState(false);
  const guard=useRef(false);
  const {total,pending,synced,failed}=cloud.summary;
  const extra=total-pending-synced;
  const db=useSQLiteContext();
  const [count,setCount]=useState(4);
  const active=cloud.progress?.id;
  const unsent=React.useMemo(()=>{
    if(!cloud.operator)return [];
    const rows=transfers(db,cloud.member,count,true);
    const current=active===undefined?null:transferFor(db,cloud.member,active);
    return current&&current.uploaded_at===null?[current,...rows.filter(x=>x.id!==active)]:rows;
  },[db,cloud.member,cloud.operator,cloud.summary,active,count]);
  async function submit(invite?:string,qr?:string){
    if(guard.current)return;
    guard.current=true;setScan(false);setBusy(true);
    try {await cloud.connect(name,invite,qr);close();}
    catch(e){Alert.alert('暂时无法连接',e instanceof Error?e.message:'请检查网络后重试');}
    finally{setBusy(false);guard.current=false;}
  }
  async function startScan(){
    if(!name.trim()){Alert.alert('请先填写姓名或工号');return;}
    if(perm?.granted||(await request()).granted)setScan(true);
    else Alert.alert('需要相机权限','请在手机设置里允许 Sunward记事本使用相机。');
  }
  return <KeyboardAvoidingView style={{flex:1}} behavior={Platform.OS==='ios'?'padding':undefined}>
    <View style={s.top}>
      {scan||cloud.operator?<Pressable hitSlop={12} onPress={scan?()=>setScan(false):close}><Icon name="back"/></Pressable>:<View style={{width:23}}/>}
      <Text style={s.heading}>{scan?'扫描已有配对码':cloud.operator?'上传管理':'Sunward记事本'}</Text><View style={{width:23}}/>
    </View>
    {scan?<CameraView style={{flex:1}} facing="back" barcodeScannerSettings={{barcodeTypes:['qr']}}
      onBarcodeScanned={e=>void submit(undefined,e.data)}/>:
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:22,gap:16}}>
      {!cloud.operator?<><Text style={s.hero}>首次登记</Text>
        <Text style={s.text}>本机只需登记一次。以后打开 App 会直接进入首页，选择「拍照机」即可拍照或录像。</Text>
        <TextInput style={s.input} maxLength={24} value={name} placeholder="姓名或工号" onChangeText={setName} placeholderTextColor="#9dafb6"/>
        {!cloud.paired&&<TextInput style={s.input} autoCapitalize="characters" autoCorrect={false} value={code} maxLength={18} placeholder="12 位邀请码" onChangeText={setCode} placeholderTextColor="#9dafb6"/>}
        <Pressable style={s.primary} disabled={busy} onPress={()=>submit(cloud.paired?undefined:code)}>
          <Text style={s.strong}>{busy?'正在连接…':cloud.paired?'保存并进入首页':'登记并进入首页'}</Text></Pressable>
        {!cloud.paired&&<Pressable style={s.outline} disabled={busy} onPress={startScan}><Text style={s.link}>扫描已有配对码</Text></Pressable>}
        <Text style={s.text}>{cloud.paired?'已保留原有配对，填写署名后即可拍摄。':'请向负责人领取一次性邀请码。拍摄后可选填承运商、客户代码和备注，确认上传后负责人可见。'}</Text>
      </>:<>
        <View style={s.box}>
          <Text style={{color:gold,fontWeight:'600'}}>当前署名 · {cloud.operator}</Text>
          <Text style={s.hero}>已上传 {synced} 项</Text>
          <Text style={s.text}>待上传 {pending}  ·  仅本机 {extra}  ·  共 {total} 项</Text>
          {!!(cloud.status||failed)&&<Text style={{color:gold}}>{cloud.status||failed+' 项失败，原因见下方'}</Text>}
        </View>
        {unsent.length>0&&<>
          <Text style={s.heading}>未完成的作品</Text>
          {unsent.map(item=><TransferCard key={item.id} item={item} cloud={cloud}/>)}
          {unsent.length<pending+extra&&<Pressable style={s.outline} onPress={()=>setCount(c=>c+8)}><Text style={s.link}>查看更多作品</Text></Pressable>}
        </>}
        <Text style={s.text}>拍摄后点「上传」才会提交。断网后可续传，请保持应用在前台。使用移动网络可能消耗较多流量。</Text>
        <View style={s.top}><Text style={s.heading}>继续已确认的上传</Text><Switch value={cloud.enabled} onValueChange={cloud.toggle} trackColor={{true:gold}}/></View>
        {pending>1&&<Pressable onPress={cloud.retry} style={s.outline}><Text style={s.link}>继续全部待上传任务</Text></Pressable>}
        {!cloud.member&&extra>0&&<Pressable style={s.outline} onPress={()=>Alert.alert('补传本机作品','将上传未加入队列的 '+extra+' 项负责人作品。旧作品保留原水印，标为未分类。',[
          {text:'取消'},{text:'确认上传',onPress:cloud.syncOld}])}><Text style={s.link}>批量补传全部 {extra} 项本机作品</Text></Pressable>}
        {!cloud.member&&<Pressable style={s.outline} onPress={()=>Linking.openURL(GALLERY).catch(()=>Alert.alert('无法打开网页'))}><Text style={s.link}>打开网站相册</Text></Pressable>}
        {!cloud.member&&<><TextInput maxLength={24} style={s.input} value={name} onChangeText={setName} placeholder="姓名或工号"/>
          <Pressable onPress={()=>submit()} style={s.outline}><Text style={s.link}>修改署名</Text></Pressable></>}
      </>}
      <View style={{flexDirection:'row',justifyContent:'center',gap:24}}>
        <Pressable hitSlop={8} onPress={()=>Linking.openURL(TEAM+'/privacy').catch(()=>Alert.alert('暂时无法打开隐私说明'))}><Text style={s.link}>隐私政策</Text></Pressable>
        <Pressable hitSlop={8} onPress={()=>Linking.openURL(TEAM+'/support').catch(()=>Alert.alert('暂时无法打开帮助页面'))}><Text style={s.link}>使用帮助</Text></Pressable>
      </View>
      {!!cloud.member&&<Pressable onPress={()=>Alert.alert('申请删除登记及相关数据？','申请会发送给相册管理员，并暂停本机上传。管理员会核对身份和相关记录。请先备份需要的作品。',[
        {text:'取消'},{text:'提交申请',style:'destructive',onPress:()=>void cloud.requestDeletion()
          .then(()=>Alert.alert('申请已提交','请联系发放邀请码的负责人确认处理时间和结果。'))
          .catch(()=>Alert.alert('提交失败','请检查网络，或通过使用帮助联系负责人。'))}])}>
        <Text style={[s.text,{textAlign:'center'}]}>申请删除登记及相关数据</Text>
      </Pressable>}
      {cloud.paired&&<Pressable onPress={()=>Alert.alert('退出当前设备？',cloud.member?'退出后需要新邀请码，无法再访问本设备当前身份的本机记录。请先完成上传。':'仅移除本机配对，已有作品会保留。',[
        {text:'取消'},{text:'退出',onPress:()=>void cloud.unpair().catch(()=>Alert.alert('请稍后再试'))}])}>
        <Text style={[s.text,{textAlign:'center'}]}>退出当前设备</Text></Pressable>}
    </ScrollView>}
  </KeyboardAvoidingView>;
}
const s=StyleSheet.create({
  hero:{fontSize:27,color:'white',fontWeight:'800'},
  input:{borderRadius:14,padding:16,fontSize:16,backgroundColor:'#20292d',color:'#fff'},

  top:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',minHeight:56,paddingHorizontal:16},
  heading:{fontSize:18,color:'white',fontWeight:'700'},
  box:{backgroundColor:'#222c30',borderRadius:18,gap:12,padding:20},
  text:{color:'#c2cdd0',fontSize:15,lineHeight:24},
  primary:{backgroundColor:gold,padding:16,borderRadius:14,alignItems:'center'},
  strong:{fontSize:16,color:'#141719',fontWeight:'700'},
  outline:{borderWidth:1,borderColor:'#475459',padding:15,borderRadius:14,alignItems:'center'},
  link:{fontSize:16,color:gold,fontWeight:'600'}
});
