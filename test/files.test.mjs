import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { StudioSession } from '../server/session.mjs';
import { attachClients } from '../server/clients.mjs';
import { serveProjectFile } from '../server/projectFiles.mjs';
import { bindExportMenu } from '../public/exportMenu.js';
import { createZipArchive, downloadStudioFile } from '../public/wavExporter.js';
import { createZipArchive as editorZip } from '../song-editor/public/encode.js';
import { listStarterPresets } from '../server/presets.mjs';
import { compose, initialSound } from '../server/composer.mjs';

// Exercise the actual server adapters with in-memory requests. Never bind a port.
async function request(session, path, { method = 'POST', menu = true, chunks = [] } = {}) {
  const req = { method, headers: menu ? { 'x-soundflight-export': 'menu' } : {},
    async *[Symbol.asyncIterator]() { yield* chunks; } };
  const res = {
    writeHead(status, headers) { this.status = status; this.headers = headers; return this; },
    end(data) { this.data = data; },
  };
  await serveProjectFile(req, res, new URL(path, 'http://127.0.0.1'), session);
  return res;
}
function tabs() {
  const session = new StudioSession();
  const wss = new EventEmitter();
  wss.clients = new Set();
  attachClients(wss, session);
  function connect() {
    const ws = Object.assign(new EventEmitter(), {
      readyState: 1, messages: [],
      send(data) { this.messages.push(JSON.parse(data)); },
      submit(data) { this.emit('message', JSON.stringify(data)); },
    });
    wss.clients.add(ws);
    wss.emit('connection', ws);
    assert.equal(ws.messages.shift().type, 'state');
    return ws;
  }
  return { session, a: connect(), b: connect(), connect };
}
test('obsolete export calls and errors stay private across three tabs', () => {
  const { session, a, b, connect } = tabs();
  const c = connect();
  for (const args of [{format:'wav'},{format:'all'},{format:'unknown'},null]) {
    a.submit({type:'direct_tool',tool:'session_export',args});
    assert.deepEqual(a.messages.splice(0).map(m => m.type),['error']);
  }
  a.emit('message','bad JSON');
  b.submit({type:'export_request', data:{format:'all'}});
  session.emit('export_request', {format:'midi'});
  assert.deepEqual([a.messages,b.messages,c.messages],[[],[],[]]);
  assert.deepEqual(session.streamLog,[]);
  b.submit({type:'direct_tool',tool:'session_control',args:{bpm:104}});
  for (const socket of [a,b,c]) assert.ok(socket.messages.some(m => m.type === 'state' && m.data.bpm === 104));
});
test('broken or closed sender cannot redirect a failed export or leak it into reconnect state', () => {
  const { a,b,connect } = tabs();
  a.send = () => { throw Error('disconnected'); };
  for (const readyState of [1,3]) {
    a.readyState = readyState;
    a.submit({type:'direct_tool',tool:'session_export',args:{format:'stems'}});
    a.submit({type:'direct_tool',tool:'unsupported'});
  }
  assert.deepEqual(b.messages,[]);
  const c = connect();
  b.submit({type:'direct_tool',tool:'session_control',args:{bpm:112}});
  assert.ok(c.messages.some(m=>m.type === 'state'));
  assert.ok(!JSON.stringify(c.messages).includes('session.export'));
});
function tab(perform) {
  const menu = {ownerDocument:{hidden:false},addEventListener(type,fn){ assert.equal(type,'change');this.change=fn; }};
  bindExportMenu(menu, perform);
  menu.choose = (action, trusted = true) => { menu.value=action; return menu.change({isTrusted:trusted}); };
  return menu;
}
test('only a trusted visible menu action renders in its own tab, even during failure and retry', async () => {
  const calls = [];
  let finish;
  const a = tab(async action => {
    calls.push('a '+action);
    if (action==='wav') throw Error('render failed');
    if (action==='stems') await new Promise(resolve=>finish=resolve);
  });
  const b = tab(action => calls.push('b '+action));
  a.ownerDocument.hidden=true;
  await a.choose('midi');
  a.ownerDocument.hidden=false;
  await b.choose('midi',false);
  await b.choose('all');
  assert.deepEqual(calls,[]);
  await assert.rejects(a.choose('wav'), /render failed/);
  assert.equal(a.disabled,false);
  const pending = a.choose('stems');
  await a.choose('wav');
  assert.deepEqual(calls,['a wav','a stems']);
  await b.choose('midi');
  finish();
  await pending;
  await a.choose('save_json');
  assert.deepEqual(calls,['a wav','a stems','b midi','a save_json']);
  const app = readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
  assert.doesNotMatch(app,/export_request|session_export/);
  assert.equal(app.match(/handleExportAction/g).length,2);
});
test('MIDI and JSON succeed only on explicit POST, without client messages', async () => {
  const {session,a,b} = tabs();
  for (const path of ['/api/export/midi','/api/session/export']) {
    assert.equal((await request(session,path,{method:'GET'})).status,405);
    assert.equal((await request(session,path,{menu:false})).status,403);
    const r = await request(session,path);
    assert.equal(r.status,200);
    if (path.endsWith('midi')) assert.equal(r.data.subarray(0,4).toString(),'MThd');
    else assert.equal(JSON.parse(r.data).format,'helium-studio-project');
  }
  assert.equal((await request(session,'/api/export/midi?loops=9')).status,400);
  assert.deepEqual([a.messages,b.messages],[[],[]]);
});
test('failed responses and empty files do not initiate downloads',async t=>{
  for (const mode of ['offline','rejected','empty']) {
    const mock = t.mock.method(globalThis,'fetch',async (url,opts)=>{
      assert.equal(opts.method,'POST');
      assert.equal(opts.headers['X-Soundflight-Export'],'menu');
      if(mode==='offline') throw Error('offline');
      return new Response('',{status:mode==='empty'?200:403});
    });
    await assert.rejects(downloadStudioFile('midi'),/offline|could not export|empty/);
    mock.mock.restore();
  }
});
for (const [kind,zip] of [['studio',createZipArchive],['editor',editorZip]]) {
  test(kind+' ZIP entries are flat, unique, bounded WAV names in both headers',async()=>{
    const files = ['Keys.wav','keys.wav','part/one.wav','part\\one.wav','CON.wav','...wav','a:b.wav',
      'A'.repeat(120)+'.wav','A'.repeat(120)+'.wav','a\u0000b.wav','é.wav','part／one.wav']
      .map(name=>({name,data:Uint8Array.of(7)}));
    const result = zip(files);
    const bytes = Buffer.from(result instanceof Blob ? await result.arrayBuffer() : result);
    const local=[],central=[];
    let p=0;
    for(const _ of files){
      assert.equal(bytes.readUInt32LE(p),0x04034b50);
      const n=bytes.readUInt16LE(p+26);
      local.push(bytes.toString('utf8',p+30,p+30+n));
      p+=30+n+bytes.readUInt32LE(p+18);
    }
    for(const _ of files){
      assert.equal(bytes.readUInt32LE(p),0x02014b50);
      const n=bytes.readUInt16LE(p+28);
      central.push(bytes.toString('utf8',p+46,p+46+n));p+=46+n;
    }
    assert.deepEqual(local,central);
    assert.equal(new Set(local.map(s=>s.toLowerCase())).size,files.length);
    assert.equal(local[0],'Keys.wav');
    for(const name of local){
      assert.match(name,/^[a-z0-9_-]{1,92}\.wav$/i);
      assert.doesNotMatch(name,/^(con|prn|aux|nul|com\d|lpt\d)\./i);
    }
  });
}
test('all starter presets, clean mix, vocals, arrangement and take bank round trip',async()=>{
  for(const {id} of listStarterPresets()){
    const source=new StudioSession();
    source.loadPreset(id);
    source.saveTake({name:'Original'});
    source.registerVocalTake({bars:4});
    source.cleanMix();
    source.setArrangement({sequence:['Intro','Chorus','Chorus']});
    source.saveTake({name:'Mixed'});
    const restored=new StudioSession();
    const payload=JSON.parse(JSON.stringify(source.exportProjectJson()));
    assert.equal(restored.importProjectJson(payload).ok,true,id);
    assert.deepEqual(restored.captureMusicalState(),payload.musicalState);
    assert.equal(restored.restoreTake({name:'Original'}).ok,true);
    assert.deepEqual(restored.captureMusicalState(),payload.takes[0].state);
  }
  const s = new StudioSession();
  await compose(s,{transcript:initialSound});
  await compose(s,{transcript:'only warm pads, deep bass, lead and 909 drums at 108 BPM'});
  assert.ok(new StudioSession().importProjectJson(s.exportProjectJson()).ok);
});
function simple(){
  return {musicalState:{bpm:50,bars:1,tracks:{Keys:{name:'Keys',role:'harmony',inst:'organ',
    midiChannel:1,gain:0,pan:-1,notes:[{midi:0,startBeat:0,durationBeats:0.125,velocity:0}]}}}};
}
test('numeric, count and text lower/upper limits and compact v1 projects',()=>{
  const p=simple();
  const valid=()=>new StudioSession().importProjectJson(p).ok;
  assert.ok(valid());
  const m=p.musicalState,k=m.tracks.Keys;
  m.bpm=200;m.bars=16;
  Object.assign(k,{gain:1.2,pan:1,midiChannel:16});
  k.notes=Array.from({length:2048},()=>({midi:127,startBeat:63.99,durationBeats:64,velocity:1}));
  assert.ok(valid());
  k.notes.push(k.notes[0]);assert.equal(valid(),false);
  k.notes=[];
  for(let i=1;i<32;i++)m.tracks['part'+i]={...k,name:'part'+i};
  assert.ok(valid());
  m.tracks.extra={...k,name:'extra'};assert.equal(valid(),false);
  p.musicalState={tracks:{}};
  p.takes=Array.from({length:32},(_,i)=>({name:'T'.repeat(94)+String(i).padStart(2,'0'),state:{tracks:{}}}));
  assert.ok(valid());
  p.takes.push({name:'extra',state:{tracks:{}}});assert.equal(valid(),false);
});
test('rejected nested fields leave state, takes, history, events and counters untouched',()=>{
  const s=new StudioSession();
  s.loadPreset('french-house');s.saveTake({name:'Keep'});s.sessionControl({bpm:111});s.undo();
  const snapshot=()=>structuredClone([s.state,s.takes,s.undoStack,s.redoStack,s.streamLog,s.nextSnapshotId,s.nextEventId]);
  const before=snapshot();
  let emissions=0;
  for(const channel of ['state','stream','stream_update'])s.on(channel,()=>emissions++);
  const mutations=[
    m=>m.bpm=49,m=>m.bpm=201,m=>m.bpm=100.1,m=>m.bpm=Infinity,m=>m.bpm='80',
    m=>m.bars=1.5,m=>m.bars=0,m=>m.bars=17,m=>m.humanize=NaN,m=>m.swing=0.76,
    m=>m.style='unknown',m=>m.tracks=null,m=>m.window={},m=>m.session='a'.repeat(97),
    m=>m.visuals={palette:'bogus'},m=>m.visuals={tunnelSpeed:3.1},m=>m.visuals={showSlabs:1},
    m=>m.visuals={extra:0},m=>m.progression=[{chord:3,bars:1}],m=>m.progression=[{chord:'C',bars:17}],
    m=>m.arrangement=['missing'],m=>m.arrangementIndex=0,m=>m.sections={A:{name:'B',bars:1,progression:[]}},
    m=>m.sections={A:{name:'A',bars:1,progression:[],mutedTracks:[null]}},
    m=>m.tracks.Keys.name='different',m=>m.tracks.Keys.role='other',m=>delete m.tracks.Keys.inst,
    m=>m.tracks.Keys.gain=2,m=>m.tracks.Keys.midiChannel=17,m=>m.tracks.Keys.fx={reverb:2},
    m=>m.tracks.Keys.fx={eqHigh:13},m=>m.tracks.Keys.vocalMeta={bars:999},
    m=>m.tracks.Keys.muted='false',m=>m.tracks.Keys.notes=[null],
    m=>m.tracks.Keys.notes[0].midi=128,m=>m.tracks.Keys.notes[0].midi=-1,
    m=>m.tracks.Keys.notes[0].startBeat=4,m=>m.tracks.Keys.notes[0].durationBeats=0,
    m=>m.tracks.Keys.notes[0].velocity=1.1,m=>m.tracks.Keys.notes[0].hz=Infinity,
    m=>m.tracks.Keys.notes[0].unsupported={},m=>m.extra=true,
  ];
  for (const name of ['part/one','part\\one','bad"name','name\n','__proto__','constructor','prototype']){
    mutations.push(m=>m.tracks=Object.fromEntries([[name,{...m.tracks.Keys,name}]]));
  }
  for (const change of mutations) {
    for (const nested of [false,true]){
      const p=simple();
      const target=nested?simple().musicalState:p.musicalState;
      if(nested)p.takes=[{name:'Nested',state:target}];
      change(target);
      assert.equal(s.importProjectJson(p).ok,false,String(change));
    }
  }
  assert.equal(emissions,0);
  assert.deepEqual(snapshot(),before);
});
test('byte cap, malformed UTF-8, JSON and interrupted reads fail before commit',async()=>{
  const s=new StudioSession(),path='/api/session/import';
  const initial=s.captureMusicalState();
  const limit=4*1024*1024;
  for(const [body,status] of [[Buffer.from('{'),400],[Buffer.from([255]),400],[Buffer.alloc(limit+1),413]]){
    assert.equal((await request(s,path,{chunks:[body]})).status,status);
  }
  function* interrupted(){yield Buffer.from('{');throw Error('aborted');}
  assert.equal((await request(s,path,{chunks:interrupted()})).status,400);
  assert.deepEqual(s.captureMusicalState(),initial);
  const exact=Buffer.from(JSON.stringify(simple()).padEnd(limit));
  assert.equal((await request(s,path,{chunks:[exact.subarray(0,100),exact.subarray(100)]})).status,200);
  assert.equal(s.state.bpm,50);
});
test('the selected tab alone receives the successful MIDI or project response',async t=>{
  const {session,a,b}=tabs();
  const outputs=[[],[]];
  let current;
  const prior=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'document',{configurable:true,value:{
    body:{appendChild(){}},
    createElement(){return {remove(){},click(){outputs[current].push(this.download);}};},
  }});
  t.after(()=>prior?Object.defineProperty(globalThis,'document',prior):delete globalThis.document);
  t.mock.method(globalThis,'setTimeout',fn=>fn());
  t.mock.method(globalThis,'fetch',async(path,opts)=>{
    const result=await request(session,path,{method:opts.method,menu:opts.headers['X-Soundflight-Export']==='menu'});
    return new Response(result.data,{status:result.status,headers:result.headers});
  });
  const menus=outputs.map((_,i)=>tab(async action=>{current=i;await downloadStudioFile(action);}));
  await menus[0].choose('midi');
  assert.match(outputs[0][0],/\.mid$/);
  assert.equal(outputs[1].length,0);
  await menus[1].choose('save_json');
  assert.match(outputs[1][0],/\.helium\.json$/);
  assert.equal(outputs[0].length,1);
  assert.deepEqual([a.messages,b.messages],[[],[]]);
});
