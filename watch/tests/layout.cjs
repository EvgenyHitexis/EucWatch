// The watch's layout against the size table of docs/acceptance/watch-touch-layout.md, and the laptop's one difference.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {environment,plain,repoPath,target}=require('./harness.cjs');
const env=environment(),layout=env.require('sw-controls'),config=env.require('sw-configuration').defaults();
const table=fs.readFileSync(repoPath('docs/acceptance/watch-touch-layout.md'),'utf8').split('\n');
const base={awake:true,presets:config.presets,alerts_draft:config.alerts,alert_page:0,preset_draft:{pedal_sensitivity:30,pedal_dip_compensation:0,dip_included:true},preset_page:0};
const settings={...base,screen:'settings'},entry={...base,screen:'preset_editor',preset_input:{field:'name',letters:0},preset_keys:['A']};
const alerts={...base,screen:'alerts'},editor={...base,screen:'preset_editor',preset_page:1},dip={...editor,preset_page:3};
const size=rect=>(rect[2]-rect[0])+'×'+(rect[3]-rect[1]);
// A table row, which of its sizes, a screen, and the names of the targets that must have that size.
for(const [row,index,state,names] of [['Watch Settings rows',0,settings,'Connect wheel,Sleep screen,Vibration alerts,Presets'],
  ['Preset selection rows',0,{...base,screen:'preset_slots'},'1 Jump,2 Forest,3 Road,4 Drag'],['Preset field value',0,editor,'30'],
  ['Preset field value',1,dip,'0'],['Preset field value',2,dip,'Dip included'],['Save, Cancel and OK',0,editor,'Save,Cancel'],
  ['Save, Cancel and OK',0,entry,'OK,Cancel'],['Alert enable and Test vibration',0,alerts,'Disabled,Test vibration'],
  ['Alert threshold',0,alerts,'Not set'],['Alert threshold',1,alerts,'-'],['Alert threshold',2,alerts,'+'],['Numeric keypad keys',0,{...base,screen:'threshold'},'1,0,.,Del'],
  ['Name keypad keys',0,entry,'A'],['Name keypad keys',1,entry,'a/A,Space,Clear,Del,1/3']]){
  const documented=table.find(line=>line.startsWith('| '+row)).split('|')[2].match(/\d+×\d+/g)[index];
  for(const name of names.split(','))assert.equal(size(target(state,name).rect),documented,row+': '+name);
}
for(const state of [settings,{...base,screen:'presets',presets_menu:[{},{},{},{}]},{...base,screen:'preset_slots'},editor,dip,entry,alerts,{...base,screen:'threshold'}])
  assert.deepEqual(plain(layout.targets(state,{laptop:true})),plain(layout.targets(state).slice(state===settings?1:0)),'the laptop lacks only the Connect wheel row: '+state.screen);
console.log('watch target sizes match the documented table; the laptop lacks only Connect wheel: passed');
