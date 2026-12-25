/* Activated only by independent recovery startup; offline tests use fake hardware. */
exports.start=function(options){
  options=options||{};
  var hardware=options.hardware||require('sw-hardware').create();
  var renderer=require('sw-render'),transport=null,stopped=false;
  var store=options.store||require('sw-store').create(),clock=options.clock||{now:getTime},radio=options.radio||NRF;
  var storage=require('Storage'),started=clock.now(),proven=false,failingSince=null,lastError=null,timer;
  var painted=false,paintThrew=false;
  var provenAfter=10,failingLimit=1; // seconds
  function guarded(step){try{step();}catch(error){}}
  // Ends the loop, the wheel connection and the hardware; a fault in one step does not stop the next.
  function shutDown(){
    stopped=true;clearInterval(timer);
    guarded(function(){transport.disconnect();});guarded(function(){hardware.stop();});
  }
  // One turn of the loop. Only a good one feeds the watchdog and, after 10 s, lets the start marker go.
  function turn(){
    try{
      paintThrew=false;
      transport.tick();core.tick();
      if(stopped||paintThrew)return;
      // Until the first paint succeeds no turn is good: it is retried only every 0.2 s, and the turns between would
      // hide that it keeps failing.
      if(!painted){if(clock.now()-failingSince>=failingLimit)failed(lastError);return;}
      if(!BTN1.read())E.kickWatchdog();
      if(!proven&&clock.now()-started>=provenAfter){if(storage.read('sw-starting'))storage.erase('sw-starting');proven=true;}
      failingSince=null;
    }catch(error){failed(error);}
  }
  // After 1 s without a good turn the watch restarts; a start not yet proven then leads to recovery.
  function failed(error){
    lastError=String(error);
    guarded(function(){hardware.vibrationOutput({phase:'stop'});});
    if(stopped)return;
    if(failingSince===null)failingSince=clock.now();
    if(clock.now()-failingSince<failingLimit)return;
    guarded(function(){storage.write('sw-last-error',lastError);});
    if(!proven)guarded(function(){storage.write('sw-starting','failed');});
    shutDown();reset();
  }
  // A paint that fails, around an input or in a turn, is a failing turn.
  function paintFailed(error){paintThrew=true;failed(error);}
  var core=require('sw-app').create({clock:clock,battery:hardware.readBattery,store:store,
    command_output:function(row){if(!transport)throw new Error('Wheel transport not ready');transport.submit(row);},
    // The transport needs the core, so the core gets this forwarder; input is bound only once the transport exists.
    transport:{discover:function(){transport.discover();},select:function(id){transport.select(id);},disconnect:function(){transport.disconnect();},
      status:function(){return transport?transport.status():null;}},
    vibration_output:hardware.vibrationOutput,vibration_status:hardware.vibrationStatus,
    memory:function(){return process.memory();},
    // The marker comes first, so that a fault while ending the connection or hardware cannot prevent recovery.
    recover:function(){guarded(function(){storage.write('sw-recovery','hold');});shutDown();reset();},
    present:function(state){if(!stopped){hardware.setAwake(state.awake);if(state.awake)renderer.draw(hardware.graphics,state);painted=true;}},
    paint_failed:paintFailed
  });
  transport=require('sw-transport').create({app:core,radio:radio,timers:options.timers||{setTimeout:setTimeout,clearTimeout:clearTimeout}});
  // Validation stays visible; a refused input does not stop input.
  hardware.bind(function(name,payload){try{core.gesture(name,payload);}catch(error){}},function(x,y){try{core.touch(x,y);}catch(error){}});
  timer=setInterval(turn,50);
  // After stop() nothing feeds the watchdog, so the watch resets within 30 seconds.
  return {core:core,transport:transport,lastError:function(){return lastError;},stop:function(){if(stopped)return;stopped=true;clearInterval(timer);transport.disconnect();hardware.stop();}};
};
