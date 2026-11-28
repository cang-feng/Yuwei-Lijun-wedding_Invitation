'use strict';

const Utils = window.WeddingConfigUtils;
const $ = selector => document.querySelector(selector);
const isHostedPage = /^https?:$/.test(location.protocol);
const path = location.pathname.replace(/\/index\.html$/i,'/');
const pageUrl = isHostedPage ? new URL(path.endsWith('/') ? path : path+'/',location.origin).href : new URL('./',location.href).href;
const isPreview = new URLSearchParams(location.search).get('preview') === '1' && parent !== window;
let wedding = Utils.normalize(window.WEDDING_CONFIG);
let eventDate = null;
let toastTimer;
function toast(message) { clearTimeout(toastTimer); $('#toast').textContent = message; $('#toast').classList.add('visible'); toastTimer = setTimeout(()=>$('#toast').classList.remove('visible'),4200); }
function field(name,value) { document.querySelectorAll(`[data-field="${name}"]`).forEach(el=>{el.textContent=value;}); }
function metadata(selector,attribute,value) { const element=$(selector); if(element) element.setAttribute(attribute,value); }
function darken(hex) { return '#'+[1,3,5].map(i=>Math.round(parseInt(hex.slice(i,i+2),16)*0.72).toString(16).padStart(2,'0')).join(''); }

let audioContext=null, externalAudio=null, master=null, musicOn=false, musicBusy=false, musicTimer=null, nextMeasure=0, measure=0, musicEpoch=0;
const melody=[[72,null,76,79,76,null],[74,null,79,81,79,null],[76,79,84,null,81,79],[76,null,74,72,null,null],[69,null,72,76,79,null],[67,null,72,74,76,null],[74,76,79,null,76,74],[72,null,null,67,72,null]];
const roots=[48,50,48,45,45,43,43,48];
function musicUi(on) { $('#music-toggle').setAttribute('aria-pressed',String(on)); $('#music-toggle').setAttribute('aria-label',on?'暂停背景音乐':'开启背景音乐'); $('#music-label').textContent=on?'播放中':'音乐'; }
async function stopMusic() {
  musicEpoch++; musicOn=false; clearInterval(musicTimer); musicUi(false);
  if(externalAudio){const item=externalAudio;externalAudio=null;item.pause();item.removeAttribute('src');item.load();}
  const context=audioContext;audioContext=null;
  if(context && context.state!=='closed') await context.close();
}
function note(midi,start,length,level) {
  const oscillator=audioContext.createOscillator(), gain=audioContext.createGain();
  oscillator.type='sine';oscillator.frequency.value=440*Math.pow(2,(midi-69)/12);
  gain.gain.setValueAtTime(0,start);gain.gain.linearRampToValueAtTime(level,start+.035);gain.gain.exponentialRampToValueAtTime(.0001,start+length);
  oscillator.connect(gain);gain.connect(master);oscillator.start(start);oscillator.stop(start+length+.05);
  oscillator.onended=()=>{oscillator.disconnect();gain.disconnect();};
}
function scheduleMusic() {
  if(!musicOn || !audioContext)return;
  while(nextMeasure<audioContext.currentTime+.35){const i=measure%melody.length,beat=.42;melody[i].forEach((m,n)=>{if(m)note(m,nextMeasure+n*beat,1.6,.13);});note(roots[i],nextMeasure,2.5,.09);note(roots[i]+7,nextMeasure+3*beat,1.6,.05);nextMeasure+=6*beat;measure++;}
}
$('#music-toggle').addEventListener('click',async()=>{
  if(musicBusy || !wedding.musicEnabled)return;
  musicBusy=true;$('#music-toggle').disabled=true;
  try {
    if(musicOn){await stopMusic();return;}
    const epoch=++musicEpoch;
    if(wedding.musicUrl){
      const item=new Audio(wedding.musicUrl);externalAudio=item;item.loop=true;item.volume=.45;item.preload='none';
      item.addEventListener('error',()=>{if(externalAudio===item){stopMusic();toast('音乐未能加载，请检查音频文件或稍后再试。');}});
      await item.play();
      if(epoch!==musicEpoch || document.hidden){item.pause();return;}
      musicOn=true;musicUi(true);
    } else {
      const AudioCtx=window.AudioContext||window.webkitAudioContext;
      if(!AudioCtx){toast('当前浏览器暂不支持背景音乐。');return;}
      const context=new AudioCtx();audioContext=context;await context.resume();
      if(epoch!==musicEpoch || document.hidden){if(context.state!=='closed')await context.close();return;}
      master=context.createGain();master.gain.value=.48;master.connect(context.destination);
      musicOn=true;measure=0;nextMeasure=context.currentTime+.07;musicUi(true);scheduleMusic();musicTimer=setInterval(scheduleMusic,200);
    }
  }catch{await stopMusic();toast('音乐暂时无法播放，请检查文件或稍后再试。');}
  finally{musicBusy=false;$('#music-toggle').disabled=false;}
});
document.addEventListener('visibilitychange',()=>{if(document.hidden && musicOn)stopMusic();});

function render(raw) {
  const next=Utils.normalize(raw);
  if(next.musicUrl!==wedding.musicUrl || !next.musicEnabled)stopMusic();
  wedding=next;
  const groom=wedding.groom||'新郎姓名', bride=wedding.bride||'新娘姓名';
  const venue=[wedding.venue,wedding.hall].filter(Boolean).join(' · ')||'酒店及宴会厅待填写';
  const values={groom,bride,venue,address:wedding.address||'城市与详细地址待填写',cityLabel:wedding.city||'婚礼城市待填写',brandTitle:(wedding.siteTitle.split('·')[0].trim()||'囍逢良辰'),headlineLine1:wedding.headlineLine1||Utils.DEFAULTS.headlineLine1,headlineLine2:wedding.headlineLine2||Utils.DEFAULTS.headlineLine2,subtitle:wedding.subtitle,invitationSalutation:wedding.invitationSalutation||Utils.DEFAULTS.invitationSalutation,closingTitle:wedding.closingTitle||Utils.DEFAULTS.closingTitle,closingText:wedding.closingText};
  Object.entries(values).forEach(([key,value])=>field(key,value));
  const lunarText=window.WeddingLunar ? window.WeddingLunar.resolveLunarDate(wedding) : wedding.showLunarDate ? wedding.lunarDate : '';
  field('lunarLabel',lunarText ? `农历 ${lunarText.replace(/^农历\s*/, '')}` : '');
  document.querySelectorAll('[data-lunar-line]').forEach(element=>{element.hidden=!lunarText;});
  $('.couple-names').setAttribute('aria-label',`${groom}与${bride}`);
  $('#hero-title').classList.toggle('compact',Math.max([...values.headlineLine1].length,[...values.headlineLine2].length)>4);
  document.title=wedding.siteTitle||Utils.DEFAULTS.siteTitle;
  metadata('meta[property="og:title"]','content',document.title);
  metadata('meta[property="og:description"]','content',wedding.subtitle.replace(/\s+/g,' '));
  metadata('meta[name="description"]','content',`${groom}与${bride}的婚礼邀请。${wedding.subtitle.replace(/\s+/g,' ')}`);
  document.documentElement.style.setProperty('--red',wedding.themeColor);
  document.documentElement.style.setProperty('--red-dark',darken(wedding.themeColor));
  metadata('meta[name="theme-color"]','content',wedding.themeColor);
  if(isHostedPage){metadata('link[rel="canonical"]','href',pageUrl);metadata('meta[property="og:url"]','content',pageUrl);metadata('meta[property="og:image"]','content',new URL(wedding.coverImage||'assets/share-cover.png',pageUrl).href);}
  const incomplete=!wedding.groom||!wedding.bride||!Utils.isValidDate(wedding.date)||!wedding.venue;
  $('.draft-banner').hidden=!(wedding.showDraftBadge||incomplete);
  $('.draft-banner').textContent=incomplete?'设计初稿 · 新人姓名、婚礼时间与地点待填写':'设计初稿 · 婚礼信息已填写，可在编辑器中关闭此提示';
  document.querySelectorAll('[data-invitation-body]').forEach(wrap=>{
    const paragraphs=(wedding.invitationText||Utils.DEFAULTS.invitationText).split(/\n\s*\n/);
    wrap.replaceChildren(...paragraphs.filter(Boolean).map(text=>{const p=document.createElement('p');p.textContent=text;return p;}));
  });
  const times=[wedding.welcomeTime,wedding.ceremonyTime,wedding.banquetTime];
  document.querySelectorAll('.schedule-time').forEach((el,i)=>{el.textContent=times[i]||'时间待定';});
  $('.schedule-note small').textContent=times.every(Boolean)?'婚礼当日 · 北京时间':times.some(Boolean)?'未填写时间以新人通知为准':'流程示意 · 具体安排待确认';
  eventDate=null;field('dateLabel','婚礼日期待填写');field('dateCard','良辰待定');$('#date-actions').hidden=true;$('#calendar-button').hidden=true;$('#countdown').textContent='';
  if(Utils.isValidDate(wedding.date)){
    const time=/^([01]\d|2[0-3]):[0-5]\d$/.test(wedding.ceremonyTime)?wedding.ceremonyTime:null;
    const date=new Date(`${wedding.date}T${time||'12:00'}:00+08:00`);
    field('dateLabel',date.toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'long',day:'numeric',weekday:'long'}));
    field('dateCard',wedding.date.slice(5).replace('-',' · '));
    $('#date-actions').hidden=false;
    if(time&&wedding.venue){eventDate=date;$('#calendar-button').hidden=false;}
    const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
    const part=name=>parts.find(p=>p.type===name).value;
    const today=`${part('year')}-${part('month')}-${part('day')}`;
    const days=Math.round((Date.parse(wedding.date+'T00:00:00Z')-Date.parse(today+'T00:00:00Z'))/86400000);
    $('#countdown').textContent=days>0?`距离我们相聚，还有 ${days} 天`:days===0?'今天，我们在这里等你。':'感谢你，让这一天如此美好。';
  }
  $('#map-link').hidden=!wedding.mapUrl;
  if(wedding.mapUrl)$('#map-link').href=wedding.mapUrl;else $('#map-link').removeAttribute('href');
  $('#venue-note').hidden=!!wedding.mapUrl;
  $('#venue-note').textContent=wedding.address?'导航链接待补充，可按上述地址前往。':'场地确认后，这里将提供具体地址与地图导航。';
  const contacts=$('#contact-links');contacts.replaceChildren();
  if(/^[+\d ()-]{6,32}$/.test(wedding.contactPhone)){const a=document.createElement('a');a.href='tel:'+wedding.contactPhone.replace(/[ ()-]/g,'');a.textContent=`联系${wedding.contactName||'新人'} · ${wedding.contactPhone}`;contacts.appendChild(a);}
  contacts.hidden=!contacts.children.length;
  const art=$('.wedding-art');
  art.onerror=()=>{art.onerror=null;art.src='assets/wedding-art.svg';art.alt='双燕花枝婚礼插画';$('.art-arch').classList.remove('has-photo');};
  art.src=wedding.coverImage||'assets/wedding-art.svg';art.alt=wedding.coverImage?'新人的婚礼合照':'双燕衔着红色丝带，山茶花围绕双喜字的原创婚礼插画';$('.art-arch').classList.toggle('has-photo',!!wedding.coverImage);
  const gallery=$('#photo-gallery');gallery.replaceChildren();
  wedding.photoUrls.forEach((src,i)=>{const figure=document.createElement('figure'),img=document.createElement('img');img.src=src;img.alt=`我们的合影 ${i+1}`;img.loading='lazy';img.onerror=()=>{figure.remove();$('#gallery').hidden=!gallery.children.length;};figure.appendChild(img);gallery.appendChild(figure);});
  $('#gallery').hidden=!gallery.children.length;
  $('#music-toggle').hidden=!wedding.musicEnabled;
}

const dialog=$('#letter-dialog');let lastOpener=null,goToArrangements=false;
document.querySelectorAll('.open-letter').forEach(button=>button.addEventListener('click',()=>{lastOpener=button;dialog.showModal();dialog.scrollTop=0;$('.dialog-close').focus({preventScroll:true});}));
$('.dialog-close').addEventListener('click',()=>dialog.close());
dialog.addEventListener('click',event=>{const rect=dialog.getBoundingClientRect();if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)dialog.close();});
dialog.addEventListener('close',()=>{if(goToArrangements){goToArrangements=false;const title=$('#celebration-title');title.setAttribute('tabindex','-1');title.focus({preventScroll:true});$('#celebration').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});}else if(lastOpener)lastOpener.focus({preventScroll:true});});
$('#view-arrangements').addEventListener('click',()=>{goToArrangements=true;dialog.close();});
async function copyText(text){try{await navigator.clipboard.writeText(text);return true;}catch{const area=document.createElement('textarea');area.value=text;area.style.cssText='position:fixed;left:-10000px;top:0';document.body.appendChild(area);area.select();let success=false;try{success=document.execCommand('copy');}catch{}area.remove();return success;}}
$('#share-button').addEventListener('click',async()=>{if(!isHostedPage){toast('请先发布到 GitHub Pages，再复制在线请帖链接。');return;}toast(await copyText(pageUrl)?'请帖链接已复制，可以分享给亲友了。':'未能自动复制，请从浏览器地址栏复制链接。');});

$('#calendar-button').addEventListener('click',()=>{
  if(!eventDate)return;
  const escape=str=>String(str||'').replace(/\\/g,'\\\\').replace(/\r?\n/g,'\\n').replace(/,/g,'\\,').replace(/;/g,'\\;');
  const format=date=>date.toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
  const name=`${wedding.groom||'新郎'}与${wedding.bride||'新娘'}的婚礼`;
  const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Wedding Invitation//CN','CALSCALE:GREGORIAN','BEGIN:VEVENT',`UID:wedding-${wedding.date}@cang-feng.github.io`,`DTSTAMP:${format(new Date())}`,`DTSTART:${format(eventDate)}`,`SUMMARY:${escape(name)}`,`LOCATION:${escape([wedding.venue,wedding.hall,wedding.address].filter(Boolean).join(' '))}`,`DESCRIPTION:${escape(isHostedPage?pageUrl:'婚礼邀请')}`,'END:VEVENT','END:VCALENDAR'];
  const encoder=new TextEncoder();
  const folded=lines.map(line=>{let result='',length=0;for(const char of line){const size=encoder.encode(char).length;if(length+size>74){result+='\r\n ';length=1;}result+=char;length+=size;}return result;}).join('\r\n')+'\r\n';
  const url=URL.createObjectURL(new Blob([folded],{type:'text/calendar;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='wedding-invitation.ics';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);toast('日历文件已生成，请打开后添加到你的日历。');
});
render(wedding);
if(isPreview){
  window.addEventListener('message',event=>{if(event.source!==parent)return;if(isHostedPage&&event.origin!==location.origin)return;if(!isHostedPage&&event.origin!=='null')return;if(event.data?.type==='wedding-preview-request'){parent.postMessage({type:'wedding-preview-ready'},isHostedPage?location.origin:'*');return;}if(event.data?.type==='wedding-preview' && event.data.config && typeof event.data.config==='object')render(event.data.config);});
  parent.postMessage({type:'wedding-preview-ready'},isHostedPage?location.origin:'*');
}
