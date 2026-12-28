import React,{useState} from 'react';
import {Pressable,ScrollView,StyleSheet,Text,TextInput,View} from 'react-native';
import {useSQLiteContext} from 'expo-sqlite';
import {fieldLimit,recentValues,type Details} from './database';

type Choice='carrier'|'customer_code';
export function DetailsForm({member,value,change,disabled}:{
  member:string;value:Details;change:(v:Details)=>void;disabled:boolean;
}){
  const db=useSQLiteContext();
  const [recent]=useState(()=>({
    carrier:recentValues(db,member,'carrier'),customer_code:recentValues(db,member,'customer_code')
  }));
  const [focused,setFocused]=useState<Choice>();
  const names={carrier:'承运商',customer_code:'客户代码'};
  const choices=focused?recent[focused]:[];
  return <View style={s.fields}>
    <View style={s.row}>
      {(['carrier','customer_code'] as const).map(key=><View key={key} style={{flex:1,gap:5}}>
        <Text style={s.label}>{names[key]} <Text style={s.muted}>选填</Text></Text>
        <TextInput style={s.input} accessibilityLabel={names[key]} editable={!disabled}
          autoCorrect={false} autoCapitalize="none" returnKeyType="done" clearButtonMode="while-editing"
          placeholder={recent[key].length?'输入或选最近':'请输入'+names[key]} placeholderTextColor="#AEBCC0"
          value={value[key]} maxLength={fieldLimit[key]} onFocus={()=>setFocused(key)}
          onChangeText={text=>change({...value,[key]:text})}/>
      </View>)}
    </View>
    {!!focused&&choices.length>0&&<View style={s.row}>
      <Text style={s.muted}>最近</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always"
        contentContainerStyle={{gap:6}}>
        {choices.map(text=><Pressable key={text} accessibilityRole="button" disabled={disabled}
          accessibilityLabel={'选用'+names[focused]+' '+text} style={s.chip}
          onPress={()=>change({...value,[focused]:text})}>
          <Text numberOfLines={1} style={s.choice}>{text}</Text>
        </Pressable>)}
      </ScrollView>
    </View>}
    <TextInput style={s.input} accessibilityLabel="补充备注" placeholder="补充备注（选填）"
      editable={!disabled} placeholderTextColor="#AEBCC0" returnKeyType="done" maxLength={fieldLimit.remark}
      onFocus={()=>setFocused(undefined)} value={value.remark} onChangeText={remark=>change({...value,remark})}/>
  </View>;
}
const s=StyleSheet.create({
  fields:{gap:10,marginHorizontal:16,marginBottom:14},
  row:{flexDirection:'row',alignItems:'center',gap:10},
  input:{backgroundColor:'#212C31',borderRadius:12,color:'#FFF',fontSize:16,paddingHorizontal:12,paddingVertical:10,minHeight:44},
  label:{fontSize:15,fontWeight:'600',color:'#FFF'},muted:{fontSize:14,fontWeight:'400',color:'#B5C3C7'},
  chip:{borderRadius:10,backgroundColor:'#363427',paddingVertical:9,paddingHorizontal:12,maxWidth:220},
  choice:{color:'#FFD77D',fontSize:15},
});
