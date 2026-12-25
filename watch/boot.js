/* Independent .bootrst recovery. Intact startup/runtime remain prerequisites. */
(function(){
  var storage=require('Storage');
  D15.write(1);
  E.enableWatchdog(30,false);E.kickWatchdog();
  // Writes a marker, or prints why it could not.
  function mark(name,value,what){try{storage.write(name,value);}catch(error){print('Sherman '+what+' not stored: '+String(error));}}
  // The screen is extra: when it cannot be loaded or drawn, recovery works on without it.
  function show(reason){
    try{
      var screen=require('sw-recovery').create({reason:reason,now:getTime,button:function(){return BTN1.read();},
        // The button is still held when the watch starts again, so 'sw-restart' says that this is not a request.
        restart:function(){
          // Full storage must not keep the watch from restarting.
          try{storage.write('sw-restart','1');}catch(error){print('Sherman restart mark not stored: '+String(error));}
          storage.erase('sw-recovery');storage.erase('sw-starting');reset();}});
      screen.tick();
      var timer=setInterval(function(){try{screen.tick();}catch(error){clearInterval(timer);}},100);
    }catch(error){print('Sherman recovery without a screen: '+String(error));}
  }
  function recovery(reason){
    // Recovery has no riding loop to feed the watchdog.
    setInterval(function(){if(!BTN1.read())E.kickWatchdog();},3000);
    // Full storage must not keep the console and the screen away.
    mark('sw-recovery',reason,'recovery reason');
    if(typeof Bluetooth!=='undefined')Bluetooth.setConsole(true);
    if(NRF.wake)NRF.wake();
    NRF.setServices({},{uart:true});NRF.setAdvertising({},{name:'Sherman-recovery'});
    global.ShermanRecovery={reason:reason,exit:function(){storage.erase('sw-recovery');storage.erase('sw-starting');reset();}};
    print('Sherman recovery: '+reason+'; use BLE console. Intact recovery startup required.');
    show(reason);
  }
  // 'failed': the app kept failing before it had run for 10 s; an older stored error belongs to an earlier start.
  function markerReason(marker){
    if(marker!=='failed')return 'Requested or incomplete startup';
    return storage.read('sw-last-error')||'App kept failing';
  }
  var stored=storage.read('sw-recovery'),marker=storage.read('sw-starting'),restarted=storage.read('sw-restart');
  if(restarted)storage.erase('sw-restart');
  // A reason already stored outlasts every reset until the watch leaves recovery.
  if(stored){recovery(stored);return;}
  if(marker){recovery(markerReason(marker));return;}
  if(BTN1.read()&&!restarted){recovery('hold');return;}
  if(process.env.VERSION!=='2v14'){recovery('Expected installed Espruino 2v14');return;}
  var active=storage.readJSON('sw-active.json',true);
  if(!active||typeof active.main!=='string'){recovery('No verified active application');return;}
  // With full storage the app starts without the marker.
  mark('sw-starting','1','start marker');
  // The app erases sw-starting itself once it has run well for 10 s.
  try{global.ShermanWatch=require(active.main).start();}
  catch(exception){recovery('Application startup failed: '+String(exception));}
})();
