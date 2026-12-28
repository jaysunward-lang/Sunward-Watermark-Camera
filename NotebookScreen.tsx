import React, {useEffect, useRef, useState} from 'react';
import {
  ActivityIndicator, Alert, AppState, BackHandler, Keyboard, KeyboardAvoidingView,
  Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import {uuid} from 'expo';
import Svg, {Circle, Path} from 'react-native-svg';
import {NotebookDenied, type Cloud} from './cloud';
import {formatDay, serviceDay, validateRecord, type Maintenance} from './notebook';
import {gold, Icon} from './Panels';

function Forklift(){
  return <View style={s.icon}><Svg width={42} height={42} viewBox="0 0 44 44" accessible={false}>
    <Path d="M4 30V19h10V9h9l5 12v9H4Z" fill="#FFCB56"/>
    <Path d="M17 12h4l4 9h-8Z" fill="#263B3D"/>
    <Path d="M32 7v25h10M28 26h4" fill="none" stroke="#C4E5DE" strokeWidth={2.8} strokeLinecap="round"/>
    {[10,24].map(x=><Circle key={x} cx={x} cy={31} r={4} stroke="#E8F4F1" strokeWidth={2.5} fill="#15272A"/>)}
  </Svg></View>;
}
const blank=():Maintenance=>({forklift:'',serviced_on:serviceDay(),content:'',remark:''});
type Page='list'|'form'|'sent';
type Gate='checking'|'open'|'error';

export function Notebook({cloud,close}:{cloud:Cloud;close:()=>void}){
  const [gate,setGate]=useState<Gate>('checking');
  const [page,setPage]=useState<Page>('list');
  const [form,setForm]=useState(blank);
  const [error,setError]=useState('');
  const [saving,setSaving]=useState(false);
  const submitting=useRef(false);
  const serial=useRef(0);
  const retry=useRef<{text:string;id:string}|undefined>(undefined);
  const pending=useRef<Page>('list');
  const latest=useRef({cloud,close});
  latest.current={cloud,close};
  function failed(e:unknown){
    if(e instanceof NotebookDenied){
      latest.current.close();
      Alert.alert('暂时无法进入',e.message);
      return;
    }
    setError(e instanceof Error?e.message:'无法连接，请稍后重试。');
  }
  async function verify(next:Page){
    if(submitting.current)return;
    const request=++serial.current;
    pending.current=next;
    setGate('checking');setError('');
    try{
      await latest.current.cloud.notebook();
      if(request!==serial.current)return;
      setPage(next);setGate('open');
    }catch(e){
      if(request!==serial.current)return;
      setGate('error');failed(e);
    }
  }
  useEffect(()=>{
    void verify('list');
    const listener=AppState.addEventListener('change',state=>{
      if(submitting.current)return;
      if(state==='active')void verify(pending.current);
      else if(state==='background'){serial.current++;setGate('checking')}
    });
    return ()=>{serial.current++;listener.remove()};
  },[]);
  function back(){
    if(submitting.current)return;
    const home=gate!=='open'||page==='list';
    function leave(){
      serial.current++;
      if(home)close();
      else {setError('');setForm(blank());pending.current='list';setPage('list')}
    }
    if(page==='form'&&(form.forklift||form.content||form.remark)){
      Alert.alert('放弃这次填写？','尚未提交的内容会丢失。',[
        {text:'继续填写',style:'cancel'},{text:'放弃',style:'destructive',onPress:leave},
      ]);
    }else leave();
  }
  useEffect(()=>{
    const listener=BackHandler.addEventListener('hardwareBackPress',()=>{back();return true});
    return ()=>listener.remove();
  });
  function start(){
    retry.current=undefined;
    setForm(blank());void verify('form');
  }
  function change(field:keyof Maintenance,value:string){
    setError('');
    setForm(prev=>({...prev,[field]:value}));
  }
  async function submit(){
    if(submitting.current||gate!=='open'||page!=='form')return;
    Keyboard.dismiss();
    const validation=validateRecord(form);
    if(validation){setError(validation);return}
    submitting.current=true;setSaving(true);setError('');
    try{
      // Keep the same submission ID after a dropped acknowledgment.
      const text=JSON.stringify(form);
      if(retry.current?.text!==text)retry.current={text,id:uuid.v4()};
      await cloud.notebook({...form,id:retry.current.id});
      pending.current='sent';setPage('sent');
    }catch(e){failed(e)}
    finally{submitting.current=false;setSaving(false)}
  }
  const home=gate!=='open'||page==='list';
  const options={editable:!saving,placeholderTextColor:'#8FA5A6',selectionColor:gold};
  return <KeyboardAvoidingView style={{flex:1}} behavior={Platform.OS==='ios'?'padding':undefined}>
    <View style={s.nav}>
      <Pressable onPress={back} disabled={saving} style={s.link} hitSlop={8} accessibilityRole="button">
        <Icon name="back"/><Text style={s.navTitle}>{home?'首页':'记事本'}</Text>
      </Pressable>
      {gate==='open'&&<Text style={s.by} numberOfLines={1}>{cloud.operator}</Text>}
    </View>
    {gate!=='open'?<View style={s.center}>
      {gate==='checking'?<><ActivityIndicator color={gold}/><Text style={s.help}>正在核对访问权限…</Text></>:
        <><Text style={s.help}>{error}</Text><Pressable style={s.submit} onPress={()=>void verify(pending.current)}><Text style={s.dark}>重新连接</Text></Pressable></>}
    </View>:page==='list'?<View style={s.page}>
      <Text style={s.title}>记事本</Text>
      <Pressable onPress={start} accessibilityRole="button" accessibilityLabel="叉车保养"
        style={({pressed})=>[s.card,pressed&&{opacity:0.8}]}>
        <Forklift/><View style={{flex:1,gap:6}}>
          <Text style={s.cardName}>叉车保养</Text><Text style={s.help}>填写保养记录</Text>
        </View>
        <View style={{transform:[{rotate:'180deg'}]}}><Icon name="back"/></View>
      </Pressable>
    </View>:page==='sent'?<View style={s.center}>
      <Forklift/><Text style={s.title}>记录已提交</Text>
      <Text style={[s.help,{textAlign:'center'}]}>{form.forklift.trim()} · {form.serviced_on}</Text>
      <Pressable style={s.submit} onPress={back}><Text style={s.dark}>返回记事本</Text></Pressable>
      <Pressable style={s.link} onPress={start}><Text style={s.navTitle}>再填一条</Text></Pressable>
    </View>:<ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.page}>
      <Text style={s.title}>叉车保养</Text>
      <View style={s.group}><Text style={s.label}>叉车编号</Text>
        <TextInput {...options} accessibilityLabel="叉车编号" value={form.forklift} autoCorrect={false}
          onChangeText={v=>change('forklift',v)} style={s.input} placeholder="例如 FL-01" maxLength={48}/>
      </View>
      <View style={s.group}><Text style={s.label}>保养日期</Text>
        <View style={s.line}>
          <TextInput {...options} accessibilityLabel="保养日期" value={form.serviced_on} keyboardType="number-pad" selectTextOnFocus
            onChangeText={v=>change('serviced_on',formatDay(v))} style={[s.input,{flex:1}]} placeholder="YYYY-MM-DD" maxLength={10}/>
          {['今天','昨天'].map((label,i)=><Pressable key={label} disabled={saving} style={s.chip}
            onPress={()=>change('serviced_on',serviceDay(new Date(),-i))}><Text style={s.navTitle}>{label}</Text></Pressable>)}
        </View>
      </View>
      <View style={s.group}><Text style={s.label}>保养内容</Text>
        <TextInput {...options} accessibilityLabel="保养内容" value={form.content} multiline maxLength={1200}
          onChangeText={v=>change('content',v)} style={[s.input,s.area]} placeholder="填写本次完成的保养项目"/>
      </View>
      <View style={s.group}><Text style={s.label}>备注 <Text style={s.help}>选填</Text></Text>
        <TextInput {...options} accessibilityLabel="备注" value={form.remark} multiline maxLength={500}
          onChangeText={v=>change('remark',v)} style={[s.input,s.area,{minHeight:78}]} placeholder="补充说明"/>
      </View>
      {!!error&&<Text accessibilityRole="alert" style={s.error}>{error}</Text>}
      <Pressable accessibilityRole="button" style={[s.submit,saving&&{opacity:0.65}]} disabled={saving} onPress={submit}>
        <Text style={s.dark}>{saving?'正在提交…':'提交记录'}</Text>
      </Pressable>
    </ScrollView>}
  </KeyboardAvoidingView>;
}
const s=StyleSheet.create({
  nav:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingHorizontal:16,height:56,gap:16},
  link:{flexDirection:'row',gap:6,alignItems:'center',minHeight:44},
  navTitle:{color:'#EAF2F2',fontSize:16,fontWeight:'600'},by:{flexShrink:1,color:'#B7CBCA',fontSize:15},
  center:{flex:1,alignItems:'center',justifyContent:'center',gap:18,padding:24},
  page:{padding:20,gap:19,paddingBottom:40},
  title:{fontSize:28,color:'white',fontWeight:'800',marginBottom:4},
  card:{borderRadius:20,backgroundColor:'#223235',padding:18,flexDirection:'row',alignItems:'center',gap:16},
  cardName:{fontSize:20,color:'#F5FAFA',fontWeight:'700'},
  icon:{backgroundColor:'#31494B',width:64,height:64,alignItems:'center',justifyContent:'center',borderRadius:18},
  help:{color:'#B7CBCA',fontSize:15,lineHeight:22,fontWeight:'400'},label:{color:'white',fontSize:16,fontWeight:'600'},
  group:{gap:9},line:{flexDirection:'row',alignItems:'center',gap:8},
  input:{borderColor:'#384B50',borderWidth:1,borderRadius:13,backgroundColor:'#192327',fontSize:17,color:'white',padding:13,minHeight:50},
  area:{minHeight:110,maxHeight:220,textAlignVertical:'top'},
  chip:{borderRadius:12,backgroundColor:'#263739',paddingHorizontal:12,minHeight:48,justifyContent:'center'},
  error:{color:'#FFAC9D',fontSize:15,lineHeight:22},
  submit:{backgroundColor:gold,borderRadius:18,minHeight:54,paddingHorizontal:30,alignItems:'center',justifyContent:'center'},
  dark:{color:'#112C2F',fontSize:17,fontWeight:'700'},
});
