/* The recovery screen's state: why the watch stopped and how long the button has been held. A stub nothing calls yet. */
exports.create=function(options){
  return {
    view:function(){return {reason:null,seconds_held:0};},
    tick:function(){}
  };
};
