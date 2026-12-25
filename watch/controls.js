/* The one definition of each watch screen's layout on the 240x240 face. Every rect is [left,top,right,bottom].
   targets() are the touch targets, hit() finds one, slots() places the texts and drawn marks. */
/* targets(state,options): {rect,size,label,action,payload[,disabled]}; size is the label's font. options.laptop, hit()'s
   too, drops Connect wheel. Back does what a swipe up does. Preset buttons never move: message above, readings below. */
exports.targets=function(state,options){
  if(!state.awake||state.recovery)return [];
  function target(rect,size,label,action,payload){return {rect:rect,size:size,label:label,action:action,payload:payload||{}};}
  if(state.screen==='settings')return (options&&options.laptop?[]:[
    target([12,32,228,76],16,state.disconnect_available?'Disconnect wheel':'Connect wheel','transport_toggle')]).concat([
    target([12,82,228,126],16,'Sleep screen','sleep'),target([12,132,228,176],16,'Vibration alerts','alerts_begin'),
    target([12,182,228,226],16,'Presets','preset_slots')]);
  if(state.screen==='preset_slots')return state.presets.map(function(slot,index){var y=32+index*50;return target([12,y,228,y+44],16,slot.id+' '+slot.name,'preset_begin',{slot:slot.id});});
  if(state.screen==='preset_editor'){
    if(!state.preset_draft)return [];
    var page=state.preset_page,field=require('sw-preset-editor').fields[page];
    var rows=state.preset_input?[]:[target([8,4,56,44],12,'<','preset_page',{page:state.preset_previous_page}),target([184,4,232,44],12,'>','preset_page',{page:state.preset_next_page})];
    if(state.preset_input){
      var input=state.preset_input,isNameEntry=input.field==='name';
      rows=rows.concat(state.preset_keys.map(function(key,index){var x=12+index%(isNameEntry?4:3)*(isNameEntry?56:74),y=(isNameEntry?44:52)+Math.floor(index/(isNameEntry?4:3))*(isNameEntry?38:35);return target([x,y,x+(isNameEntry?48:68),y+32],isNameEntry?12:16,key,'preset_input_key',{key:key});}));
      if(isNameEntry)rows=rows.concat([
        target([12,158,52,190],12,'a/A','preset_input_key',{key:'a/A'}),target([56,158,96,190],12,'Space','preset_input_key',{key:' '}),
        target([100,158,140,190],12,'Clear','preset_input_key',{key:'Clear'}),target([144,158,184,190],12,'Del','preset_input_key',{key:'Del'}),
        target([188,158,228,190],12,(input.letters+1)+'/3','preset_input_page',{delta:1})]);
      if(field==='pedal_dip_compensation')rows.push(target([144,4,228,44],16,state.preset_draft.dip_included?'Included':'Omitted','preset_include_dip',{included:!state.preset_draft.dip_included}));
    }else{
      rows.push(target([12,72,228,field==='pedal_dip_compensation'?132:184],22,String(state.preset_draft[field]),'preset_input_begin'));
      if(field==='pedal_dip_compensation')rows.push(target([12,140,228,184],16,state.preset_draft.dip_included?'Dip included':'Dip omitted','preset_include_dip',{included:!state.preset_draft.dip_included}));
    }
    return rows.concat([target([12,196,116,236],16,'Cancel',state.preset_input?'preset_input_cancel':'preset_cancel'),target([124,196,228,236],16,state.preset_input?'OK':'Save',state.preset_input?'preset_input_accept':'preset_save')]);
  }
  if(state.screen==='alerts'&&state.alerts_draft){
    var name=['pwm','speed','battery','lost'][state.alert_page],setting=state.alerts_draft[name];
    var rows=[target([8,0,56,44],12,'<','alerts_page',{page:(state.alert_page+3)%4}),target([184,0,232,44],12,'>','alerts_page',{page:(state.alert_page+1)%4}),
      target([12,52,228,92],16,setting.enabled?'Enabled':'Disabled','alerts_update',{alert:name,enabled:!setting.enabled})];
    if(name!=='lost')rows=rows.concat([
      target([12,100,60,140],12,'-','alerts_adjust',{alert:name,delta:-1}),
      target([68,100,172,140],16,setting.threshold===null?'Not set':String(setting.threshold)+' '+require('sw-configuration').alertDefinitions[name].unit,'threshold_begin',{alert:name}),
      target([180,100,228,140],12,'+','alerts_adjust',{alert:name,delta:1})]);
    return rows.concat([target([12,148,228,188],16,'Test vibration','alert_test',{alert:name}),
      target([12,196,116,236],16,'Cancel','alerts_cancel'),target([124,196,228,236],16,'Save','alerts_save')]);
  }
  if(state.screen==='threshold'){
    return require('sw-alert-editor').keys.map(function(key,index){var x=12+(index%3)*74,y=52+Math.floor(index/3)*35;return target([x,y,x+68,y+32],16,key==='backspace'?'Del':key,'threshold_key',{key:key});}).concat([
      target([12,196,116,236],16,'Cancel','threshold_cancel'),target([124,196,228,236],16,'Set value','threshold_done')]);
  }
  if(state.screen==='connection')return state.link_state==='none_found'?
    [target([12,130,228,176],16,'Try again','transport_toggle'),target([12,182,228,228],16,'Back','swipe',{direction:'up'})]:state.devices.map(function(device,index){return target([8,40+index*38,232,74+index*38],16,device.name,'device_select',{id:device.id});});
  if(state.screen==='presets')return state.presets.map(function(preset,index){var x=9+(index%2)*115,y=43+Math.floor(index/2)*81;
    return {rect:[x,y,x+105,y+71],size:14,label:preset.name,action:'preset_apply',payload:{slot:preset.id},disabled:!state.presets_menu[index].available};});
  return [];
};
exports.hit=function(state,x,y,options){var targets=exports.targets(state,options),i,r;for(i=0;i<targets.length;i++){r=targets[i].rect;if(!targets[i].disabled&&x>=r[0]&&x<=r[2]&&y>=r[1]&&y<=r[3])return targets[i];}return null;};
/* slots(state): the current screen's text slots and drawn marks by name. A text slot is {rect,size,align[,chars]}: the
   text's top is the rect's top; align -1, 0 or 1 anchors it at the left, centre or right; chars is how many characters
   one line takes. A mark is {rect}. An array holds successive lines, or one entry for each row. */
function slot(left,top,right,size,align,chars){return {rect:[left,top,right,top+size],size:size,align:align||0,chars:chars};}
function row(top,size,chars){return slot(12,top,228,size,0,chars);}
function mark(left,top,right,bottom){return {rect:[left,top,right,bottom]};}
// A refusal's reason takes up to as many lines as its slots, broken between words.
function presetSlotsSlots(){return {title:row(7,15),notice:[row(1,10,38),row(11,10,38),row(21,10,38)]};}
// The entry's dip header is narrow, so its reason may need a fourth line; the value then moves below it.
function presetEditorSlots(state){
  if(state.preset_input){
    var dip=state.preset_input.field==='pedal_dip_compensation',right=dip?136:228,chars=dip?24:38;
    var lines=[slot(12,0,right,10,0,chars),slot(12,10,right,10,0,chars),slot(12,20,right,10,0,chars)];
    if(dip)lines.push(slot(12,30,right,10,0,chars));
    return {label:slot(12,2,right,12),notice:lines,
      value:slot(12,21,right,20),value_with_notice:slot(12,30,right,14),value_below_notice:slot(12,40,right,11)};
  }
  return {heading:[slot(60,8,180,12,0,state.preset_page===3?9:undefined),slot(60,23,180,12)],
    notice:[slot(60,8,180,10,0,23),slot(60,18,180,10,0,23),slot(60,28,180,10,0,23),slot(60,38,180,10,0,23)],position:row(49,12)};
}
// A Preset message is one line, or two when it gives a reason. A button's line under its name holds why the Preset is
// unavailable, or the word on the confirmed mark's band.
function presetsSlots(state){
  var buttons=exports.targets(state).map(function(target){var r=target.rect;return {rect:r,under:r[3]-18};});
  return {title:row(10,15),preset_line:row(10,16),preset_lines:[row(3,16),row(22,16)],note:slot(0,199,240,8),
    results:[slot(0,208,240,9),slot(0,218,240,9),slot(0,228,240,9)],
    unavailable:buttons.map(function(button){var r=button.rect;return slot(r[0],button.under,r[2],10);}),
    confirmed:buttons.map(function(button){var r=button.rect;return {rect:[r[0]+3,r[3]-20,r[2]-3,r[3]-3],text:slot(r[0],button.under,r[2],12)};}),
    banner:mark(0,0,239,31),banner_text:row(10,11)};
}
// search is the Connect wheel row's second line, under its label.
function settingsSlots(){return {title:row(10,15),message:row(10,10),search:row(63,10)};}
function alertsSlots(){
  return {title:slot(56,6,184,12),title_over_message:slot(56,2,184,12),
    message:[slot(56,15,184,9,0,23),slot(56,24,184,9,0,23),slot(56,33,184,9,0,23),slot(56,42,184,9,0,23)],
    position:slot(56,24,184,12),lost_note:row(111,14)};
}
function thresholdSlots(){
  return {title:row(2,12),title_over_notice:row(1,12),notice:row(14,10),value:row(20,20),value_under_notice:row(27,20)};
}
// words and reason are the wheel link's state, shown in place of the device rows.
function connectionSlots(state){
  return {title:row(10,15),notice:slot(0,27,240,8),words:row(70,20),
    reason:[slot(12,104,228,16,0,23),slot(12,124,228,16,0,23),slot(12,144,228,16,0,23)],
    devices:state.link_state==='none_found'?[]:exports.targets(state).map(function(target){var r=target.rect;return {name:slot(r[0],r[1]+4,r[2],13,0,22),address:slot(r[0],r[1]+19,r[2],9)};})};
}
// On the riding screen a message takes the place of the speed's unit; a failed connection takes two lines, its words
// then the reason. A sign is the filled block under an alert's number, as wide as the number gets.
function dashboardSlots(){
  return {wheel_name:slot(12,9,120,11,-1),watch_battery:slot(192,9,228,11,1),
    battery:mark(179,8,189,20),battery_tip:mark(182,5,186,7),charging:slot(163,7,173,13,1),
    speed:row(33,69),speed_unit:row(110,12),message:row(121,10),
    preset_line:row(111,16),preset_lines:[row(103,14),row(117,14)],
    pwm_label:slot(13,145,60,13,-1),pwm:slot(100,132,228,33,1),divider:mark(12,176,228,176),
    speed_sign:mark(50,33,190,101),pwm_sign:mark(140,132,231,164),wheel_battery_sign:mark(10,181,116,200),
    connection_sign:mark(12,214,228,228),failure_sign:mark(12,211,228,221),
    wheel_battery:slot(12,182,130,18,-1),cell_voltage:slot(130,187,228,13,1),wheel_battery_dim:mark(10,180,228,203),
    stale_frame:mark(8,210,232,233),connection:row(215,12),
    failure:[row(211,11),row(222,10,38)]};
}
// A screen's layout by its name; any other screen is the riding screen.
var screenSlots={preset_slots:presetSlotsSlots,preset_editor:presetEditorSlots,presets:presetsSlots,settings:settingsSlots,
  alerts:alertsSlots,threshold:thresholdSlots,connection:connectionSlots};
exports.slots=function(state){
  if(!state.awake)return {};
  if(state.recovery)return {title:row(90,24),notice:row(125,12)};
  return (screenSlots.hasOwnProperty(state.screen)?screenSlots[state.screen]:dashboardSlots)(state);
};
