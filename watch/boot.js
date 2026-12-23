/* Independent .bootrst recovery. Intact startup/runtime remain prerequisites. */
(function(){
  var storage=require('Storage');
  D15.write(1);
  E.enableWatchdog(30,false);E.kickWatchdog();
  function recovery(reason){
    // Recovery has no riding loop to feed the watchdog.
    setInterval(function(){if(!BTN1.read())E.kickWatchdog();},3000);
    storage.write('sw-recovery',reason);
    if(typeof Bluetooth!=='undefined')Bluetooth.setConsole(true);
    if(NRF.wake)NRF.wake();
    NRF.setServices({},{uart:true});NRF.setAdvertising({},{name:'Sherman-recovery'});
    global.ShermanRecovery={reason:reason,exit:function(){storage.erase('sw-recovery');storage.erase('sw-starting');reset();}};
    print('Sherman recovery: '+reason+'; use BLE console. Intact recovery startup required.');
  }
  var marker=storage.read('sw-starting');
  if(BTN1.read()||storage.read('sw-recovery')){recovery('Requested or incomplete startup');return;}
  // 'failed': the app kept failing before it had run for 10 s; an older stored error belongs to an earlier start.
  if(marker){recovery(marker==='failed'&&storage.read('sw-last-error')||'Requested or incomplete startup');return;}
  if(process.env.VERSION!=='2v14'){recovery('Expected installed Espruino 2v14');return;}
  var active=storage.readJSON('sw-active.json',true);
  if(!active||typeof active.main!=='string'){recovery('No verified active application');return;}
  storage.write('sw-starting','1');
  // The app erases sw-starting itself once it has run well for 10 s.
  try{global.ShermanWatch=require(active.main).start();}
  catch(exception){recovery('Application startup failed: '+String(exception));}
})();
