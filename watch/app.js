/* Original riding behavior; no globals from the previous watch application. */
var protocol = require('sw-protocol');
var configuration=require('sw-configuration');
exports.create = function (options) {
  var clock = options.clock, battery = options.battery;
  var parser = protocol.create(), session = 0, wheel = null, attempted = null, connected = false, established = false;
  var telemetry = null, lastValid = null, validFrames = 0, rejectedFrames = 0;
  var awake = true, screen = 'dashboard', lastInteraction = clock.now();
  var buttonDown = false, wakeCycle = false, buttonStarted = null, recovery = false;
  var watchBattery = battery(), lastBattery = clock.now();
  var feedback = '', receivedAt = null;
  var core, devices=[], recoveryCalled=false, wheelLinkError='';
  /* options.transport: {discover(), select(id), disconnect(), status()}. discover and select throw the reason when the
     transport refuses, before reporting anything; a refused request leaves the screen as it was. */
  var transport=options.transport||null;
  var config=configuration.defaults(),persistenceError=null,validationError=null,validationReason={get:function(){return validationError;},set:function(value){validationError=value||null;}};
  var presetEditor=require('sw-preset-editor'),editor=presetEditor.create(validationReason),alertEditorModule=require('sw-alert-editor'),alertEditor=alertEditorModule.create(validationReason);
  var saved=null,settingsFallback=null; // 'last_good' or 'standard' while saved settings are damaged, until a Save succeeds.
  if(options.store){try{saved=options.store.load();if(saved!==null&&saved!==undefined)config=configuration.validate(saved);persistenceError=options.store.warning||null;}catch(error){persistenceError='Saved configuration requires review: '+String(error);}
    if(options.store.damaged)settingsFallback=saved?'last_good':'standard';}
  // The motor's last error, until a later pulse starts or a switch-off that failed once works.
  var motorError=null;
  function vibrate(row){
    try{options.vibration_output(row);}catch(error){motorError=String(error);throw error;}
    if(row.phase==='start')motorError=null;
  }
  var alerts=require('sw-alerts').create({output:options.vibration_output&&vibrate,settings:config.alerts});
  var commandEvents=[],controlFeedback='',control=require('sw-preset-control').create({send:submit});
  var horn=require('sw-horn').create({send:submit});
  // The Preset message {text,reason}. A confirmed one lasts 5 s while the confirmation does; a failed one, until the
  // next button press or touch.
  var presetMessage=null,messageKey='',confirmedAt=null;
  var failures={'Confirmation timeout':'Wheel did not confirm','Wheel session ended':'Wheel link ended',
    'Saved configuration changed':'Presets were changed','Saved settings changed':'Settings were changed',
    'Telemetry is stale, disconnected or recovery active':'Lost the wheel'};
  // Both the attempt's own limit and the transport's limit on one write are a sending time-out.
  function failureText(reason){return /submission timeout/i.test(reason)?'Sending timed out':failures[reason]||'Could not send';}
  var viewModule=require('sw-view'),percent=viewModule.percent;
  var screenView=viewModule.create(options,{current:current,alerts:alerts,control:control,editor:editor,alertEditor:alertEditor,horn:horn,
    transportStatus:transportStatus,disconnectAvailable:disconnectAvailable}),view=screenView.view;
  function submit(row){
    commandEvents.push(configuration.copy(row));if(commandEvents.length>64)commandEvents.shift();
    try{if(!options.command_output)throw new Error('Live control transport unavailable');options.command_output(configuration.copy(row));}
    catch(error){var result={attempt:row.attempt,request:row.request,session:row.session,index:row.index,success:false,error:String(error)};if(row.kind==='horn')horn.result(result,clock.now());else control.result(result,clock.now());}
  }
  function updateControl(){
    control.tick(clock.now(),{fresh:fresh(),session:session,revision:config.revision,presets:config.presets,recovery:recovery});
    var result=control.view(),attempt=result.attempt,key=attempt?attempt.id+':'+attempt.status+':'+!!result.confirmed:'';
    if(attempt&&key!==controlFeedback){controlFeedback=key;feedback=attempt.name+', '+(attempt.pending?'Applying':attempt.status==='Confirmed'&&!result.confirmed?'Unconfirmed':attempt.status);}
    followPreset(result);
    var previous=horn.view();horn.tick(clock.now(),session);
    if(previous&&!horn.view()&&feedback===previous.message)feedback='';
    if(horn.view())feedback=horn.view().message;
  }
  function followPreset(result){
    var attempt=result.attempt;if(!attempt)return;
    var status=attempt.pending?'Applying':attempt.status,key=attempt.id+':'+status;
    if(key!==messageKey){
      messageKey=key;confirmedAt=status==='Confirmed'?clock.now():null;
      presetMessage={text:attempt.name+', '+status,reason:attempt.pending||status==='Confirmed'?null:failureText(attempt.reason)};
    }
    if(confirmedAt!==null&&(!result.confirmed||clock.now()-confirmedAt>=5-0.000000001)){presetMessage=null;confirmedAt=null;}
  }
  // A button press or touch.
  function dismissMessage(){
    if(control.pending())presetMessage={text:control.view().attempt.name+', Applying',reason:null};
    else if(confirmedAt===null)presetMessage=null;
  }
  function requestHorn(){
    var reason=recovery?'recovery mode':control.pending()?'preset applying':!awake||!fresh()?'connection unavailable':!options.command_output?'control transport unavailable':null;
    if(reason)horn.show('Horn unavailable: '+reason,clock.now(),session);else horn.request(clock.now(),session);
    feedback=horn.view().message;
  }
  function fresh() { return connected && lastValid !== null && clock.now() - lastValid < 1; }
  // Another wheel that connects starts the alerts afresh; a reconnect to the same one goes on with them.
  function rememberWheel() { if (wheel && attempted !== wheel) alerts.reset(clock.now()); wheel = attempted; }
  function resetSession() { session++; connected = false; lastValid = null; parser = protocol.create(); }
  function store(proposed){
    try{if(options.store)options.store.save(proposed);}
    catch(error){persistenceError=configuration.saveFailed+String(error);return false;}
    config=proposed;persistenceError=null;settingsFallback=null;return true;
  }
  function saveEditor(proposed){if(!store(proposed))return false;control.invalidate(clock.now(),proposed.presets);return true;}
  function alertScreen(){return alertEditor.editing()?alertEditor.entryOpen()?'threshold':'alerts':'settings';}
  function leaveEditor(){editor.close();}
  function transportStatus(){return transport?transport.status():null;}
  // The Connect/Disconnect target's meaning: a wanted or live wheel link is disconnected, otherwise discovery starts.
  function disconnectAvailable(){var status=transportStatus();return !!(status&&(status.active||status.connected));}
  function askTransport(request){
    wheelLinkError='';
    try{if(!transport)throw new Error('Wheel transport not ready');request();return true;}
    catch(error){wheelLinkError=error&&error.message?error.message:String(error);return false;}
  }
  // The core's own input carries the current editor and entry ids, which the Preset editor checks.
  function withEditorIds(name,payload){
    var copy={},state=editor.view(),key;payload=payload||{};
    for(key in payload)copy[key]=payload[key];
    if((name==='swipe'||name.indexOf('preset_')===0)&&state.request){copy.editor_id=state.request.id;if(state.input)copy.entry_id=state.input.id;}
    return copy;
  }
  // Whole seconds left before a held button opens recovery, from the fifth second of the hold; otherwise null.
  function recoveryIn(){
    if(!buttonDown||recovery)return null;
    var held=clock.now()-buttonStarted+0.000000001;
    return held>=5&&held<30?Math.ceil(30-held):null;
  }
  // What the screen state is built from, as it stands now.
  function current(){
    return {session:session,connected:connected,fresh:fresh(),established:established,awake:awake,screen:screen,recovery:recovery,
      button_down:buttonDown,wake_cycle:wakeCycle,feedback:feedback,preset_message:presetMessage,telemetry:telemetry,last_valid:lastValid,watch_battery:watchBattery,
      command_events:commandEvents,config:config,persistence_error:persistenceError,settings_fallback:settingsFallback,validation_error:validationError,
      devices:devices,wheel_link_error:wheelLinkError,valid_frames:validFrames,rejected_frames:rejectedFrames,parser:parser,
      received_at:receivedAt,recovery_in:recoveryIn(),motor_error:motorError};
  }
  function updateAlerts(){alerts.evaluate(clock.now(),{fresh:fresh(),pwm:telemetry?telemetry.pwm_percent:null,speed:telemetry?Math.abs(telemetry.speed_kmh):null,battery:telemetry?percent(telemetry.voltage_V):null});}
  // presetAction and alertAction return false where act() ends at once: the screen's refusal reason and the idle clock stay.
  function presetAction(name,payload){
    if(name==='preset_slots'){
      if(!awake||recovery)throw new Error('Preset editing unavailable');
      leaveEditor();alertEditor.close();screen='preset_slots';
    }else if(name==='preset_begin'){
      if(!awake||recovery)throw new Error('Preset editing unavailable');
      editor.open(config,payload.slot);screen='preset_editor';
    }else if(name==='preset_apply'){
      if(control.pending()){feedback='Preset already applying';presetMessage={text:feedback,reason:null};return false;}
      if(typeof payload.slot!=='number'||Math.floor(payload.slot)!==payload.slot||payload.slot<1||payload.slot>4)throw new Error('A fixed preset slot is required');
      var preset=config.presets[payload.slot-1];
      if(!preset.configured)throw new Error('Preset slot is unconfigured');
      if(!awake||!fresh()||recovery||!options.command_output)throw new Error('Preset unavailable: healthy fresh connection and control transport required');
      screen='dashboard';parser=protocol.create();control.start(preset,config.revision,session,clock.now(),config.presets);
    }else{
      var edited=editor.action(name,payload,awake&&!recovery,config);
      if(edited&&edited.invalid)return false;
      if(edited&&(edited.leave||saveEditor(edited.save))){leaveEditor();screen='preset_slots';}
    }
    return true;
  }
  function alertAction(name,payload){
    if(name==='alert_test')alerts.test(payload.alert,clock.now());
    else if(name==='alerts_begin'){
      if(!awake||screen!=='settings')throw new Error('Open alert editing inside Settings');
      alertEditor.open(config.alerts);screen=alertScreen();
    }else{
      var outcome;try{outcome=alertEditor.action(name,payload,config);}catch(error){core.tick();throw error;}
      if(outcome&&outcome.save){
        if(!store(outcome.save)){core.tick();return false;}
        alertEditor.close();alerts.configure(config.alerts,clock.now());
      }
      screen=alertScreen();
    }
    return true;
  }
  function reloadSettings(){
    if(!options.store)throw new Error('Saved configuration adapter unavailable');
    var loaded=configuration.validate(options.store.load()||configuration.defaults());
    if(!configuration.equal(loaded,config))control.invalidate(clock.now(),loaded.presets);
    leaveEditor();alertEditor.close();config=loaded;screen='dashboard';alerts.configure(config.alerts,clock.now());persistenceError=options.store.warning||null;settingsFallback=options.store.damaged?'last_good':null;
  }
  // One input or event, applied. It builds no view: action() does that for a caller that asks.
  function act(name,payload){
    payload = payload || {};
    core.tick();
    var before=screen;
    if(name==='interact'||name==='swipe')dismissMessage();
    // Link events from the transport: they change connection state, never the screen.
    if (name === 'session_start') { attempted = payload.wheel; resetSession(); }
    else if (name === 'connected') { if (payload.session === session) { rememberWheel(); connected = true; established = true; awake = true; } }
    else if (name === 'disconnect') { if (payload.session === session) resetSession(); }
    else if(name==='devices'){devices=(payload.devices||[]).slice(0,4);}
    else if (name === 'swipe') { if (awake && !recovery) {
      if(screen==='preset_editor'){if(editor.swipe(payload)){leaveEditor();screen='preset_slots';}}
      else if(payload.direction==='left'&&screen==='dashboard')screen='presets';
      else if(payload.direction==='down'&&payload.from_top&&screen==='dashboard')screen='settings';
      else if(payload.direction==='up'){
        if(screen==='preset_slots'||screen==='connection')screen='settings';
        else if(screen==='threshold'){alertEditor.action('threshold_cancel');screen=alertScreen();}
        else if(screen==='alerts'){alertEditor.close();screen=alertScreen();}
        else if(screen==='settings'||screen==='presets')screen='dashboard';
      }else if(payload.direction==='right'&&screen==='presets')screen='dashboard';
    } } else if (name === 'sleep') { if (awake && screen === 'settings') awake = false; }
    else if (name === 'button_down') { if (!buttonDown) {
      dismissMessage();
      buttonDown = true; buttonStarted = clock.now(); wakeCycle = !awake; awake = true;
      if(wakeCycle)feedback='Wake only';else requestHorn();
    } } else if (name === 'button_up') { buttonDown = false; wakeCycle = false; buttonStarted = null; }
    else if (name === 'button_hold' || name === 'interact') {}
    else if (name === 'battery_refresh') { watchBattery = battery(); lastBattery = clock.now(); }
    else if(name==='transport_toggle'||name==='device_select'){
      if(recovery)throw new Error('Wheel connection unavailable in recovery mode');
      // The screen changes before the request, so a paint from inside it (the transport reports back synchronously)
      // already shows the new screen; a refusal, thrown before the transport reports anything, restores it.
      if(name==='transport_toggle'&&disconnectAvailable())askTransport(function(){transport.disconnect();});
      else if(name==='transport_toggle'){if(awake)screen='connection';if(!askTransport(function(){transport.discover();}))screen=before;}
      else{if(screen==='connection')screen='dashboard';if(!askTransport(function(){transport.select(payload.id);}))screen=before;}
    }
    else if(name==='preset_slots'||name==='preset_begin'||name==='preset_apply'||presetEditor.actions.indexOf(name)>=0){if(!presetAction(name,payload))return;}
    else if(name==='alert_test'||name==='alerts_begin'||alertEditorModule.actions.indexOf(name)>=0){if(!alertAction(name,payload))return;}
    else if(name==='configuration_reload')reloadSettings();
    else if(name==='command_result'){
      if(typeof payload.success!=='boolean'||typeof payload.attempt!=='number'||typeof payload.session!=='number'||typeof payload.index!=='number')throw new Error('Explicit command result required');
      var prior=control.view().attempt;control.result(payload,clock.now());var after=control.view().attempt;
      if(prior&&after&&prior.status==='submitting'&&after.status==='confirming')parser=protocol.create();
    }else if(name==='horn_result'){
      if(typeof payload.success!=='boolean'||typeof payload.request!=='number'||typeof payload.session!=='number')throw new Error('Explicit horn transport result required');
      horn.result(payload,clock.now());
    }
    else throw new Error('Unknown action: '+name);
    // A refusal reason belongs to the screen it was shown on.
    if(screen!==before)wheelLinkError='';
    if (awake) lastInteraction = clock.now();
    core.tick();
  }
  core = {
    view: view,
    ownership:function(){return {session:session,recovery:recovery};},
    commandEligible:function(row){
      if(!row||typeof row!=='object')return false;
      updateControl();
      if(!fresh()||recovery||row.session!==session)return false;
      if(row.kind==='horn')return awake&&!control.pending()&&horn.eligible(row.request,session)&&row.packet_hex===require('sw-horn').packet;
      if(row.kind!=='preset')return false;
      var attempt=control.view().attempt;if(!attempt||!attempt.pending||attempt.status!=='submitting'||row.attempt!==attempt.id||row.index!==attempt.awaiting)return false;
      var name=Object.keys(attempt.fields)[row.index];return row.field===name&&row.value===attempt.fields[name].requested&&row.packet_hex===require('sw-preset-control').hex(require('sw-preset-control').command(name,row.value));
    },
    receive: function (token, raw) {
      if (token !== session || !connected) return;
      updateControl();
      updateAlerts();
      var previous = parser.status().rejected_frames;
      parser.feed(raw, function (values,frame) {
        telemetry = values; lastValid = clock.now(); receivedAt = lastValid; validFrames++;
        var settings=protocol.settings(frame);if(settings){control.observe(settings,clock.now(),session);}
        updateAlerts();
        if (options.onTelemetry) options.onTelemetry(values, lastValid);
      });
      rejectedFrames += parser.status().rejected_frames - previous;
      core.tick();
    },
    // A touch at (x, y): the target under it, if any, acts with the current editor and entry ids, and is returned.
    touch:function(x,y){
      var target=require('sw-controls').hit(screenView.screenState(),x,y);
      if(target)act(target.action,withEditorIds(target.action,target.payload));
      return target;
    },
    // A hardware input (swipe, button, battery or interact); a swipe carries the current editor and entry ids.
    gesture:function(name,payload){act(name,name==='swipe'?withEditorIds(name,payload):payload);},
    action: function (name, payload) { act(name,payload); return view(); },
    tick: function () {
      var now = clock.now();
      updateControl();
      updateAlerts();
      if (now - lastBattery >= 30) { watchBattery = battery(); lastBattery = now; }
      if (buttonDown && buttonStarted !== null && now - buttonStarted >= 30) { recovery = true; awake = true; feedback = 'Recovery mode'; if (options.recover&&!recoveryCalled) {recoveryCalled=true;options.recover();} }
      if (!established && !buttonDown && !recovery && !alertEditor.editing() && !editor.view().request && now - lastInteraction >= 30) awake = false;
      // The motor's own deadline may switch it off, and drop its error, between ticks.
      if(motorError&&options.vibration_status){var motor=options.vibration_status();if(!motor.active&&!motor.error)motorError=null;}
      // A failed paint loses no input or event: a host that counts failing turns is told, and the input is applied.
      try{screenView.paint(now);}catch(error){if(!options.paint_failed)throw error;options.paint_failed(error);}
    }
  };
  core.tick();
  return core;
};
