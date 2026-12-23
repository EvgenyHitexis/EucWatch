/* The state for the screen, and whether to paint it. app.js holds the session and hands over what it holds now through parts.current(). */
var configuration=require('sw-configuration');
function percent(voltage) {
  return voltage <= 119.02 ? 0 : voltage >= 148.05 ? 100 : Math.max(0, Math.min(100, Math.round((voltage - 119.02) / 0.2903)));
}
exports.percent=percent;
// The states of the wheel link that have their own text; connected and idle keep the riding texts.
var linkWords={searching:'Searching',none_found:'No wheel found',connecting:'Connecting',reconnecting:'Reconnecting',failed:'Connection failed',stuck:'Restart the watch'};
// options: the core's own. parts: its alerts, control, editor, alertEditor and horn, and transportStatus(),
// disconnectAvailable() and current().
exports.create = function (options, parts) {
  var clock=options.clock,alerts=parts.alerts,control=parts.control,editor=parts.editor,alertEditor=parts.alertEditor,horn=parts.horn;
  var lastPaint=-Infinity,lastView='',paintCount=0,paintDuration=0,maxPaintDuration=0,visibleReceipt=null,maxReceiptToPaint=0;
  function view() {
    var held=parts.current(),live=held.fresh,values=held.telemetry,vibration=alerts.view(),controlState=control.view(),editing=editor.view(),alertView=alertEditor.view();
    vibration.output=options.vibration_status?options.vibration_status():null;
    var status=parts.transportStatus(),linkState=status&&status.state||'idle';
    return { mode: 'watch',session: held.session, elapsed_s: clock.now(), connected: held.connected,
      fresh: live, awake: held.awake, screen: held.screen, recovery: held.recovery,
      recovery_in: held.recovery_in, established_connection: held.established, button: { down: held.button_down, wake_cycle: held.wake_cycle }, feedback: held.feedback,
      telemetry: values, watch_battery: held.watch_battery,
      vibration:vibration,
      preset_message:configuration.copy(held.preset_message),
      preset_attempt:controlState.attempt,confirmed_preset:controlState.confirmed&&controlState.confirmed.kind==='preset'?controlState.confirmed.slot:null,actual_settings:controlState.actual,
      link_state:linkState,link_reason:status&&status.reason||null,
      // Shared with the laptop view; inert until its behavior is built.
      alert_signs:[],
      settings_damaged:!!held.settings_fallback,settings_fallback:held.settings_fallback,
      horn_feedback:horn.view(),command_events:configuration.copy(held.command_events),
      config:configuration.copy(held.config),alerts_draft:alertView.draft,alert_page:alertView.page,persistence_error:held.persistence_error,validation_error:held.validation_error,
      threshold_entry:alertView.entry,
      preset_editor:editing.request,preset_draft:editing.draft,preset_page:editing.page,preset_input:editing.input,
      preset_keys:editing.keys,preset_previous_page:editing.previous_page,preset_next_page:editing.next_page,
      devices:held.devices,transport:status,disconnect_available:parts.disconnectAvailable(),wheel_link_error:held.wheel_link_error,
      diagnostics: { valid_frames: held.valid_frames, rejected_frames: held.rejected_frames,
        retained_bytes: held.parser.status().retained_bytes, display_frames: paintCount,
        framebuffer_bytes: 7200, last_frame_received_s: held.received_at,
        last_display_s:lastPaint,last_paint_duration_s:paintDuration,max_paint_duration_s:maxPaintDuration,
        visible_frame_received_s:visibleReceipt,max_receipt_to_paint_s:maxReceiptToPaint,
        memory: options.memory ? options.memory() : null },
      presets:configuration.copy(held.config.presets),
      presets_menu:held.config.presets.map(function(preset){
        var reason=!preset.configured?'Not set up':!live||held.recovery||!held.awake||!options.command_output?'No wheel':control.pending()?'Busy':null;
        return {id:preset.id,available:!reason,reason:reason};
      }),
      dashboard: { speed: live ? String(Math.round(Math.abs(values.speed_kmh))) : '-',
        pwm: live ? String(Math.round(values.pwm_percent)) : '-',
        wheel_battery_percent: values ? String(percent(values.voltage_V)) : '-',
        average_cell_voltage: values ? (Math.round(values.voltage_V / 36 * 100+1e-9)/100).toFixed(2) : '-',
        wheel_battery_dimmed: !live, watch_battery_percent: String(held.watch_battery.percent),
        watch_battery_simulated: false, charging: held.watch_battery.charging,
        connection: linkWords[linkState] || (live ? 'Connected' : held.connected ? held.last_valid === null ? 'Waiting for telemetry' : 'Telemetry lost' : held.established ? 'Disconnected' : 'Not connected') } };
  }
  // now is when the core's tick began. Paints at most every 0.2 s, and only when the signature changed.
  function paint(now){
    var state,signature;
    if (options.present && now - lastPaint >= 0.2 - 0.000000001) {
      state = view();
      signature = JSON.stringify([state.awake,state.screen,state.recovery,state.recovery_in,state.dashboard,state.feedback,state.devices,state.transport,state.wheel_link_error,state.link_state,state.link_reason,state.alerts_draft,state.alert_page,state.threshold_entry,state.validation_error,state.persistence_error,state.settings_damaged,state.settings_fallback,state.presets,state.preset_attempt,state.confirmed_preset,state.preset_message,state.actual_settings,state.horn_feedback,state.preset_editor,state.preset_draft,state.preset_page,state.preset_input,state.vibration.output_error]);
      if (signature !== lastView) {
        lastPaint = now; lastView = signature; paintCount++;
        options.present(state);paintDuration=Math.max(0,clock.now()-now);maxPaintDuration=Math.max(maxPaintDuration,paintDuration);
        if(state.awake&&state.fresh){
          var received=parts.current().received_at; // read after present returns
          if(visibleReceipt!==received){visibleReceipt=received;maxReceiptToPaint=Math.max(maxReceiptToPaint,clock.now()-received);}
        }
      }
    }
  }
  return {view:view,paint:paint};
};
