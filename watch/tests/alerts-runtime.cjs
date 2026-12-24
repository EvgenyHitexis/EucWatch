// Exercise actual watch entry, touch, saved Storage and active-high output.
const assert=require('node:assert/strict');
const {environment,evidence,tap,frame}=require('./harness.cjs');
const env=environment(),running=env.start();env.advance(200);
env.touch(0,120,10);env.touch(1,120,120);env.advance(400);
tap(env,running.core,'Vibration alerts');env.advance(600);
assert.equal(running.core.view().screen,'alerts','Settings Alerts row opens the physical editor');
tap(env,running.core,'Disabled');env.advance(800); // Enable with no threshold: Save must reject.
tap(env,running.core,'Save');env.advance(1000);
assert.equal(running.core.view().config.alerts.pwm.enabled,false);
assert.match(running.core.view().validation_error,/threshold/i);
evidence.svg('watch/evidence/local-presets/regression-alerts-editor.svg',env.context.graphics.ops,'regression');
running.core.action('alert_test',{alert:'lost'});
assert.equal(env.context.D16.state,1,'actual hardware adapter drives the installed active level');
env.advance(1150);assert.equal(env.context.D16.state,0,'weak lost pattern ends after 150ms');
tap(env,running.core,'Not set');env.advance(1350);assert.equal(running.core.view().screen,'threshold');
tap(env,running.core,'7');tap(env,running.core,'0');tap(env,running.core,'Set value');env.advance(1550);
assert.equal(running.core.view().alerts_draft.pwm.threshold,70);
tap(env,running.core,'Save');env.advance(1750);assert.equal(running.core.view().config.alerts.pwm.threshold,70);
assert.ok(env.context.storage['sw-config.json'],'actual main persists explicit Save in Storage');
running.stop();const restarted=env.start();env.advance(1950);
assert.equal(restarted.core.view().config.alerts.pwm.threshold,70);assert.equal(restarted.core.view().config.alerts.pwm.enabled,true);
function begin(app){app.core.action('swipe',{direction:'down',from_top:true});app.core.action('alerts_begin');}
begin(restarted);restarted.core.action('alerts_update',{alert:'pwm',threshold:71});env.storageFailure('sw-config-stage.json');restarted.core.action('alerts_save');
assert.equal(restarted.core.view().config.alerts.pwm.threshold,70);assert.equal(restarted.core.view().alerts_draft.pwm.threshold,71);assert.match(restarted.core.view().persistence_error,/save failed/i);
env.storageFailure('sw-config.json',true);restarted.core.action('alerts_save');assert.equal(restarted.core.view().config.alerts.pwm.threshold,70);
restarted.stop();env.storageFailure(null);const recovered=env.start();assert.equal(recovered.core.view().config.alerts.pwm.threshold,70);assert.match(recovered.core.view().persistence_error,/Recovered previous good/);
for(const [alert,starts,stops] of [['lost',[.2],[.35]],['pwm',[.2,.5,.8],[.35,.65,.95]],['speed',[.2,.5],[.35,.65]],['battery',[.2],[.7]]]){
  const motor=environment(),app=motor.start();motor.advance(200);app.core.action('alert_test',{alert});motor.advance(1200);
  const events=Array.from(app.core.view().vibration.output.events);
  assert.deepEqual(events.filter(row=>row.phase==='start').map(row=>Math.round(row.at_s*100)/100),starts);
  assert.deepEqual(events.filter(row=>row.phase==='stop').map(row=>Math.round(row.at_s*100)/100),stops);
  assert.equal(motor.context.D16.state,0);app.stop();app.core.action('alert_test',{alert:'lost'});assert.equal(motor.context.D16.state,0,'stopped entry cannot restart motor output');
}
const frozen=environment(),frozenApp=frozen.start({clock:{now:()=>0}});frozen.advance(200);frozenApp.core.action('alert_test',{alert:'pwm'});frozen.advance(1000);
assert.equal(frozen.context.D16.state,0,'independent motor deadline stops output when behavior clock does not progress');
assert.equal(frozenApp.core.view().vibration.output.events.at(-1).source,'deadline');frozenApp.stop();
const first=environment(),firstApp=first.start();begin(firstApp);firstApp.core.action('alerts_update',{alert:'pwm',enabled:true,threshold:70});first.storageFailure('sw-config.json',true);firstApp.core.action('alerts_save');
assert.ok(first.context.storage['sw-config-backup.json'],'first interrupted activation has a validated previous default copy');
firstApp.stop();first.storageFailure(null);const firstRecovered=first.start();assert.equal(firstRecovered.core.view().config.alerts.pwm.enabled,false);assert.match(firstRecovered.core.view().persistence_error,/Recovered previous good/);
recovered.stop();delete env.context.storage['sw-config.json'];const absent=env.start();assert.equal(absent.core.view().config.alerts.pwm.threshold,70);assert.match(absent.core.view().persistence_error,/Recovered previous good/);
const decimal=environment(),decimalApp=decimal.start();decimal.advance(200);begin(decimalApp);tap(decimal,decimalApp.core,'Not set');
tap(decimal,decimalApp.core,'.');tap(decimal,decimalApp.core,'5');tap(decimal,decimalApp.core,'Set value');tap(decimal,decimalApp.core,'Disabled');tap(decimal,decimalApp.core,'Save');
assert.equal(decimalApp.core.view().config.alerts.pwm.threshold,.5);assert.equal(decimalApp.core.view().config.alerts.pwm.enabled,true);decimalApp.stop();
// A refused Save keeps the alert's title above its explanation, all above the Enabled control (y 52); the laptop
// Canvas draws the same lines (frontend/src/watch-screen.ts).
for(const [page,lines] of [[0,['High PWM','A threshold is required','to enable High PWM']],[1,['High speed','A threshold is required','to enable High speed']],
  [2,['Low wheel battery','A threshold is required','to enable Low wheel','battery']]]){
  const screen=environment(),app=screen.start();screen.advance(200);begin(app);
  for(let next=0;next<page;next++)tap(screen,app.core,'>');
  tap(screen,app.core,'Disabled');tap(screen,app.core,'Save');screen.advance(400);
  assert.match(app.core.view().validation_error,/threshold is required/);
  const heading=screen.context.graphics.ops.filter(op=>op.kind==='text'&&op.x===120&&op.y<52);
  assert.deepEqual(heading.map(op=>op.value),lines,`alert page ${page}`);
  heading.forEach((op,index)=>{assert.ok(op.y+op.size<=52&&op.width<=128,`${op.value} fits between the arrows`);if(index)assert.ok(op.y>=heading[index-1].y+heading[index-1].size,`${op.value} below the line before`);});
  app.stop();
}
// A refused Set value keeps the alert's name above "Invalid threshold" and the entry, all above the keys (y 52); the
// laptop Canvas draws the same lines (frontend/src/watch-screen.ts).
{
  const screen=environment(),app=screen.start();screen.advance(200);begin(app);
  tap(screen,app.core,'Not set');for(const key of '101')tap(screen,app.core,key);
  tap(screen,app.core,'Set value');screen.advance(400);
  assert.equal(app.core.view().screen,'threshold');assert.equal(app.core.view().validation_error,'Threshold outside supported range');
  const heading=screen.context.graphics.ops.filter(op=>op.kind==='text'&&op.x===120&&op.y<52);
  assert.deepEqual(heading.map(op=>op.value),['High PWM','Invalid threshold','101 %']);
  heading.forEach((op,index)=>{assert.ok(op.y+op.size<=52,`${op.value} above the keys`);if(index)assert.ok(op.y>=heading[index-1].y+heading[index-1].size,`${op.value} below the line before`);});
  tap(screen,app.core,'0');screen.advance(800);
  assert.deepEqual(screen.context.graphics.ops.filter(op=>op.kind==='text'&&op.x===120&&op.y<52).map(op=>op.value),['High PWM','1010 %'],'the next key clears the refusal');
  for(let count=0;count<4;count++)tap(screen,app.core,'Del');
  tap(screen,app.core,'.');tap(screen,app.core,'Set value');screen.advance(1200);
  assert.deepEqual(screen.context.graphics.ops.filter(op=>op.kind==='text'&&op.x===120&&op.y<52).map(op=>op.value),['High PWM','Enter a number','. %']);
  app.stop();
}
// One failing write to the motor pin, in a pulse's stop or at shutdown, still leaves the motor off.
{
  const env=environment(),pin=env.context.D16,write=pin.write.bind(pin);let failures=0;
  pin.write=value=>{if(!value&&failures){failures--;throw Error('pin fault');}write(value);};
  const app=env.start();env.advance(200);app.core.action('alert_test',{alert:'battery'});failures=1;env.advance(1200);
  assert.equal(pin.state,0,'a later stop switches the motor off');assert.equal(app.core.view().vibration.output_error,null,'no message once it is off');
  app.core.action('alert_test',{alert:'battery'});assert.equal(pin.state,1);failures=1;app.stop();
  assert.equal(pin.state,0,'shutdown switches the motor off');
  const written=[],motor=environment().require('sw-motor').create({write:value=>written.push(value),now:()=>0,
    timers:{setTimeout:()=>{throw Error('no timer');},clearTimeout:()=>{}}});
  assert.throws(()=>motor.output({phase:'start',duration_s:.5}),/no timer/);
  assert.deepEqual([written.at(-1),motor.view().active],[0,false],'no pulse without a deadline');assert.match(motor.view().error,/no timer/);
}
// Storage too full for a startup marker stops neither the app nor recovery.
for(const marker of ['sw-starting','sw-recovery']){
  const full=environment(),load=full.context.require,advertised=[];
  full.context.require=name=>{const module=load(name);return name!=='Storage'?module:
    {...module,write:(key,value)=>{if(key===marker)throw Error('storage full');module.write(key,value);}};};
  full.context.storage['sw-active.json']=JSON.stringify({main:'sw-main'});
  full.context.NRF.setAdvertising=(data,options)=>advertised.push(options.name);
  if(marker==='sw-recovery')full.context.BTN1.state=1;
  full.boot();
  if(marker==='sw-starting')assert.ok(full.context.global.ShermanWatch,'the app starts without the marker');
  else{assert.deepEqual(advertised,['Sherman-recovery']);assert.ok(full.context.graphics.ops.some(op=>op.value==='RECOVERY'),'the recovery screen is drawn');}
}
// Shutdown and recovery go on past what fails.
{
  const stuck=environment(),pin=stuck.context.D16,write=pin.write.bind(pin),app=stuck.start();stuck.advance(200);
  app.core.action('alert_test',{alert:'battery'});assert.equal(stuck.context.graphics.isOn,true);
  pin.write=value=>{if(!value)throw Error('pin fault');write(value);};
  assert.throws(()=>app.stop(),/pin fault/);
  assert.equal(stuck.context.graphics.isOn,false,'the display is off though the motor is not');
  const full=environment(),load=full.context.require;
  full.context.require=name=>{const module=load(name);return name!=='Storage'?module:
    {...module,write:(key,value)=>{if(key==='sw-restart')throw Error('storage full');module.write(key,value);}};};
  full.context.storage['sw-recovery']='hold';full.boot();full.advance(200);
  full.context.BTN1.state=1;full.advance(6000);
  assert.equal(full.context.resets,1,'a held button restarts the watch though its storage is full');
}
// A wheel's alerts are remembered from its connection: an attempt that never connects forgets nothing.
const swap=environment(),swapped=swap.start(),{core}=swapped;let at=0;
begin(swapped);core.action('alerts_update',{alert:'battery',enabled:true,threshold:60});core.action('alerts_save');
const attempt=wheel=>core.action('session_start',{wheel}).session;
const connect=wheel=>{
  core.action('connected',{session:attempt(wheel)});core.receive(core.view().session,frame({voltage:100}));swap.advance(at+=1000);
  return core.view().vibration.events.filter(row=>row.alert==='battery'&&row.phase==='start').length;
};
assert.equal(connect('A'),1);attempt('B');assert.equal(connect('A'),1);assert.equal(connect('B'),2);swapped.stop();
console.log('watch physical editor and actual active-high motor adapter: passed');
