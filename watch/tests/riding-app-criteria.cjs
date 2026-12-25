// Criterion 12 of feature #84 on the watch: a swipe up goes back one step, and Del removes a letter or digit.
const assert=require('node:assert/strict');
const {environment,at,fakeTransport}=require('./harness.cjs');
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
