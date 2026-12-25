/* The state for the screen, the whole view, and whether to paint. app.js holds the session and hands over what it holds now through parts.current(). */
var configuration=require('sw-configuration');
// The wheel battery: the voltages that read 0 and 100 percent, the volts in one percent, and the cells in series.
var emptyVoltage=119.02, fullVoltage=148.05, voltsPerPercent=0.2903, cellsInSeries=36;
var paintInterval=0.2; // seconds between two paints at least
function percent(voltage) {
  return voltage <= emptyVoltage ? 0 : voltage >= fullVoltage ? 100 : Math.max(0, Math.min(100, Math.round((voltage - emptyVoltage) / voltsPerPercent)));
}
exports.percent=percent;
// The states of the wheel link that have their own text; connected and idle keep the riding texts.
var linkWords={searching:'Searching',none_found:'No wheel found',connecting:'Connecting',reconnecting:'Reconnecting',failed:'Connection failed',stuck:'Restart the watch'};
// The riding screen's connection line: the wheel link's own words where it has them, else what the watch holds.
function connectionLine(linkState, held) {
  if (linkWords[linkState]) return linkWords[linkState];
  if (held.fresh) return 'Connected';
  if (held.connected) return held.last_valid === null ? 'Waiting for telemetry' : 'Telemetry lost';
  return held.established ? 'Disconnected' : 'Not connected';
}
// options: the core's own. parts: its alerts, control, editor, alertEditor and horn, and transportStatus(),
// disconnectAvailable() and current().
// Comments stay outside the function: Espruino keeps function text in RAM.
//   - lastView is the signature of what the screen shows, or of a paint given up on; '' after a failed paint.
//   - screenState(held): what the renderer, the touch targets and the paint signature read. The loop builds this alone:
//     settings are handed over uncopied, and no figure for diagnosis is gathered.
//   - view(): the screen state and everything else a caller outside the core may ask for.
//   - paint(now): now is when the core's tick began. Paints at most every paintInterval, and only when the signature
//     changed. A paint that fails is retried up to 5 times in a row, then waits for the next change. received_at is
//     read after present returns.
exports.create = function (options, parts) {
  var clock=options.clock,alerts=parts.alerts,control=parts.control,editor=parts.editor,alertEditor=parts.alertEditor,horn=parts.horn;
  var lastAttempt=-Infinity,lastPaint=-Infinity,lastView='',retries=0,paintCount=0,paintDuration=0,maxPaintDuration=0,visibleReceipt=null,maxReceiptToPaint=0;
  function screenState(held) {
    held=held||parts.current();
    var live=held.fresh,values=held.telemetry,controlState=control.view(),editing=editor.view(),alertView=alertEditor.view();
    var status=parts.transportStatus(),linkState=status&&status.state||'idle';
    return { elapsed_s: clock.now(),
      fresh: live, awake: held.awake, screen: held.screen, recovery: held.recovery,
      recovery_in: held.recovery_in, feedback: held.feedback,
      vibration:{output_error:held.motor_error},
      preset_message:held.preset_message,
      preset_attempt:controlState.attempt,confirmed_preset:controlState.confirmed&&controlState.confirmed.kind==='preset'?controlState.confirmed.slot:null,actual_settings:controlState.actual,
      link_state:linkState,link_reason:status&&status.reason||null,
      alert_signs:alerts.signs(),
      settings_damaged:!!held.settings_fallback,settings_fallback:held.settings_fallback,
      horn_feedback:horn.view(),
      alerts_draft:alertView.draft,alert_page:alertView.page,persistence_error:held.persistence_error,validation_error:held.validation_error,
      threshold_entry:alertView.entry,
      preset_editor:editing.request,preset_draft:editing.draft,preset_page:editing.page,preset_input:editing.input,
      preset_keys:editing.keys,preset_previous_page:editing.previous_page,preset_next_page:editing.next_page,
      devices:held.devices,transport:status,disconnect_available:parts.disconnectAvailable(),wheel_link_error:held.wheel_link_error,
      presets:held.config.presets,
      presets_menu:held.config.presets.map(function(preset){
        var reason=!preset.configured?'Not set up':!live||held.recovery||!held.awake||!options.command_output?'No wheel':control.pending()?'Busy':null;
        return {id:preset.id,available:!reason,reason:reason};
      }),
      dashboard: { speed: live ? String(Math.round(Math.abs(values.speed_kmh))) : '-',
        pwm: live ? String(Math.round(values.pwm_percent)) : '-',
        wheel_battery_percent: values ? String(percent(values.voltage_V)) : '-',
        average_cell_voltage: values ? (Math.round(values.voltage_V / cellsInSeries * 100+1e-9)/100).toFixed(2) : '-',
        wheel_battery_dimmed: !live, watch_battery_percent: String(held.watch_battery.percent),
        watch_battery_simulated: false, charging: held.watch_battery.charging,
        connection: connectionLine(linkState, held) } };
  }
  function view() {
    var held=parts.current(),state=screenState(held),vibration=alerts.view();
    vibration.output=options.vibration_status?options.vibration_status():null;
    vibration.output_error=held.motor_error;
    state.vibration=vibration;
    state.mode='watch';state.session=held.session;state.connected=held.connected;state.established_connection=held.established;
    state.button={ down: held.button_down, wake_cycle: held.wake_cycle };
    state.telemetry=configuration.copy(held.telemetry);state.watch_battery=configuration.copy(held.watch_battery);
    state.devices=configuration.copy(held.devices);
    state.preset_message=configuration.copy(held.preset_message);
    state.command_events=configuration.copy(held.command_events);
    state.config=configuration.copy(held.config);
    state.presets=configuration.copy(held.config.presets);
    state.diagnostics={ valid_frames: held.valid_frames, rejected_frames: held.rejected_frames,
      retained_bytes: held.parser.status().retained_bytes, display_frames: paintCount,
      framebuffer_bytes: 7200, last_frame_received_s: held.received_at,
      last_display_s:lastPaint,last_paint_duration_s:paintDuration,max_paint_duration_s:maxPaintDuration,
      visible_frame_received_s:visibleReceipt,max_receipt_to_paint_s:maxReceiptToPaint,
      memory: options.memory ? options.memory() : null };
    return state;
  }
  function paint(now){
    var state,signature;
    if (options.present && now - lastAttempt >= paintInterval - 0.000000001) {
      state = screenState();
      signature = JSON.stringify([state.awake,state.screen,state.recovery,state.recovery_in,state.dashboard,state.feedback,state.devices,state.transport,state.wheel_link_error,state.link_state,state.link_reason,state.alerts_draft,state.alert_page,state.threshold_entry,state.validation_error,state.persistence_error,state.settings_damaged,state.settings_fallback,state.presets,state.preset_attempt,state.confirmed_preset,state.preset_message,state.actual_settings,state.horn_feedback,state.preset_editor,state.preset_draft,state.preset_page,state.preset_input,state.vibration.output_error,state.alert_signs]);
      if (signature !== lastView) {
        lastAttempt = now;
        try { options.present(state); }
        catch (error) {
          if (retries < 5) { retries++; lastView = ''; } else { retries = 0; lastView = signature; }
          throw error;
        }
        lastView = signature; retries = 0; lastPaint = now; paintCount++;
        paintDuration=Math.max(0,clock.now()-now);maxPaintDuration=Math.max(maxPaintDuration,paintDuration);
        if(state.awake&&state.fresh){
          var received=parts.current().received_at;
          if(visibleReceipt!==received){visibleReceipt=received;maxReceiptToPaint=Math.max(maxReceiptToPaint,clock.now()-received);}
        }
      }
    }
  }
  return {view:view,screenState:screenState,paint:paint};
};
