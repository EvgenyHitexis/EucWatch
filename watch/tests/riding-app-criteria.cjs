// Criteria 10 and 12 of feature #84 on the watch: a confirmed message stays 5 s and moves no button; a swipe up goes
// back one step, and Del removes a letter or digit.
const assert=require('node:assert/strict');
const {environment,at,fakeTransport,frame,plain}=require('./harness.cjs');
const core=environment().require('sw-app').create({clock:{now:()=>0},battery:()=>({percent:50}),transport:fakeTransport().adapter});
const tap=(...names)=>names.forEach(name=>core.touch(...at(core.view(),name)));
function up(...screens){
  for(const screen of screens){
    core.gesture('swipe',{direction:'up'});
    assert.equal(core.view().screen,screen);
  }
}

core.gesture('swipe',{direction:'left'});
up('dashboard');
core.gesture('swipe',{direction:'down',from_top:true});
tap('Connect wheel');
up('settings');
tap('Presets','3 Road','Road','Del');
assert.equal(core.view().preset_input.text,'Roa');
up('preset_editor','preset_slots','settings');
tap('Vibration alerts','>','Not set','4','0','Del');
assert.equal(core.view().threshold_entry.text,'4');
up('alerts','settings','dashboard');

// A preset is applied and confirmed at 0.2 s, by two reports of the values that were sent.
let time=0;
const writes=[],env=environment(),config=env.require('sw-configuration').defaults();
Object.assign(config.presets[0],{configured:true,pedal_sensitivity:31,dynamic_assist:26});
const wheel=env.require('sw-app').create({clock:{now:()=>time},battery:()=>({percent:50}),
  store:{load:()=>config,save:()=>{}},command_output:row=>writes.push(row)});
const {session}=wheel.action('session_start');
const report=(at,sensitivity=31,assist=26)=>{
  time=at;
  wheel.receive(session,frame({speed:25,settings:{pedal_sensitivity:sensitivity,dynamic_assist:assist,pedal_dip_compensation:10}}));
  wheel.tick();
};
function buttons(){
  const g=env.context.Graphics.createArrayBuffer(240,240,1);
  env.require('sw-render').draw(g,plain(wheel.view()));
  return g.ops.filter(op=>op.kind==='rect');
}
wheel.action('connected',{session});
report(0,30,25);
wheel.gesture('swipe',{direction:'left'});
const before=buttons();
wheel.action('preset_apply',{slot:1});
for(const row of writes)wheel.action('command_result',{attempt:row.attempt,session,index:row.index,success:true});
report(.1);report(.2);
wheel.gesture('swipe',{direction:'left'});
for(let at=.7;at<5;at+=.5)report(at);
report(5.1);
assert.equal(wheel.view().preset_message&&wheel.view().preset_message.text,'Jump, Confirmed','still shown after 4.9 s');
assert.deepEqual(buttons(),before,'the buttons keep place and size under the message');
report(5.2);
assert.equal(wheel.view().preset_message,null,'gone after 5 s');
