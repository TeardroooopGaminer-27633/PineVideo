const $=q=>document.querySelector(q);
const API_BASE=(window.PINEVIDEO_API||"").replace(/\/+$/,"");
const LOCAL_MODE=!API_BASE&&location.protocol!=="file:";
const DB_KEY="pinevideo-local-db-v1";
const readToken=()=>{try{return localStorage.getItem("pinevideo-token")||""}catch{return ""}};
const saveToken=value=>{try{value?localStorage.setItem("pinevideo-token",value):localStorage.removeItem("pinevideo-token")}catch{}};

const state={token:readToken(),user:null,channel:null,videos:[],music:[],shows:[],filter:"all",category:"",search:"",scrollIndex:0,authMode:"login",toastTimer:0};
const safe=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const initial=name=>safe((String(name||"P").trim()[0]||"P").toUpperCase());

function readDb(){try{const raw=localStorage.getItem(DB_KEY);const parsed=raw?JSON.parse(raw):null;return parsed&&typeof parsed==="object"?{users:{},channels:{},sessions:{},videos:[],music:[],shows:[],nextId:1,...parsed}:{users:{},channels:{},sessions:{},videos:[],music:[],shows:[],nextId:1}}catch{return{users:{},channels:{},sessions:{},videos:[],music:[],shows:[],nextId:1}}}
function writeDb(db){try{localStorage.setItem(DB_KEY,JSON.stringify(db))}catch{}}
function fileToDataUrl(file){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result||""));r.onerror=()=>reject(new Error("Could not read file."));r.readAsDataURL(file)})}
function localReply(status,data){return{res:{ok:status>=200&&status<300,status},data}}

async function localApi(path,options={}){
  const db=readDb();
  const url=new URL(path,"https://pinevideo.local");
  const p=url.pathname,method=(options.method||"GET").toUpperCase();
  const token=options.headers?.["x-pine-token"]||options.headers?.get?.("x-pine-token")||state.token||"";
  const username=db.sessions[token]||"";
  const user=username?db.users[username]||null:null;
  const body=typeof options.body==="string"?(()=>{try{return JSON.parse(options.body)}catch{return{}}})():{};

  if(p==="/api/videos")return localReply(200,db.videos);
  if(p==="/api/music")return localReply(200,db.music);
  if(p==="/api/shows")return localReply(200,db.shows);
  if(p==="/api/auth/me")return user?localReply(200,{user,channel:db.channels[username]||{display_name:username,bio:"",avatar_url:"",banner_url:"",external_links:[]}}):localReply(401,{error:"Not signed in"});
  if(p==="/api/auth/logout"){if(token)delete db.sessions[token];writeDb(db);return localReply(200,{ok:true})}

  if(p==="/api/auth/register"||p==="/api/auth/login"){
    const u=String(body.username||"").trim(),pw=String(body.password||"");
    if(!u||!pw)return localReply(400,{error:"Username and password are required."});
    const key=u.toLowerCase();
    if(p==="/api/auth/register"){
      if(db.users[key])return localReply(409,{error:"Username already taken locally."});
      db.users[key]={username:u,password:pw,is_admin:false};
      db.channels[key]={display_name:u,bio:"",avatar_url:"",banner_url:"",external_links:[]};
    }else{
      const existing=db.users[key];
      if(!existing||existing.password!==pw)return localReply(401,{error:"Invalid local username or password."});
    }
    const newToken="local_"+key+"_"+Date.now();
    db.sessions[newToken]=key;
    writeDb(db);
    return localReply(200,{token:newToken,user:db.users[key],channel:db.channels[key]});
  }

  if(!user)return localReply(401,{error:"Sign in first."});
  const key=user.username.toLowerCase();

  if(p==="/api/channel"){
    if(method==="GET"){
      const target=(url.searchParams.get("username")||"").toLowerCase();
      const ch=db.channels[target];
      if(!ch)return localReply(404,{error:"Not found"});
      return localReply(200,{channel:{username:db.users[target]?.username||target,...ch},videos:db.videos.filter(v=>v.username.toLowerCase()===target)});
    }
    if(method==="POST"){
      const cur=db.channels[key]||{display_name:user.username,bio:"",avatar_url:"",banner_url:"",external_links:[]};
      db.channels[key]={...cur,display_name:body.display_name||user.username,bio:body.bio||"",external_links:Array.isArray(body.external_links)?body.external_links:[]};
      writeDb(db);
      return localReply(200,{channel:db.channels[key]});
    }
  }

  if(p==="/api/upload"&&method==="POST"){
    const kind=url.searchParams.get("kind")||"video";
    const rawName=decodeURIComponent(options.headers?.["x-upload-name"]||options.headers?.get?.("x-upload-name")||"upload");
    const file=options.body instanceof Blob?options.body:null;
    const dataUrl=file&&file.size<=2_500_000?await fileToDataUrl(file):(file?URL.createObjectURL(file):"");
    const ch=db.channels[key]||{};
    const base={id:db.nextId++,username:user.username,display_name:ch.display_name||user.username,avatar_url:ch.avatar_url||"",filename:rawName,url:dataUrl,created_at:new Date().toISOString()};
    if(kind==="avatar"){db.channels[key]={...ch,avatar_url:dataUrl};writeDb(db);return localReply(200,{url:dataUrl})}
    if(kind==="banner"){db.channels[key]={...ch,banner_url:dataUrl};writeDb(db);return localReply(200,{url:dataUrl})}
    if(kind==="video-thumbnail"){const v=db.videos.find(x=>String(x.id)===url.searchParams.get("video_id"));if(v)v.thumbnail_url=dataUrl;writeDb(db);return localReply(200,{ok:true})}
    if(kind==="music-cover"){const m=db.music.find(x=>String(x.id)===url.searchParams.get("music_id"));if(m)m.cover_url=dataUrl;writeDb(db);return localReply(200,{ok:true})}
    if(kind==="show-cover"){const s=db.shows.find(x=>String(x.id)===url.searchParams.get("show_id"));if(s)s.cover_url=dataUrl;writeDb(db);return localReply(200,{ok:true})}
    if(kind==="audio"){const item={...base,title:url.searchParams.get("title")||rawName,description:url.searchParams.get("description")||"",cover_url:""};db.music.unshift(item);writeDb(db);return localReply(200,item)}
    if(kind==="show"){const item={...base,title:url.searchParams.get("title")||rawName,description:url.searchParams.get("description")||"",cover_url:""};db.shows.unshift(item);writeDb(db);return localReply(200,item)}
    const vid={...base,title:url.searchParams.get("title")||rawName,category:url.searchParams.get("category")||"",description:url.searchParams.get("description")||"",is_short:url.searchParams.get("pinecroll")==="true",thumbnail_url:""};
    db.videos.unshift(vid);writeDb(db);return localReply(200,vid);
  }

  return localReply(404,{error:"Not supported in local mode"});
}

async function api(path,options={}){
  if(location.protocol==="file:")throw new Error("The downloaded ZIP cannot connect to PineVideo’s shared server.");
  if(LOCAL_MODE)return localApi(path,options);
  const url=API_BASE?API_BASE+path:path;
  const headers=new Headers(options.headers||{});
  if(state.token)headers.set("x-pine-token",state.token);
  const res=await fetch(url,{...options,headers});
  let data={};try{data=await res.json()}catch{}
  return{res,data};
}

function toast(message){const el=$("#toast");if(!el)return;el.textContent=message;el.classList.add("show");clearTimeout(state.toastTimer);state.toastTimer=setTimeout(()=>el.classList.remove("show"),2600)}
function setError(id,message=""){const el=$("#"+id);if(!el)return;el.textContent=message;el.classList.toggle("hidden",!message)}
function initialsAvatar(name,avatar,extra=""){return avatar?'<span class="channel-avatar '+extra+'"><img src="'+safe(avatar)+'" alt=""></span>':'<span class="channel-avatar '+extra+'">'+initial(name)+'</span>'}
function formatDate(value){const date=new Date(value);if(Number.isNaN(date.getTime()))return"";const days=Math.floor((Date.now()-date.getTime())/86400000);if(days<1)return"Today";if(days<7)return days+"d ago";if(days<30)return Math.floor(days/7)+"w ago";return date.toLocaleDateString(undefined,{month:"short",day:"numeric"})}
function authOpen(mode="login"){state.authMode=mode;updateAuthMode();setError("authError");$("#authPassword").value="";$("#authModal").classList.remove("hidden");setTimeout(()=>$("#authUsername")?.focus(),40)}
function authClose(){$("#authModal")?.classList.add("hidden")}
function updateAuthMode(){const register=state.authMode==="register";$("#authTitle").textContent=register?"Join PineVideo":"Welcome back";$("#authNote").textContent=register?"Create an account and your channel is ready right away.":"Sign in to your PineVideo account.";$("#authSubmit").textContent=register?"Create account":"Sign in";$("#authFootnote").textContent=register?"Already have an account? Choose Sign in above.":"New here? Create an account and your channel will be ready automatically.";$("#authPassword").autocomplete=register?"new-password":"current-password";document.querySelectorAll(".auth-tab").forEach(button=>button.classList.toggle("active",button.dataset.authMode===state.authMode))}
function updateAccountUI(){const signed=!!state.user;$("#userName").textContent=signed?state.user.username:"Sign in";$("#userAvatar").innerHTML=signed?initialsAvatar(state.channel?.display_name||state.user.username,state.channel?.avatar_url):"?";$("#logoutButton").classList.toggle("hidden",!signed);$("#adminNav").classList.toggle("hidden",!state.user?.is_admin);$("#uploadOpen").title=signed?"Upload a video":"Create a PineVideo account to upload"}
function signedIn(){return !!(state.token&&state.user)}
function route(view){location.hash=view==="pinecroll"?"pinecroll":view}
function goChannel(username){if(username)location.hash="channel/"+encodeURIComponent(username)}
function requireAccount(){if(signedIn())return true;authOpen("register");return false}
function videoCard(video){const isSwf=(video.filename||"").toLowerCase().endsWith(".swf");const poster=video.thumbnail_url?' poster="'+safe(video.thumbnail_url)+'"':'';const media=isSwf?'<a class="swf-open" href="'+safe(video.url)+'" target="_blank" rel="noopener">SWF file · open ↗</a>':'<video controls preload="metadata" playsinline'+poster+' src="'+safe(video.url)+'" aria-label="'+safe(video.title)+'"></video>';return '<article class="video-card"><div class="thumb">'+media+(video.is_short?'<span class="short-tag">PINECROLL</span>':'')+(video.category?'<span class="category-tag">'+safe(video.category)+'</span>':'')+'</div><div class="video-info"><button class="avatar-button" data-channel="'+safe(video.username)+'" aria-label="Open channel">'+initialsAvatar(video.display_name||video.username,video.avatar_url)+'</button><div class="video-copy"><button class="video-title-button" data-channel="'+safe(video.username)+'"><h3>'+safe(video.title)+'</h3></button><p>'+safe(video.display_name||video.username)+' · '+formatDate(video.created_at)+'</p></div></div></article>'}
function renderGrid(){const grid=$("#videoGrid");if(!grid)return;const matching=state.videos.filter(video=>(!state.category||video.category===state.category)&&(state.filter!=="pinecroll"||video.is_short)&&(!state.search||(video.title+" "+video.username+" "+(video.display_name||"")).toLowerCase().includes(state.search.toLowerCase())));grid.innerHTML=matching.length?matching.map(videoCard).join(""):'<div class="no-results">No videos added yet.</div>';const empty=state.videos.length===0&&!state.search&&!state.category;$("#emptyState")?.classList.toggle("hidden",!empty);grid.classList.toggle("hidden",empty);grid.querySelectorAll("[data-channel]").forEach(button=>button.addEventListener("click",()=>goChannel(button.dataset.channel)));if($("#emptyUpload"))$("#emptyUpload").textContent=signedIn()?"Upload a video":"Sign in or create an account";document.querySelectorAll("[data-category]").forEach(button=>button.classList.toggle("active",button.dataset.category===state.category));if($("#homeTitle"))$("#homeTitle").textContent=state.category||"What to watch"}
function renderScroll(){const stage=$("#scrollStage");if(!stage)return;const shorts=state.videos.filter(video=>video.is_short);if(!shorts.length){stage.innerHTML='<div class="scroll-empty"><div class="empty-art">▶</div><h2>No Pinecroll videos yet</h2><p>Upload a short video to start the feed.</p><button class="primary-button" id="scrollUpload">Upload a video</button></div>';$("#scrollUpload")?.addEventListener("click",()=>requireAccount()&&$("#uploadModal").classList.remove("hidden"));return}state.scrollIndex=Math.min(state.scrollIndex,shorts.length-1);const video=shorts[state.scrollIndex],swf=(video.filename||"").toLowerCase().endsWith(".swf");stage.innerHTML='<div class="scroll-card">'+(swf?'<a class="swf-open" href="'+safe(video.url)+'" target="_blank" rel="noopener">Open SWF ↗</a>':'<video autoplay muted loop playsinline controls src="'+safe(video.url)+'"></video>')+'<div class="scroll-overlay"><h3>'+safe(video.title)+'</h3><p>'+safe(video.description||"")+'</p><button class="scroll-channel" data-channel="'+safe(video.username)+'">'+initialsAvatar(video.display_name||video.username,video.avatar_url)+safe(video.display_name||video.username)+'</button></div></div><div class="scroll-controls"><button id="scrollPrev" aria-label="Previous">↑</button><button id="scrollNext" aria-label="Next">↓</button><span class="scroll-count">'+(state.scrollIndex+1)+' / '+shorts.length+'</span></div>';$("#scrollPrev")?.addEventListener("click",()=>{state.scrollIndex=(state.scrollIndex-1+shorts.length)%shorts.length;renderScroll()});$("#scrollNext")?.addEventListener("click",()=>{state.scrollIndex=(state.scrollIndex+1)%shorts.length;renderScroll()});stage.querySelector("[data-channel]")?.addEventListener("click",()=>goChannel(video.username))}

async function loadVideos(){try{const{res,data}=await api("/api/videos");if(!res.ok||!Array.isArray(data))throw new Error(data.error||"Feed unavailable");state.videos=data}catch{state.videos=[]}renderGrid();renderScroll()}
function audioCard(item){return '<article class="audio-card"><div class="audio-cover">'+(item.cover_url?'<img src="'+safe(item.cover_url)+'" alt="">':'♫')+'</div><div class="audio-details"><h3>'+safe(item.title)+'</h3><p>'+safe(item.display_name||item.username)+' · '+formatDate(item.created_at)+'</p>'+(item.description?'<p class="media-description">'+safe(item.description)+'</p>':'')+'<audio controls preload="none" src="'+safe(item.url)+'"></audio></div></article>'}
function showCard(item){return '<article class="show-card"><div class="show-cover">'+(item.cover_url?'<img src="'+safe(item.cover_url)+'" alt="">':'▶')+'</div><div class="show-details"><h3>'+safe(item.title)+'</h3><p>By '+safe(item.display_name||item.username)+' · '+formatDate(item.created_at)+'</p>'+(item.description?'<p class="media-description">'+safe(item.description)+'</p>':'')+'<video controls preload="metadata" playsinline src="'+safe(item.url)+'"></video></div></article>'}
async function loadMusic(){try{const{res,data}=await api("/api/music");if(!res.ok||!Array.isArray(data))throw new Error();state.music=data;$("#musicGrid").innerHTML=data.length?data.map(audioCard).join(""):'<div class="channel-no-videos">No music uploaded yet.</div>'}catch{state.music=[];$("#musicGrid").innerHTML='<div class="channel-no-videos">No music uploaded yet.</div>'}}
async function loadShows(){try{const{res,data}=await api("/api/shows");if(!res.ok||!Array.isArray(data))throw new Error();state.shows=data;$("#showsGrid").innerHTML=data.length?data.map(showCard).join(""):'<div class="channel-no-videos">No PineVideo shows uploaded yet.</div>'}catch{state.shows=[];$("#showsGrid").innerHTML='<div class="channel-no-videos">No PineVideo shows uploaded yet.</div>'}}

function externalLinks(links=[]){return links.map(link=>'<a class="channel-external" href="'+safe(link.url)+'" target="_blank" rel="noopener noreferrer">↗ '+safe(link.label)+'</a>').join("")}
async function loadChannel(username){const view=$("#channelView");view.innerHTML='<div class="loading-card">Loading channel…</div>';try{const{res,data}=await api("/api/channel?username="+encodeURIComponent(username));if(!res.ok||!data.channel){view.innerHTML='<div class="channel-missing"><h2>Channel not found</h2></div>';return}const c=data.channel,isMine=state.user?.username===c.username;const banner=c.banner_url?'style="background-image:url(&quot;'+safe(c.banner_url)+'&quot;)"':'';view.innerHTML='<div class="channel-banner" '+banner+'></div><div class="channel-summary">'+initialsAvatar(c.display_name,c.avatar_url)+'<div class="channel-title"><h1>'+safe(c.display_name||c.username)+'</h1><p>@'+safe(c.username)+' · '+data.videos.length+' videos</p></div>'+(isMine?'<div class="channel-tools"><button id="editChannel">Edit channel</button></div>':'')+'</div>'+(c.bio?'<p class="channel-bio">'+safe(c.bio)+'</p>':'')+(c.external_links?.length?'<div class="channel-links">'+externalLinks(c.external_links)+'</div>':'')+'<div class="channel-section"><h2>Uploads</h2><div class="video-grid">'+(data.videos.length?data.videos.map(videoCard).join(""):'<div class="channel-no-videos">This channel hasn’t uploaded any videos yet.</div>')+'</div></div>';view.querySelectorAll("[data-channel]").forEach(button=>button.addEventListener("click",()=>goChannel(button.dataset.channel)));$("#editChannel")?.addEventListener("click",openChannelEditor)}catch{view.innerHTML='<div class="channel-missing">Could not load this channel.</div>'}}
function setView(which){document.querySelectorAll(".view").forEach(view=>view.classList.add("hidden"));document.querySelectorAll(".rail-link[data-view]").forEach(button=>button.classList.toggle("active",button.dataset.view===which));const map={home:"#homeView",pinecroll:"#scrollView",music:"#musicView",shows:"#showsView",admin:"#adminView"};$(map[which]||"#channelView")?.classList.remove("hidden")}
function syncRoute(){const routeValue=decodeURIComponent(location.hash.slice(1)||"home");if(routeValue.startsWith("channel/")){setView("channel");loadChannel(routeValue.slice(8));return}if(routeValue.startsWith("category/")){state.category=routeValue.slice(9);state.filter="all";setView("home");renderGrid();return}if(routeValue==="pinecroll"){setView("pinecroll");renderScroll();return}if(routeValue==="music"||routeValue==="shows"){state.category="";setView(routeValue);return}if(routeValue==="admin"){setView("admin");loadAdmin();return}state.category="";setView("home");renderGrid()}
function openChannelEditor(){if(!requireAccount())return;const c=state.channel||{};$("#channelName").value=c.display_name||state.user.username;$("#channelBio").value=c.bio||"";$("#channelLinks").value=(c.external_links||[]).map(link=>link.url).join("\n");$("#avatarPreview").innerHTML=c.avatar_url?'<img src="'+safe(c.avatar_url)+'" alt="">':"＋";$("#bannerPreview").innerHTML=c.banner_url?'<img src="'+safe(c.banner_url)+'" alt="">':"＋";$("#avatarFile").value="";$("#bannerFile").value="";setError("channelError");$("#channelModal").classList.remove("hidden")}
async function uploadImage(file,kind,extra={}){const query=new URLSearchParams({kind,...extra});const{res,data}=await api("/api/upload?"+query,{method:"POST",headers:{"content-type":file.type||"application/octet-stream","x-upload-name":encodeURIComponent(file.name)},body:file});if(!res.ok)throw new Error(data.error||"Upload failed");return data.url||data}
async function saveChannel(){if(!requireAccount())return;const button=$("#saveChannel");button.disabled=true;button.textContent="Saving…";setError("channelError");try{const avatar=$("#avatarFile").files[0],banner=$("#bannerFile").files[0];if(avatar)state.channel.avatar_url=await uploadImage(avatar,"avatar");if(banner)state.channel.banner_url=await uploadImage(banner,"banner");const links=$("#channelLinks").value.split("\n").map(line=>line.trim()).filter(Boolean).slice(0,5).map(value=>{try{const u=new URL(value);return{label:u.hostname.replace(/^www./,""),url:u.href}}catch{return{label:value.slice(0,40),url:value}}});const{res,data}=await api("/api/channel",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({display_name:$("#channelName").value.trim(),bio:$("#channelBio").value.trim(),external_links:links})});if(!res.ok)throw new Error(data.error||"Couldn't save channel");state.channel=data.channel;updateAccountUI();$("#channelModal").classList.add("hidden");toast("Channel saved.");goChannel(state.user.username)}catch(error){setError("channelError",error.message)}finally{button.disabled=false;button.innerHTML='Save channel <span>↗</span>'}}
async function publishVideo(){if(!requireAccount())return;const file=$("#videoFile").files[0],title=$("#videoTitle").value.trim();if(!file)return setError("uploadError","Choose a video file first.");if(!title)return setError("uploadError","Add a title for your video.");const button=$("#publishVideo");button.disabled=true;button.textContent="Uploading…";setError("uploadError");const query=new URLSearchParams({title,category:$("#videoCategory").value,description:$("#videoDescription").value.trim(),pinecroll:String($("#isShort").checked)});try{const{res,data}=await api("/api/upload?"+query,{method:"POST",headers:{"content-type":file.type||"application/octet-stream","x-upload-name":encodeURIComponent(file.name)},body:file});if(!res.ok)throw new Error(data.error||"Upload failed");$("#uploadModal").classList.add("hidden");const thumbnail=$("#thumbnailFile").files[0];$("#videoFile").value="";$("#thumbnailFile").value="";$("#thumbnailPreview").textContent="▧";$("#videoTitle").value="";$("#videoDescription").value="";$("#isShort").checked=false;$("#fileName").textContent="Choose a video";if(thumbnail){try{await uploadImage(thumbnail,"video-thumbnail",{video_id:String(data.id)})}catch{toast("Video uploaded, but its thumbnail could not be saved.")}}toast("Video uploaded.");await loadVideos();if(location.hash.startsWith("#channel/"))loadChannel(state.user.username)}catch(error){setError("uploadError",error.message)}finally{button.disabled=false;button.innerHTML='Publish video <span>↗</span>'}}
async function publishMusic(){if(!requireAccount())return;const file=$("#musicFile").files[0],title=$("#musicTitle").value.trim();if(!file||!title)return setError("musicError",!file?"Choose an audio file first.":"Add a name for your music.");const button=$("#publishMusic");button.disabled=true;button.textContent="Uploading…";setError("musicError");try{const query=new URLSearchParams({kind:"audio",title,description:$("#musicDescription").value.trim()});const{res,data}=await api("/api/upload?"+query,{method:"POST",headers:{"content-type":file.type||"application/octet-stream","x-upload-name":encodeURIComponent(file.name)},body:file});if(!res.ok)throw new Error(data.error||"Music upload failed");const cover=$("#musicCoverFile").files[0];$("#musicModal").classList.add("hidden");if(cover){try{await uploadImage(cover,"music-cover",{music_id:String(data.id)})}catch{toast("Music uploaded; cover art could not be saved.")}}$("#musicFile").value="";$("#musicCoverFile").value="";$("#musicTitle").value="";$("#musicDescription").value="";await loadMusic();toast("Music published.")}catch(error){setError("musicError",error.message)}finally{button.disabled=false;button.textContent="Publish music"}}
async function publishShow(){if(!requireAccount())return;const file=$("#showFile").files[0],title=$("#showTitle").value.trim();if(!file||!title)return setError("showError",!file?"Choose an episode video first.":"Add a name for your show.");const button=$("#publishShow");button.disabled=true;button.textContent="Uploading…";setError("showError");try{const query=new URLSearchParams({kind:"show",title,description:$("#showDescription").value.trim()});const{res,data}=await api("/api/upload?"+query,{method:"POST",headers:{"content-type":file.type||"application/octet-stream","x-upload-name":encodeURIComponent(file.name)},body:file});if(!res.ok)throw new Error(data.error||"Show upload failed");const cover=$("#showCoverFile").files[0];$("#showModal").classList.add("hidden");if(cover){try{await uploadImage(cover,"show-cover",{show_id:String(data.id)})}catch{toast("Show uploaded; its cover could not be saved.")}}$("#showFile").value="";$("#showCoverFile").value="";$("#showTitle").value="";$("#showDescription").value="";await loadShows();toast("Show episode published.")}catch(error){setError("showError",error.message)}finally{button.disabled=false;button.textContent="Publish show"}}
async function submitAuth(event){event.preventDefault();setError("authError");const button=$("#authSubmit");button.disabled=true;button.textContent=state.authMode==="register"?"Creating account…":"Signing in…";const path=state.authMode==="register"?"/api/auth/register":"/api/auth/login";try{const{res,data}=await api(path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({username:$("#authUsername").value.trim(),password:$("#authPassword").value})});if(!res.ok)throw new Error(data.error||"Could not sign in.");state.token=data.token;saveToken(state.token);state.user=data.user;state.channel=data.channel;updateAccountUI();authClose();toast(state.authMode==="register"?"Your account and channel are ready.":"Welcome back.");if(location.hash.startsWith("#channel/"))loadChannel(state.user.username)}catch(error){setError("authError",error.message)}finally{button.disabled=false;updateAuthMode()}}
async function signOut(){try{await api("/api/auth/logout",{method:"POST"})}catch{}state.token="";state.user=null;state.channel=null;saveToken("");updateAccountUI();toast("Signed out.");if(location.hash.startsWith("#channel/"))loadChannel(decodeURIComponent(location.hash.slice(9)));else if(location.hash==="#admin")location.hash="home"}
async function loadAdmin(){const accounts=$("#adminAccounts"),videos=$("#adminVideos");accounts.textContent=LOCAL_MODE?"Moderation requires a hosted backend.":"Loading…";videos.textContent="";if(LOCAL_MODE)return;try{const{res,data}=await api("/api/admin/overview");if(!res.ok)throw new Error(data.error||"Developer access required.");accounts.innerHTML=data.accounts.length?data.accounts.map(account=>'<div class="admin-row"><div><strong>@'+safe(account.username)+'</strong><small>'+safe(account.display_name||account.username)+'</small></div><button class="admin-action admin-ban" data-user="'+safe(account.username)+'">Ban account</button></div>').join(""):'<p>No accounts to moderate.</p>';videos.innerHTML=data.videos.length?data.videos.map(video=>'<div class="admin-row"><div><strong>'+safe(video.title)+'</strong><small>@'+safe(video.username)+' · '+safe(video.category||"Video")+'</small></div><button class="admin-action admin-delete" data-video="'+video.id+'">Remove</button></div>').join(""):'<p>No videos to moderate.</p>';accounts.querySelectorAll("[data-user]").forEach(button=>button.addEventListener("click",()=>banAccount(button.dataset.user)));videos.querySelectorAll("[data-video]").forEach(button=>button.addEventListener("click",()=>deleteVideo(button.dataset.video)))}catch(error){accounts.textContent=error.message;videos.textContent=""}}
async function banAccount(username){if(!confirm("Ban @"+username+" and remove their PineVideo uploads?"))return;const{res,data}=await api("/api/admin/ban-user",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({username})});if(!res.ok)return toast(data.error||"Could not ban account.");toast("@"+username+" was banned.");await Promise.all([loadAdmin(),loadVideos(),loadMusic(),loadShows()])}
async function deleteVideo(videoId){if(!confirm("Remove this video from PineVideo?"))return;const{res,data}=await api("/api/admin/delete-video",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({video_id:Number(videoId)})});if(!res.ok)return toast(data.error||"Could not remove video.");toast("Video removed.");await Promise.all([loadAdmin(),loadVideos()])}

async function init(){
  if(location.protocol==="file:")$("#offlineNote")?.classList.remove("hidden");
  if(state.token){try{const{res,data}=await api("/api/auth/me");if(res.ok){state.user=data.user;state.channel=data.channel}else{state.token="";saveToken("")}}catch{state.token="";saveToken("")}}
  updateAccountUI();
  await Promise.allSettled([loadVideos(),loadMusic(),loadShows()]);
  syncRoute();
  window.websim?.screenshotReady?.();
}

$("#uploadOpen")?.addEventListener("click",()=>requireAccount()&&$("#uploadModal").classList.remove("hidden"));
$("#emptyUpload")?.addEventListener("click",()=>requireAccount()&&$("#uploadModal").classList.remove("hidden"));
$("#userButton")?.addEventListener("click",()=>signedIn()?goChannel(state.user.username):authOpen("login"));
$("#logoutButton")?.addEventListener("click",signOut);
$("#myChannel")?.addEventListener("click",()=>signedIn()?goChannel(state.user.username):authOpen("login"));
$("#saveChannel")?.addEventListener("click",saveChannel);
$("#publishVideo")?.addEventListener("click",publishVideo);
$("#musicUploadOpen")?.addEventListener("click",()=>requireAccount()&&$("#musicModal").classList.remove("hidden"));
$("#showUploadOpen")?.addEventListener("click",()=>requireAccount()&&$("#showModal").classList.remove("hidden"));
$("#publishMusic")?.addEventListener("click",publishMusic);
$("#publishShow")?.addEventListener("click",publishShow);
$("#authForm")?.addEventListener("submit",submitAuth);
document.querySelectorAll("[data-auth-mode]").forEach(button=>button.addEventListener("click",()=>{state.authMode=button.dataset.authMode;updateAuthMode();setError("authError")}));
document.querySelectorAll("[data-close]").forEach(button=>button.addEventListener("click",()=>document.getElementById(button.dataset.close)?.classList.add("hidden")));
document.querySelectorAll(".modal-backdrop").forEach(backdrop=>backdrop.addEventListener("click",event=>{if(event.target===backdrop)backdrop.classList.add("hidden")}));
document.querySelectorAll(".rail-link[data-view]").forEach(button=>button.addEventListener("click",()=>route(button.dataset.view)));
document.querySelectorAll(".rail-link[data-category]").forEach(button=>button.addEventListener("click",()=>{state.category=button.dataset.category;state.filter="all";const target=state.category?"category/"+encodeURIComponent(state.category):"home";location.hash=target;if(location.hash.slice(1)===target)syncRoute()}));
document.querySelectorAll(".filter").forEach(button=>button.addEventListener("click",()=>{state.filter=button.dataset.filter;document.querySelectorAll(".filter").forEach(item=>item.classList.toggle("active",item===button));renderGrid()}));
$("#searchForm")?.addEventListener("submit",event=>{event.preventDefault();state.search=$("#searchInput").value.trim();renderGrid()});
$("#searchInput")?.addEventListener("input",()=>{state.search=$("#searchInput").value.trim();renderGrid()});
$("#videoFile")?.addEventListener("change",event=>{$("#fileName").textContent=event.target.files[0]?.name||"Choose a video";setError("uploadError")});
$("#musicFile")?.addEventListener("change",event=>$("#musicFileName").textContent=event.target.files[0]?.name||"Choose an audio file");
$("#showFile")?.addEventListener("change",event=>$("#showFileName").textContent=event.target.files[0]?.name||"Choose an episode video");
for(const[input,preview]of[["#avatarFile","#avatarPreview"],["#bannerFile","#bannerPreview"],["#thumbnailFile","#thumbnailPreview"],["#musicCoverFile","#musicCoverPreview"],["#showCoverFile","#showCoverPreview"]])$(input)?.addEventListener("change",event=>{const file=event.target.files[0];if(file)$(preview).innerHTML='<img src="'+URL.createObjectURL(file)+'" alt="">'});
window.addEventListener("hashchange",syncRoute);
init();
