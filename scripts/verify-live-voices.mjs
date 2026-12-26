import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
const base = 'https://relay-soundboard.relay-soundboard.workers.dev';
const common = ['--no-sandbox','--disable-quic','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--autoplay-policy=no-user-gesture-required','--host-resolver-rules=MAP relay-soundboard.relay-soundboard.workers.dev 104.21.5.132'];
const launch = file => chromium.launch({executablePath:'/opt/google/chrome/chrome',headless:true,args:[...common,`--use-file-for-fake-audio-capture=${file}`]});
const operatorBrowser = await launch('/tmp/relay-operator-voice.wav');
const customerBrowser = await launch('/tmp/relay-customer-voice.wav');
const operator = await operatorBrowser.newContext({permissions:['microphone'],viewport:{width:1440,height:1000}});
const customer = await customerBrowser.newContext({permissions:['microphone'],viewport:{width:1100,height:1000}});
for(const context of [operator,customer]) await context.addInitScript(()=>window.addEventListener('relay:remote-stream',event=>{window.__remoteStream=event.detail.stream;}));
const op = await operator.newPage(), guest = await customer.newPage();
const report = {method:'Two independent Chrome instances, prerecorded spoken microphone input, live HTTPS site',checks:{}};
let roomId='';
const connected = async () => {
 await op.waitForFunction(()=>document.querySelector('.status-pill')?.textContent==='Connected',null,{timeout:60000});
 await guest.waitForFunction(()=>document.querySelector('.guest-status')?.textContent==='Connected',null,{timeout:60000});
};
const level = (page,duration=3000) => page.evaluate(async duration=>{
 const ctx=new AudioContext();await ctx.resume();
 const source=ctx.createMediaStreamSource(window.__remoteStream), analyser=ctx.createAnalyser();analyser.fftSize=2048;source.connect(analyser);
 const data=new Float32Array(2048);let peak=0;const deadline=Date.now()+duration;
 while(Date.now()<deadline){analyser.getFloatTimeDomainData(data);let sum=0;for(const sample of data)sum+=sample*sample;peak=Math.max(peak,Math.sqrt(sum/data.length));await new Promise(r=>setTimeout(r,30));}
 source.disconnect();await ctx.close();return peak;
},duration);
const recordStart = page => page.evaluate(()=>{
 const recorder=new MediaRecorder(window.__remoteStream);const chunks=[];
 recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data);};
 window.__capture={recorder,chunks};recorder.start();
});
const recordEnd = async (page,path) => {
 const bytes=await page.evaluate(()=>new Promise(resolve=>{
  const {recorder,chunks}=window.__capture;
  recorder.onstop=async()=>resolve(Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer())));recorder.stop();
 }));await writeFile(path,Buffer.from(bytes));
};
try {
 await op.goto(`${base}/?build=live-voice-check`);
 await op.getByRole('button',{name:'New test call',exact:true}).waitFor({state:'visible'});
 await op.waitForFunction(()=>![...document.querySelectorAll('button')].find(button=>button.textContent?.includes('New test call'))?.disabled);
 await op.getByRole('button',{name:'New test call',exact:true}).click();
 await op.getByLabel('Your name').fill('Recovery Operator');
 await op.getByLabel('Email address').fill(`recovery-${Date.now()}@example.com`);
 await op.getByLabel('Password',{exact:true}).fill('test-secure-password-2026');
 await op.getByRole('button',{name:'Create account',exact:true}).click();
 await op.getByText('Recovery Operator',{exact:true}).waitFor();
 await op.getByRole('button',{name:'New test call',exact:true}).click();
 await op.getByLabel('Call name').fill('Two-browser spoken audio verification');
 await op.getByRole('button',{name:'Create room & get invitation'}).click();
 await op.getByLabel('Customer invitation link').waitFor();
 const invite=await op.getByLabel('Customer invitation link').inputValue();
 roomId=new URL(invite).pathname.split('/').pop();report.roomCode=roomId.slice(0,8).toUpperCase();
 await guest.goto(invite);
 await guest.getByRole('button',{name:'Join call',exact:true}).click();
 await connected();console.log('Both independent browser instances connected.');
 assert.equal(await op.getByLabel('Room connection mode').innerText(),'HTTPS room link');
 assert.equal(await guest.getByLabel('Room connection mode').innerText(),'HTTPS room link');
 await mkdir('tests/verification',{recursive:true});
 await recordStart(op);
 report.checks.customerSpeechAtOperator=await level(op,7000);
 await recordEnd(op,'tests/verification/customer-heard-by-operator.webm');
 assert(report.checks.customerSpeechAtOperator>0.005,'Customer spoken audio did not arrive at operator');
 console.log('Customer spoken audio reached operator.');
 await guest.getByRole('button',{name:'Mute microphone',exact:true}).click();
 await op.getByRole('button',{name:'Mic off',exact:true}).click();
 report.checks.operatorSpeechAtCustomer=await level(guest,7000);
 assert(report.checks.operatorSpeechAtCustomer>0.005,'Operator microphone speech did not arrive at customer');
 await op.getByRole('button',{name:'Mic on',exact:true}).click();
 await op.getByRole('switch',{name:'Local monitor',exact:true}).click();
 await recordStart(guest);
 await op.getByRole('button',{name:'Send Website meeting pitch',exact:true}).click();
 await op.locator('[data-clip-id="opening"] .pad-trigger[aria-pressed="true"]').waitFor({timeout:45000});
 report.checks.soundboardAtCustomer=await level(guest,3500);
 await recordEnd(guest,'tests/verification/soundboard-heard-by-customer.webm');
 assert(report.checks.soundboardAtCustomer>0.005,'Soundboard voice did not reach customer');
 await op.getByRole('button',{name:'Stop audio immediately',exact:true}).click();
 await guest.waitForTimeout(600);
 report.checks.customerAfterStop=await level(guest,1500);
 assert(report.checks.customerAfterStop<0.001,'Stop did not silence the soundboard');
 await guest.getByRole('button',{name:'Unmute microphone',exact:true}).click();
 report.checks.customerStillHeardAfterStop=await level(op,5000);
 assert(report.checks.customerStillHeardAfterStop>0.005,'Stop interrupted customer microphone');
 await op.screenshot({path:'tests/verification/operator-connected.png',fullPage:true,mask:[op.getByLabel('Customer invitation link')]});
 await guest.screenshot({path:'tests/verification/customer-connected.png',fullPage:true});
 await guest.getByRole('button',{name:'Leave call',exact:true}).click();
 await guest.getByRole('button',{name:'Rejoin call',exact:true}).click();
 await connected();report.checks.customerRejoin=true;
 report.checks.speechAfterRejoin=await level(op,5000);
 assert(report.checks.speechAfterRejoin>0.005,'Speech failed after rejoin');
 await op.getByRole('button',{name:'End call',exact:true}).click();
 await guest.waitForFunction(()=>document.querySelector('.guest-status')?.textContent==='Call ended',null,{timeout:45000});
 report.checks.endCall=true;report.passed=true;
 await writeFile('tests/verification/live-voice-report.json',JSON.stringify(report,null,2));
 console.log(JSON.stringify(report));
} finally {
 if(roomId)await operator.request.delete(`${base}/api/rooms/${roomId}`).catch(()=>{});
 await operatorBrowser.close();await customerBrowser.close();
}
