import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,statSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const library=JSON.parse(readFileSync(new URL('../src/library.json',import.meta.url)));
test('BaseWork bank contains the requested scripts and quick replies',()=>{
 assert.equal(library.length,36);
 assert.equal(new Set(library.map(c=>c.id)).size,36);
 assert.equal(library.filter(c=>c.category==='Objections').length,11);
 for(const id of ['hello','no','yes','opening','who','why','location','number-source','disclosure','sales-call','trust','more-detail','current-site','not-interested','busy','existing-website','web-person','dont-need','social-media','referrals','expensive','think-about-it','email','bad-experience','pricing','monthly-fees','timeline','included','google','ownership','portfolio','payment','meeting','do-not-call','wrong-person','ready'])assert(library.some(c=>c.id===id),id);
 assert.equal(library.find(c=>c.id==='yes').text,'Yes.');
 assert.equal(library.find(c=>c.id==='no').text,'No.');
 assert.match(library.find(c=>c.id==='who').text,/Sarah from BaseWork/);
 assert.match(library.find(c=>c.id==='opening').text,/free 15-minute online meeting/);
 assert.match(library.find(c=>c.id==='disclosure').text,/AI-generated voice/);
 assert.doesNotMatch(library.find(c=>c.id==='disclosure').text,/I'm a real person/);
 assert.match(library.find(c=>c.id==='do-not-call').text,/remove your number.*Goodbye/);
 for(const clip of library)assert.doesNotMatch(clip.text,/\[[^\]]+\]/,`${clip.id}: unfilled template`);
});
test('playable responses have complete, decodable audio from the new female bank',()=>{
 const ready=library.filter(c=>!c.unavailableReason);
 assert.equal(ready.length,36);
 assert.deepEqual(library.filter(c=>c.unavailableReason).map(c=>c.id).sort(),[]);
 for(const clip of library){
  if(clip.unavailableReason){assert.equal(clip.audio,'');assert.equal(clip.duration,0);continue;}
  assert(clip.audio.startsWith('/audio/sarah-complete-v3/'));
  const file=fileURLToPath(new URL(`../public${clip.audio}`,import.meta.url));
  assert(statSync(file).size>1000,clip.id);
  const duration=Number(execFileSync('ffprobe',['-v','error','-show_entries','format=duration','-of','default=noprint_wrappers=1:nokey=1',file],{encoding:'utf8'}));
  assert(duration>0.15&&duration<18,`${clip.id}: ${duration}`);
  assert(Math.abs(duration-clip.duration)<0.1,`${clip.id}: duration metadata`);
  execFileSync('ffmpeg',['-v','error','-i',file,'-f','null','-'],{stdio:'pipe'});
 }
 const voice=JSON.parse(readFileSync(new URL('../public/audio/sarah-complete-v3/voice.json',import.meta.url)));
 assert.equal(voice.speaker,'Sarah');assert.equal(voice.company,'BaseWork');assert.equal(voice.gender,'female');assert.equal(voice.recordedClips,36);assert.equal(voice.model,'@cf/deepgram/aura-2-en');assert.equal(voice.voice,'thalia');assert.deepEqual(voice.unavailableClips,[]);
});
