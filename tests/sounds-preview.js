let context, player;
const volume=document.querySelector('#volume');
volume.addEventListener('input',()=>{player?.stop();document.querySelector('#level').textContent=volume.value+'%';});
for(const cue of ClickFlowSoundSynth.cues) {
  const button=document.createElement('button');button.textContent=cue;
  button.addEventListener('click',async()=>{
    try{context ||= new AudioContext();player ||= ClickFlowSoundSynth.create(context);await context.resume();player.play(cue,Number(volume.value)/100);document.querySelector('#status').textContent='Playing '+cue;}
    catch{document.querySelector('#status').textContent='Audio playback is unavailable.';}
  });document.querySelector('#cues').append(button);
}
document.querySelector('#stop').addEventListener('click',()=>{player?.stop();document.querySelector('#status').textContent='Stopped';});
(async()=>{
  try {
    for(const cue of ClickFlowSoundSynth.cues) {
      const peaks=[];
      for(const level of [.2,1]){
        const offline=new OfflineAudioContext(1,48000*.6,48000);ClickFlowSoundSynth.create(offline).play(cue,level);
        const rendered=await offline.startRendering();const samples=rendered.getChannelData(0);let peak=0,last=0;
        for(let index=0;index<samples.length;index++){peak=Math.max(peak,Math.abs(samples[index]));if(Math.abs(samples[index])>.0001)last=index;}
        if(!peak||peak>.13||last/48000>(cue==='complete'?.6:.3))throw Error('Invalid sound envelope for '+cue);
        peaks.push(peak);
      }
      if(Math.abs(peaks[0]/peaks[1]-.2)>.01)throw Error('Incorrect volume scaling');
      const row=document.createElement('li');row.textContent='PASS: '+cue+' duration, peak and 20% / 100% volume';document.querySelector('#checks').append(row);
    }
    document.title='PASS: ClickFlow sound preview';
  }catch(error){document.querySelector('#checks').textContent=error.message;document.title='FAIL: ClickFlow sound preview';}
})();
