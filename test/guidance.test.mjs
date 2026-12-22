import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { StudioTutorials, TUTORIAL_SONGS } from '../public/tutorials.js';
import { fresh, uid } from '../song-editor/public/song.js';
import { pack, unpack } from '../song-editor/public/storage.js';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

test('clipboard denial offers a text fallback, and Send Prompt submits the example',async t=>{
  const callbacks = new Map(), feedback=[], sent=[];
  const body = {
    querySelectorAll:()=>[],
    querySelector:id=>({addEventListener(type,fn){callbacks.set(id,fn);}}),
  };
  const panel = { querySelector:id=>id==='#tutorial-body'?body:null };
  const old=Object.getOwnPropertyDescriptor(globalThis,'navigator');
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{
    clipboard:{async writeText(){throw Error('unavailable');}},
  }});
  t.after(()=>old?Object.defineProperty(globalThis,'navigator',old):delete globalThis.navigator);
  const ui=new StudioTutorials(panel,{onFeedback:s=>feedback.push(s),onSendPrompt:p=>sent.push(p)});
  ui.render();
  assert.match(body.innerHTML,/Send Prompt/);
  assert.match(body.innerHTML,/Hum captures pitch only/);
  ui.selectSong(TUTORIAL_SONGS[0].id);
  await callbacks.get('#tut-copy-btn')();
  assert.deepEqual(feedback,['Copy unavailable. Click Send Prompt or type the text in the studio.']);
  assert.deepEqual(sent,[]);
  await callbacks.get('#tut-send-btn')();
  assert.deepEqual(sent,[TUTORIAL_SONGS[0].steps[0].prompt]);
});

test('studio, editor and tutorials do not suggest dictation or push-to-talk',()=>{
  const stale=/read (?:it|this|the prompt) aloud|try saying|say or click|hold (?:the )?space|push.to.talk|space to (?:speak|talk)|speak (?:your|a|the)|voice.controlled|listening for commands|spoken prompts?|click (?:the )?mic to/i;
  for(const root of ['../public/','../song-editor/public/']){
    for(const f of readdirSync(new URL(root,import.meta.url)).filter(f=>/\.(js|html|css)$/.test(f)))
      assert.ok(!stale.test(read(root+f)), f);
  }
  const studio=read('../public/index.html');
  assert.match(studio,/Click a prompt or type your own/);
  assert.match(studio,/Spoken commands and generated singing are unavailable/);
  assert.match(studio,/Hum maps pitches to notes/);
  assert.doesNotMatch(studio,/id="btn-mic"/);
});
test('editor discloses and preserves complete synthetic bytes and filename despite mute and trim',async()=>{
  const song=fresh(), id=uid();
  song.tracks.push({id,name:'Excerpt',file:'full-original.wav',audio:true,start:0,offset:1,
    length:1,duration:3,muted:true,gain:1,solo:false});
  const data=Uint8Array.of(1,2,3,4,5,6);
  const saved=await unpack(pack(song,new Map([[id,{blob:new Blob([data])}]])));
  assert.equal(saved.song.tracks.at(-1).file,'full-original.wav');
  assert.deepEqual(new Uint8Array(await saved.assets.get(id).blob.arrayBuffer()),data);
  assert.match(read('../song-editor/public/index.html'),/original filenames and complete audio files, including muted tracks and trimmed-out material/);
});
