/* Original 240x240, 1-bpp presentation; Canvas layout carried to Espruino Graphics.
   Both editors wrap a refusal's reason at spaces. The alert editor keeps its title above it, and the
   threshold keypad keeps the alert's name above "Invalid threshold" or "Enter a number", as the laptop Canvas does (frontend/src/watch-screen.ts). */
exports.draw = function (g, state) {
  var d = state.dashboard, i, x, y, layout = require('sw-controls'), slots;
  // The font has only plain ASCII: each run of anything else, in a name or a message, shows as one ?.
  function drawable(value){return String(value).replace(/[^ -~]+/g,'?');}
  function text(value, x, y, size, align, ink) {
    g.setColor(ink===0?0:1); g.setFont('Vector', size); g.setFontAlign(align || 0, -1);
    g.drawString(drawable(value), x, y);
  }
  function fittedSize(value,size,width){
    g.setFont('Vector',size);
    while(size>1&&g.stringWidth(drawable(value))>width){size--;g.setFont('Vector',size);}
    return size;
  }
  // value as drawn; one wider than width is cut and ends in ...
  function cutToWidth(value,size,width){
    var shown=drawable(value),end='';g.setFont('Vector',size);
    while(shown&&g.stringWidth(shown+end)>width){shown=shown.slice(0,-1);end='...';}
    return shown+end;
  }
  function wrap(value,width,count){
    var lines=[],cut;
    while(value&&lines.length<count){
      cut=value.length<=width?value.length:value.lastIndexOf(' ',width);if(cut<=0)cut=width;
      lines.push(value.slice(0,cut));value=value.slice(cut).replace(/^ +/,'');
    }
    return lines;
  }
  function wrapped(value,lines){var shown=wrap(value,lines[0].chars,lines.length);shown.forEach(function(line,index){put(line,lines[index]);});return shown.length;}
  // A reason as the screens word it: a failed save in its short form, without "Error: ".
  function plain(reason){return (reason||'').replace(require('sw-configuration').saveFailed+'Error: ','Save failed: ').replace(/^Error: /,'');}
  // Every position comes from sw-controls: put() draws value in a text slot, box() outlines a rect.
  function put(value,slot,size,ink){
    var r=slot.rect;
    text(value,slot.align<0?r[0]:slot.align>0?r[2]:(r[0]+r[2])/2,r[1],size||slot.size,slot.align,ink);
  }
  function putBlack(value,slot){put(value,slot,0,0);}
  // An active alert's sign: its number swapped, black on a filled block.
  function signed(alert,value,slot,block){
    if(state.alert_signs.indexOf(alert)<0){put(value,slot);return;}
    var r=block.rect;g.setColor(1);g.fillRect(r[0],r[1],r[2],r[3]);putBlack(value,slot);
  }
  function box(r){g.setColor(1);g.drawRect(r[0],r[1],r[2],r[3]);}
  function button(target){
    var r=target.rect,size=fittedSize(target.label,target.size,r[2]-r[0]-8);
    box(r);text(target.label,(r[0]+r[2])/2,(r[1]+r[3])/2-size/2,size);
  }
  function controls(){layout.targets(state).forEach(button);}
  function fitted(value,slot){put(value,slot,fittedSize(value,slot.size,slot.rect[2]-slot.rect[0]));}
  function presetMessage(message){
    if(message.reason){fitted(message.text,slots.preset_lines[0]);fitted(message.reason,slots.preset_lines[1]);}
    else fitted(message.text,slots.preset_line);
  }
  g.clear();
  if (!state.awake) return;
  slots=layout.slots(state);
  if (state.recovery) { put('RECOVERY',slots.title); put('Wheel controls unavailable',slots.notice); g.flip(); return; }
  if(state.screen==='preset_slots'){
    if(state.persistence_error)wrapped(plain(state.persistence_error),slots.notice);else put('PRESETS',slots.title);
    controls();
  }else if(state.screen==='preset_editor'){
    var slot=state.preset_draft,page=state.preset_page,labels=require('sw-preset-editor').labels;
    if(slot){
      var notice=plain(state.validation_error||state.persistence_error);
      controls();
      if(state.preset_input){
        notice=notice.replace(/^.*: enter a whole percentage 0-100$/,'Enter whole % (0-100)');
        var input=state.preset_input,dip=input.field==='pedal_dip_compensation';
        var used=notice?wrapped(notice,slots.notice):0;
        if(!notice)put(dip?'Pedal dip %':labels[page],slots.label);
        var value=used>3?slots.value_below_notice:notice?slots.value_with_notice:slots.value;
        put(input.text||'-',value,fittedSize(input.text||'-',value.size,value.rect[2]-value.rect[0]));
      }else{
        if(notice)wrapped(notice,slots.notice);
        else{var lines=slots.heading,split=lines[0].chars||labels[page].length;put(labels[page].slice(0,split),lines[0]);put(labels[page].slice(split),lines[1]);}
        put('SLOT '+slot.id+' - '+(page+1)+'/4',slots.position);
      }
    }
  }else if (state.screen === 'presets') {
    if(state.horn_feedback)put(state.horn_feedback.message,slots.banner_text);
    else if(state.preset_message)presetMessage(state.preset_message);
    else put('RIDING PRESETS',slots.title);
    var result=state.preset_attempt;
    if(result&&!result.pending)put('At attempt: actual/requested, now = fresh value',slots.note);
    layout.targets(state).forEach(function(target,index){
      button(target);
      if(target.disabled)put(state.presets_menu[index].reason,slots.unavailable[index]);
      // The preset the wheel confirmed: black on a filled band.
      if(target.payload.slot===state.confirmed_preset){
        var mark=slots.confirmed[index],band=mark.rect,word=mark.text;
        g.setColor(1);g.fillRect(band[0],band[1],band[2],band[3]);
        g.setColor(0);g.setFont('Vector',word.size);g.setFontAlign(0,-1);g.drawString('Confirmed',(word.rect[0]+word.rect[2])/2,word.rect[1]);
      }
    });
    if(result&&!result.pending&&!state.horn_feedback){
      var labels={pedal_sensitivity:'Sensitivity',dynamic_assist:'Assist',pedal_dip_compensation:'Dip'};
      Object.keys(result.fields).forEach(function(name,index){var field=result.fields[name],line=labels[name]+' '+(field.actual===null?'-':field.actual)+'/'+field.requested+' '+field.state;
        var current=state.fresh&&state.actual_settings?state.actual_settings[name]:null;
        if(current!==null&&current!==field.actual)line+=' now '+current;
        put(line,slots.results[index]);
      });
    }
  } else if (state.screen === 'settings') {
    var message=state.horn_feedback?state.horn_feedback.message:state.validation_error||(state.link_state==='stuck'?d.connection:state.wheel_link_error)||(state.settings_damaged?'Settings damaged':state.persistence_error?'Configuration needs review':'');
    put(message||'SETTINGS',message?slots.message:slots.title);controls();
    if(state.link_state==='searching'||state.link_state==='none_found')put(d.connection,slots.search);
  }else if(state.screen==='alerts'){
    var name=['pwm','speed','battery','lost'][state.alert_page],label=require('sw-configuration').alertDefinitions[name].label;
    controls();
    var message=state.validation_error||state.persistence_error||(state.vibration.output_error?'Vibration output unavailable':'')||(state.horn_feedback?state.horn_feedback.message:'');
    if(message){put(label,slots.title_over_message);wrapped(plain(message),slots.message);}
    else {put(label,slots.title);put((state.alert_page+1)+'/4',slots.position);}
    if(name==='lost')put('1 short pulse',slots.lost_note);
  }else if(state.screen==='threshold'){
    var entry=state.threshold_entry,definition=require('sw-configuration').alertDefinitions[entry.alert],refused=!!state.validation_error;
    put(definition.label,refused?slots.title_over_notice:slots.title);if(refused)put(state.validation_error==='Enter a number'?state.validation_error:'Invalid threshold',slots.notice);
    put((entry.text||'-')+' '+definition.unit,refused?slots.value_under_notice:slots.value);controls();
  } else if(state.screen==='connection'){
    put('SELECT WHEEL',slots.title);
    if(state.horn_feedback||state.wheel_link_error)put(state.horn_feedback?state.horn_feedback.message:state.wheel_link_error,slots.notice);
    if(state.link_state!=='idle'&&state.link_state!=='connected'){
      put(d.connection,slots.words);
      wrap(state.link_reason,slots.reason[0].chars,slots.reason.length).forEach(function(line,index){put(line,slots.reason[index]);});
      if(state.link_state==='none_found')controls();
    }else{
      var targets=layout.targets(state);
      for(i=0;i<state.devices.length;i++){
        var row=slots.devices[i],nameSlot=row.name;box(targets[i].rect);
        put(cutToWidth(state.devices[i].name||'Unnamed wheel',nameSlot.size,nameSlot.rect[2]-nameSlot.rect[0]),nameSlot);
        put(state.devices[i].id,row.address);
      }
    }
  } else {
    put(state.settings_damaged?'Settings damaged':'SHERMAN L',slots.wheel_name);
    put('W '+d.watch_battery_percent+'%',slots.watch_battery);
    var tip=slots.battery_tip.rect;box(slots.battery.rect);g.fillRect(tip[0],tip[1],tip[2],tip[3]);
    if (d.charging) put('+',slots.charging);
    signed('speed',d.speed,slots.speed,slots.speed_sign);
    // A message takes the place of the speed's unit: the two would share a pixel row.
    if(state.horn_feedback)put(state.horn_feedback.message,slots.message);
    else if(state.preset_message)presetMessage(state.preset_message);
    else if(state.settings_damaged)put((state.settings_fallback==='standard'?'Standard':'Last good')+' settings in use',slots.message);
    else put('km/h',slots.speed_unit);
    put('PWM',slots.pwm_label); signed('pwm',d.pwm+'%',slots.pwm,slots.pwm_sign);
    var divider=slots.divider.rect;g.setColor(1); g.drawLine(divider[0],divider[1],divider[2],divider[3]);
    signed('battery',d.wheel_battery_percent+'% est.',slots.wheel_battery,slots.wheel_battery_sign);
    put(d.average_cell_voltage+' V/cell',slots.cell_voltage);
    if (d.wheel_battery_dimmed) {
      // Spatial dithering dims this region within a one-bit framebuffer.
      var dim=slots.wheel_battery_dim.rect;
      g.setColor(0);
      for (y=dim[1];y<=dim[3];y++) for (x=dim[0]+(y%2);x<=dim[2];x+=2) g.setPixel(x,y,0);
    }
    if (!state.fresh) box(slots.stale_frame.rect);
    if(state.link_reason){signed('lost',d.connection,slots.failure[0],slots.failure_sign);put(wrap(state.link_reason,slots.failure[1].chars,1)[0],slots.failure[1]);}
    else signed('lost',d.connection,slots.connection,slots.connection_sign);
  }
  // While the side button is held: the time left before recovery, over the top of any screen, in the preset menu's banner.
  if(state.recovery_in){
    var top=layout.slots({awake:true,screen:'presets',presets:[]}),band=top.banner.rect;
    g.setColor(0);g.fillRect(band[0],band[1],band[2],band[3]);put('Recovery in '+state.recovery_in,top.banner_text,18);
  }
  g.flip();
};
