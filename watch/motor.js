/* Installed D16 active-high output; software timestamps are not motor onset. */
exports.create=function(options){
  var timer=null,on=false,events=[],eventCount=0,error=null,offError=null,stopped=false;
  options.write(0);
  function record(value,source){eventCount++;events.push({phase:value?'start':'stop',at_s:options.now(),source:source});if(events.length>32)events.shift();}
  // A failed write leaves the motor marked on and its deadline pending, so that a later stop tries again.
  function off(source){
    if(on){
      try{options.write(0);}catch(exception){error=offError=String(exception);throw exception;}
      on=false;record(false,source);
      // A switch-off that failed once and then works leaves no error; any other error stays.
      if(error===offError)error=null;
    }
    if(timer!==null){options.timers.clearTimeout(timer);timer=null;}
  }
  function shutdownOff(){try{off('shutdown');}catch(failed){off('shutdown');}}
  return {output:function(row){
      if(stopped)throw new Error('Watch vibration output unavailable after shutdown');
      if(row.phase==='stop'){off('scheduler');return;}
      if(row.phase!=='start'||(row.duration_s!==0.15&&row.duration_s!==0.5))throw new Error('Unsupported motor pulse');
      if(on)throw new Error('Motor output already active');
      try{options.write(1);on=true;record(true,'scheduler');error=null;}
      catch(exception){error=String(exception);try{options.write(0);}catch(ignored){}throw exception;}
      // A pulse never runs without its deadline.
      try{timer=options.timers.setTimeout(function(){timer=null;off('deadline');},row.duration_s*1000);}
      catch(exception){try{off('deadline');}catch(ignored){}error=String(exception);throw exception;}
    },
    // Nothing calls stop again after a shutdown, so a failed switch-off is tried once more here.
    stop:function(){stopped=true;shutdownOff();options.write(0);},
    view:function(){return {active:on,error:error,event_count:eventCount,events:JSON.parse(JSON.stringify(events))};}
  };
};
