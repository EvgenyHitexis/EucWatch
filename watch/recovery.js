/* The recovery screen: why the watch stopped, and the way out by holding the side button for 5 seconds. It draws with
   the display driver alone, so a fault in the riding app's renderer or layout cannot take it down. */
// The reason the recovery startup hands over, in a few plain words. Any other reason is the error the app kept failing with.
function words(reason){
  if(reason==='hold')return 'Button was held';
  if(reason==='Requested or incomplete startup')return 'A start never finished';
  if(/^(Application startup failed|No verified active application|Expected installed Espruino)/.test(reason))return 'App could not start';
  return 'App kept failing';
}
// options: reason; now() in seconds; button(), whether it is held; restart().
exports.create=function(options){
  // A button still held from entering recovery counts only after it has been let go.
  var released=false,since=null,drawn=null,g=require('sw-display').create();
  function view(){return {reason:words(options.reason),seconds_held:since===null?0:Math.floor(options.now()-since)};}
  function line(value,y,size){g.setColor(1);g.setFont('Vector',size);g.setFontAlign(0,-1);g.drawString(value,120,y);}
  function paint(){
    var state=view(),held=since===null?'':'Held '+state.seconds_held+' s';
    if(held===drawn)return;
    g.clear();
    line('RECOVERY',30,28);line(state.reason,80,18);line('Hold the button',130,18);line('5 seconds to restart',155,18);
    if(held)line(held,195,22);
    g.flip();drawn=held;
  }
  g.on();
  return {
    view:view,
    tick:function(){
      if(!options.button()){released=true;since=null;}
      else if(released&&since===null)since=options.now();
      if(since!==null&&options.now()-since>=5){released=false;since=null;options.restart();return;}
      paint();
    }
  };
};
