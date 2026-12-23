/* The state for the screen. app.js holds the session and hands over what it holds now through parts.current(). */
var configuration=require('sw-configuration');
function percent(voltage) {
  return voltage <= 119.02 ? 0 : voltage >= 148.05 ? 100 : Math.max(0, Math.min(100, Math.round((voltage - 119.02) / 0.2903)));
}
exports.percent=percent;
// options: the core's own. parts: its alerts, control, editor, alertEditor and horn, and transportStatus(),
// disconnectAvailable() and current().
exports.create = function (options, parts) {
  var clock=options.clock,alerts=parts.alerts,control=parts.control,editor=parts.editor,alertEditor=parts.alertEditor,horn=parts.horn;
  function view() {
    var held=parts.current(),live=held.fresh,values=held.telemetry,vibration=alerts.view(),controlState=control.view(),editing=editor.view(),alertView=alertEditor.view();
    vibration.output=options.vibration_status?options.vibration_status():null;
    return { mode: 'watch',session: held.session, elapsed_s: clock.now(), connected: held.connected,
      fresh: live, awake: held.awake, screen: held.screen, recovery: held.recovery,
      established_connection: held.established, button: { down: held.button_down, wake_cycle: held.wake_cycle }, feedback: held.feedback,
      telemetry: values, watch_battery: held.watch_battery,
      vibration:vibration,
      preset_attempt:controlState.attempt,confirmed_preset:controlState.confirmed&&controlState.confirmed.kind==='preset'?controlState.confirmed.slot:null,actual_settings:controlState.actual,
      // Shared with the laptop view; inert until their behavior is built.
      link_state:'idle',link_reason:null,alert_signs:[],preset_message:null,settings_damaged:false,
      horn_feedback:horn.view(),command_events:configuration.copy(held.command_events),
      config:configuration.copy(held.config),alerts_draft:alertView.draft,alert_page:alertView.page,persistence_error:held.persistence_error,validation_error:held.validation_error,
      threshold_entry:alertView.entry,
      preset_editor:editing.request,preset_draft:editing.draft,preset_page:editing.page,preset_input:editing.input,
      preset_keys:editing.keys,preset_previous_page:editing.previous_page,preset_next_page:editing.next_page,
      devices:held.devices,transport:parts.transportStatus(),disconnect_available:parts.disconnectAvailable(),wheel_link_error:held.wheel_link_error,
      diagnostics: { valid_frames: held.valid_frames, rejected_frames: held.rejected_frames,
        retained_bytes: held.parser.status().retained_bytes, display_frames: held.paint_count,
        framebuffer_bytes: 7200, last_frame_received_s: held.received_at,
        last_display_s:held.last_paint,last_paint_duration_s:held.paint_duration,max_paint_duration_s:held.max_paint_duration,
        visible_frame_received_s:held.visible_receipt,max_receipt_to_paint_s:held.max_receipt_to_paint,
        memory: options.memory ? options.memory() : null },
      presets:configuration.copy(held.config.presets),
      presets_menu:held.config.presets.map(function(preset){return {id:preset.id,available:!!(preset.configured&&live&&!control.pending()&&!held.recovery&&held.awake&&options.command_output)};}),
      dashboard: { speed: live ? String(Math.round(Math.abs(values.speed_kmh))) : '—',
        pwm: live ? String(Math.round(values.pwm_percent)) : '—',
        wheel_battery_percent: values ? String(percent(values.voltage_V)) : '—',
        average_cell_voltage: values ? (Math.round(values.voltage_V / 36 * 100+1e-9)/100).toFixed(2) : '—',
        wheel_battery_dimmed: !live, watch_battery_percent: String(held.watch_battery.percent),
        watch_battery_simulated: false, charging: held.watch_battery.charging,
        connection: live ? 'Connected' : held.connected ? held.last_valid === null ? 'Waiting for telemetry' : 'Telemetry lost' : held.established ? 'Disconnected' : 'Not connected' } };
  }
  return {view:view};
};
