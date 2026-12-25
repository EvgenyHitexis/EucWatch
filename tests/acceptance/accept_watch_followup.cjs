// Acceptance tests of feature #110 on the watch. `node accept_watch_followup.cjs AC1` runs one criterion, --list prints their names.
const assert=require('node:assert/strict'),path=require('node:path');
const {environment,flush,tap,plain}=require(path.join(__dirname,'../../watch/tests/harness.cjs'));

// A watch booted through its recovery start.
function boot(){const env=environment();env.context.storage['sw-active.json']='{"main":"sw-main"}';env.boot();return env;}
const clock=env=>Math.round(env.context.getTime()*1000);
const wait=(env,ms)=>env.advance(clock(env)+ms);
const view=env=>plain(env.context.global.ShermanWatch.core.view());
const screen=env=>env.context.graphics.ops.filter(op=>op.kind==='text').map(op=>op.value).join(' ');
// The side button, told to whatever watches it.
function press(env,down){
  env.context.BTN1.state=down?1:0;
  for(const {pin,callback,options} of [...env.watches.values()])if(pin===env.context.BTN1&&options.edge!==(down?'falling':'rising'))callback({state:down});
}
// The button press 20 ms after a whole second started the 2 s "Horn unavailable" message. The input arrives just as that
// message ends, so the watch has to draw before anything else, and that draw throws, once.
function asDrawFails(env,input){
  wait(env,1990);
  const graphics=env.context.graphics,clear=graphics.clear;let failed=false;
  graphics.clear=function(){graphics.clear=clear;failed=true;throw Error('Controlled draw failure');};
  env.setTime(clock(env)+20);input();wait(env,500);
  assert.ok(failed,'the draw failed');
}
function pressed(){const env=boot();wait(env,1020);press(env,true);return env;}

const tests={
  AC1(){
    const swiped=pressed();press(swiped,false);
    asDrawFails(swiped,()=>swiped.touch(3,120,120));
    assert.equal(view(swiped).screen,'presets','the swipe is applied');
    const held=pressed();press(held,false);
    asDrawFails(held,()=>press(held,true));
    assert.equal(view(held).button.down,true,'the press is applied');
    const released=pressed();
    asDrawFails(released,()=>press(released,false));
    assert.equal(view(released).button.down,false,'the release is applied');
    wait(released,30000);
    assert.deepEqual([view(released).recovery,released.context.resets],[false,0],'no recovery 30 s later');
  },
  async AC2(){
    const env=boot(),choose=name=>{tap(env,env.context.global.ShermanWatch.core,name);wait(env,300);};
    const settings=()=>{env.touch(0,120,10);env.touch(1,120,110);wait(env,300);};
    env.context.NRF.connect=()=>new Promise(()=>{});
    wait(env,300);settings();choose('Connect wheel');choose('Sherman L');await flush(50);
    wait(env,5000);assert.equal(view(env).link_state,'connecting','the attempt still hangs after 5 s');settings();choose('Disconnect wheel');await flush(50);
    choose('Connect wheel');await flush(50);
    assert.equal(view(env).link_state,'stuck');
    assert.match(screen(env),/restart the watch/i);
  },
};

const wanted=process.argv[2];
if(wanted==='--list')console.log(Object.keys(tests).join('\n'));
else (async()=>{
  assert.ok(!wanted||Object.hasOwn(tests,wanted),'unknown criterion '+wanted);
  for(const name of wanted?[wanted]:Object.keys(tests)){
    const hung=()=>{console.error(name+': FAILED\nit never finished');process.exitCode=1;};try{process.once('exit',hung);await tests[name]();console.log(name+': passed');}
    catch(error){console.error(name+': FAILED\n'+error.stack);process.exitCode=1;}process.off('exit',hung);
  }
})();
