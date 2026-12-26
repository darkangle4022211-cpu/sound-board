"""Apply the requested Sarah voice corrections and pitch-preserving faster speech."""
import pathlib,json,subprocess
root=pathlib.Path(__file__).resolve().parents[1]
source=root/'audio-source/sarah-fast-v2'
previous=source/'previous-library.json'
if not previous.exists():previous.write_text((root/'src/library.json').read_text())
clips=json.loads(previous.read_text())
output=root/'public/audio/sarah-fast-v2';output.mkdir(parents=True,exist_ok=True)
report=[]
for clip in clips:
 clip['text']=clip['text'].replace('Sam from BaseWork','Sarah from BaseWork')
 if clip['id']=='who':clip['tags']=clip['tags'].replace(' sam ',' sarah ')
 receipt=source/f'take-{clip["id"]}.json'
 if receipt.exists():
  take=json.loads(receipt.read_text())
  if take['result'].get('isError'):
   if take['result'].get('structuredContent',{}).get('error',{}).get('code')!='moderation_blocked':raise RuntimeError('Unresolved voice correction')
   clip.update(audio='',duration=0,unavailableReason='Sound blocked the corrected recording. Audio is unavailable.')
   report.append({'id':clip['id'],'status':'blocked'});continue
  resources=[c for c in take['result']['content'] if c.get('type')=='resource_link']
  master=next(c for c in resources if c.get('mimeType')=='audio/wav')
  state=next(c for c in resources if c.get('mimeType')=='application/octet-stream')
  for file in [master,state]:
   p=source/file['name'];assert p.exists() and p.stat().st_size==file['size']
  rows=take['args']['transcript'];first_duration=round(rows[1]['start']-rows[0]['start'],2)
  input_file=source/master['name']
  raw=source/(clip['id']+'-correction.wav')
  if not raw.exists():
   trim='silenceremove=start_periods=1:start_duration=0.012:start_threshold=-48dB:start_silence=0.08'
   subprocess.run(['ffmpeg','-v','error','-n','-t',str(first_duration),'-i',str(input_file),'-af',f'{trim},areverse,{trim},areverse','-ac','1','-ar','48000','-c:a','pcm_s16le',str(raw)],check=True)
  input_file=raw
 elif clip.get('unavailableReason'):
  report.append({'id':clip['id'],'status':'blocked'});continue
 else:
  input_file=root/'public'/(clip['audio'].lstrip('/').replace('.mp3','.wav'))
 assert input_file.exists(),clip['id']
 duration=float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','default=noprint_wrappers=1:nokey=1',str(input_file)],text=True))
 words=len(clip['text'].split())
 rate=1.0 if clip['id'] in ['no','yes'] else max(1.0,min(1.35,185*duration/(60*words)))
 wav=output/(clip['id']+'.wav');mp3=output/(clip['id']+'.mp3')
 if not wav.exists():subprocess.run(['ffmpeg','-v','error','-n','-i',str(input_file),'-af',f'atempo={rate:.6f},loudnorm=I=-18:TP=-2:LRA=8','-ac','1','-ar','48000','-c:a','pcm_s16le',str(wav)],check=True)
 if not mp3.exists():subprocess.run(['ffmpeg','-v','error','-n','-i',str(wav),'-ac','1','-ar','24000','-c:a','libmp3lame','-b:a','96k',str(mp3)],check=True)
 final=float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','default=noprint_wrappers=1:nokey=1',str(mp3)],text=True))
 clip.update(audio='/audio/sarah-fast-v2/'+clip['id']+'.mp3',duration=round(final,2))
 clip.pop('unavailableReason',None)
 report.append({'id':clip['id'],'status':'ready','rate':round(rate,3),'duration':round(final,2),'words_per_minute':round(words/final*60)})
(source/'prepared-library.json').write_text(json.dumps(clips,indent=2,ensure_ascii=False)+'\n')
(source/'speed-report.json').write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps({'ready':sum(r['status']=='ready' for r in report),'blocked':[r['id'] for r in report if r['status']=='blocked']}))
