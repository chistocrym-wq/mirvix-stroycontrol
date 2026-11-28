(() => {
  'use strict';
  const dialog=document.getElementById('mira-dialog'), form=document.getElementById('chat-form'), field=document.getElementById('chat-input'), send=document.getElementById('send');
  if(!dialog||!form||!field||!send||document.getElementById('mira-mic')) return;
  const endpoint='/api/public/mira/stt', maxBytes=1024*1024;
  const mic=document.createElement('button');
  mic.id='mira-mic';mic.type='button';
  mic.innerHTML='<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"/></svg>';
  form.insertBefore(mic,send);
  const note=document.createElement('p');note.id='mira-voice-note';note.setAttribute('role','status');note.setAttribute('aria-live','polite');form.after(note);
  mic.setAttribute('aria-describedby',note.id);
  const css=document.createElement('style');
  css.textContent='.chat-form #mira-mic{flex:0 0 44px;width:44px;min-height:44px;padding:0;display:grid;place-items:center;color:#5821a5;background:#f0e9fa;border:1px solid #d7c6e1;border-radius:13px}.chat-form #mira-mic[aria-pressed="true"]{color:#a32237;background:#ffedf0;border-color:#d4687b}.chat-form #mira-mic:focus-visible{outline:2px solid #5821ed;outline-offset:2px}#mira-voice-note{margin:0;padding:0 16px 12px;font-size:12px;line-height:1.35;color:#5e5370;overflow-wrap:anywhere}@media(max-width:390px){.chat-form{gap:6px;padding-left:10px;padding-right:10px}.chat-form #send{padding-left:10px;padding-right:10px}}';
  document.head.append(css);
  const notice='Диктовка: запись передаётся на наш сервер только для распознавания; не диктуйте личные данные. До 30 секунд.';
  let seq=0,phase='idle',stream=null,rec=null,timer=null,request=null;
  function show(t){note.textContent=t;}
  function state(p){phase=p;const active=p==='recording';mic.setAttribute('aria-pressed',String(active));mic.title=active?'Остановить запись':'Надиктовать вопрос';mic.setAttribute('aria-label',mic.title);mic.disabled=p==='uploading'||p==='starting';}
  function clear(){if(timer!==null){clearTimeout(timer);timer=null;}}
  function stopTracks(s){if(s)for(const t of s.getTracks())t.stop();}
  function reset(){seq++;clear();const r=rec;rec=null;stopTracks(stream);stream=null;if(request){request.abort();request=null;}if(r&&r.state!=='inactive'){try{r.stop();}catch(_){}}state('idle');show(notice);}
  function fail(t){reset();show(t);}
  async function upload(blob,token){
    if(token!==seq||!dialog.open)return;
    if(!blob.size||blob.size>maxBytes){fail('Запись пустая или слишком большая. Повторите короткий вопрос.');return;}
    state('uploading');show('Распознаю русский текст…');request=new AbortController();const a=request;
    timer=setTimeout(()=>a.abort(),35000);
    try{
      const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':blob.type.split(';')[0]},body:blob,signal:a.signal,cache:'no-store',credentials:'same-origin'});
      if(token!==seq||!dialog.open)return;
      if(!r.ok){const messages={400:'Не удалось прочитать запись. Повторите вопрос.',413:'Запись слишком большая.',415:'Формат записи не поддерживается.',422:'Речь не распознана. Попробуйте снова.',429:'Распознавание занято. Повторите позже.',503:'Распознавание временно недоступно.'};fail(messages[r.status]||'Не удалось распознать речь. Введите вопрос вручную.');return;}
      const data=await r.json();if(token!==seq||!dialog.open)return;
      if(typeof data.text!=='string'||!data.text.trim()){fail('Речь не распознана. Попробуйте снова.');return;}
      const prefix=field.value.trimEnd();field.value=(prefix+(prefix?' ':'')+data.text.trim()).slice(0,field.maxLength>0?field.maxLength:600);
      field.dispatchEvent(new Event('input',{bubbles:true}));reset();show('Текст готов. Проверьте его и нажмите «Отправить».');field.focus();
    }catch(_){if(token===seq)fail('Не удалось получить текст. Попробуйте ещё раз или введите вопрос вручную.');}
  }
  function finish(){if(phase!=='recording'||!rec)return;clear();state('uploading');show('Завершаю запись…');try{rec.stop();stopTracks(stream);stream=null;}catch(_){fail('Не удалось завершить запись. Повторите вопрос.');}}
  mic.addEventListener('click',async()=>{
    if(phase==='recording'){finish();return;}
    if(phase!=='idle'||send.disabled)return;
    if(!isSecureContext||!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){show('Голосовой ввод недоступен в этом браузере. Введите вопрос вручную.');return;}
    const token=++seq;state('starting');show('Проверяю сервер распознавания…');request=new AbortController();const a=request;timer=setTimeout(()=>a.abort(),6000);
    try{
      const r=await fetch(endpoint,{signal:a.signal,cache:'no-store',credentials:'same-origin'});const data=await r.json();
      if(token!==seq||!dialog.open)return;clear();request=null;
      if(!r.ok||data.ready!==true){fail('Сервер распознавания пока недоступен. Введите вопрос вручную.');return;}
      const mime=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'].find(t=>MediaRecorder.isTypeSupported(t));
      if(!mime){fail('Формат записи в этом браузере не поддерживается. Введите вопрос вручную.');return;}
      show('Разрешите микрофон. Запись будет обработана на нашем сервере.');
      const s=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true},video:false});
      if(token!==seq||!dialog.open){stopTracks(s);return;}stream=s;
      const recorder=new MediaRecorder(s,{mimeType:mime,audioBitsPerSecond:48000});rec=recorder;const chunks=[];let size=0;
      recorder.ondataavailable=e=>{if(token!==seq||!e.data.size)return;size+=e.data.size;if(size>maxBytes){fail('Достигнут предел размера записи. Повторите короткий вопрос.');return;}chunks.push(e.data);};
      recorder.onerror=()=>{if(token===seq)fail('Не удалось записать голос. Проверьте микрофон.');};
      recorder.onstop=()=>{if(token!==seq)return;clear();stopTracks(stream);stream=null;rec=null;upload(new Blob(chunks,{type:recorder.mimeType||mime}),token);};
      recorder.start(250);state('recording');show('Слушаю… Нажмите микрофон ещё раз, чтобы распознать вопрос.');timer=setTimeout(finish,30000);
    }catch(e){if(token===seq)fail(e.name==='NotAllowedError'?'Разрешите доступ к микрофону в браузере или введите вопрос.':'Голосовой ввод недоступен. Попробуйте позже или введите текст.');}
  });
  form.addEventListener('submit',reset,true);
  dialog.addEventListener('close',reset);dialog.addEventListener('cancel',reset);
  dialog.addEventListener('click',e=>{if(e.target.closest('[data-close], .chat-suggestions button'))reset();},true);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)reset();});
  window.addEventListener('pagehide',reset);reset();
})();
