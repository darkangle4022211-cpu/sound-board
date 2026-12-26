"""Export individual, consistently voiced Sound takes without changing pitch."""
import pathlib,json,subprocess,re,math
root=pathlib.Path(__file__).resolve().parents[1]
source=root/'audio-source/voice-v2'
clips=json.loads((root/'src/library.json').read_text())
resources=[]
for index in source.glob('batch-*-index.json'):resources+=json.loads(index.read_text())
wavs={row['id']:row for row in resources if row['mimeType']=='audio/wav'}
output=root/'public/audio/voice-v2';output.mkdir(parents=True,exist_ok=True)
# Standardized loudness, low rumble removal, and shorter excess pauses.
# No pitch shifts, synthetic reverb, or time-stretched batch segments.
filters='highpass=f=65,loudnorm=I=-18:TP=-2:LRA=8,silenceremove=start_periods=1:start_duration=0.015:start_threshold=-48dB:start_silence=0.08:stop_periods=-1:stop_duration=0.65:stop_threshold=-48dB:stop_silence=0.22'
report=[]
for clip in clips:
    row=wavs.get(clip['id']);original=source/row['name'] if row else None
    if not original or not original.exists() or original.stat().st_size!=row['size']:
        print(clip['id']+': download pending',flush=True);continue
    out=output/(clip['id']+'.mp3')
    if not out.exists():
        subprocess.run(['ffmpeg','-v','error','-n','-i',str(original),'-af',filters,'-ac','1','-ar','24000','-codec:a','libmp3lame','-b:a','96k',str(out)],check=True)
    duration=float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','default=noprint_wrappers=1:nokey=1',str(out)],text=True))
    detection=subprocess.run(['ffmpeg','-hide_banner','-i',str(out),'-af','silencedetect=noise=-48dB:d=0.75,volumedetect','-f','null','-'],capture_output=True,text=True,check=True).stderr
    mean=float(re.search(r'mean_volume: ([\-\d.]+)',detection).group(1))
    pauses=[float(v) for v in re.findall(r'silence_duration: ([\d.]+)',detection)]
    if duration<2.5 or mean<-35 or max(pauses,default=0)>1.3:
        raise RuntimeError(f"Voice take needs review: {clip['id']}, {duration:.2f}s, {mean:.1f}dB, pauses={pauses}")
    report.append({'id':clip['id'],'duration':round(duration,2),'mean_db':mean,'longest_silence':round(max(pauses,default=0),2),'source':row['name']})
    print(f"{clip['id']}: {duration:.2f}s, {mean:.1f}dB",flush=True)
(source/'quality-report.json').write_text(json.dumps(report,indent=2)+'\n')
if len(report)==len(clips):
    by_id={r['id']:r for r in report}
    for clip in clips:
        clip['audio']='/audio/voice-v2/'+clip['id']+'.mp3'
        clip['duration']=by_id[clip['id']]['duration']
    (root/'src/library.json').write_text(json.dumps(clips,indent=2,ensure_ascii=False)+'\n')
    (root/'public/audio/voice-v2/voice.json').write_text(json.dumps({'voice':'English operator','voice_id':'voice_vc_e73ffe29789c_894ca2bd14c74cb9a164a73fe0f5aa34','generation_seed':52831,'target_words_per_minute':165,'clips':len(clips),'delivery':'Individual connected responses; uniform loudness; excess pauses shortened; pitch preserved.'},indent=2)+'\n')
    print('All 43 replacements ready. Library switched atomically.',flush=True)
else:print(f'{len(report)}/{len(clips)} exported. Library not switched yet.',flush=True)
