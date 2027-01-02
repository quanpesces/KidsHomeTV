/* Kids Home TV: shared search cache + 10,000-video household library. */
(function(){
 const TTL=6*60*60*1000, LEASE=90000;
 function seconds(v){const m=String(v||"").match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);return m?Number(m[1]||0)*3600+Number(m[2]||0)*60+Number(m[3]||0):0;}
 function short(t){return /(^|\s)#shorts?(\b|$)/i.test(String(t||""));}
 async function hash(v){const b=new TextEncoder().encode(v),d=await crypto.subtle.digest("SHA-256",b);return Array.from(new Uint8Array(d),x=>x.toString(16).padStart(2,"0")).join("");}
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 const LIBRARY_LIMIT=10000;
 async function saveLibrary(db,householdId,items,query,ageProfile=""){
  if(!Array.isArray(items)||!items.length)return;
  const adultMode=ageProfile==="adult";
  items=items.filter(x=>x&&((adultMode)|| (x.aiModerated===true&&x.aiModerationAge))&&Number(x.durationSeconds)>=120&&!short(x.title)&&!(Number(x.thumbWidth)>0&&Number(x.thumbHeight)>Number(x.thumbWidth)));
  const col=db.collection("households").doc(householdId).collection("youtube_video_library");
  const now=Date.now();
  for(let i=0;i<items.length;i+=400){
   const batch=db.batch();
   for(const v of items.slice(i,i+400)){
    if(!v||!v.id)continue;
    batch.set(col.doc(String(v.id)),{...v,videoId:String(v.id),searchQuery:String(query||""),...(adultMode?{aiModerated:false,aiModerationAge:"adult",moderationMode:"bypassed"}:{}),lastSeenAtMs:now,addedAtMs:now},{merge:true});
   }
   await batch.commit();
  }
  try{
   const countSnap=await col.get();
   const excess=countSnap.size-LIBRARY_LIMIT;
   if(excess>0){
    const old=await col.orderBy("lastSeenAtMs","asc").limit(Math.min(excess,400)).get();
    if(!old.empty){const batch=db.batch();old.docs.forEach(d=>batch.delete(d.ref));await batch.commit();}
   }
  }catch(e){console.warn("Không thể dọn kho video dùng chung:",e);}
 }
 async function listLibrary({db,householdId,limit=100,category="",ageProfile=""}){
  if(!db||!householdId)return [];
  let q=db.collection("households").doc(householdId).collection("youtube_video_library").orderBy("lastSeenAtMs","desc").limit(Math.max(1,Math.min(500,Number(limit)||100)));
  if(category)q=q.where("searchQuery","==",String(category));
  const snap=await q.get();return snap.docs.map(d=>d.data()).filter(x=>x&&((ageProfile==="adult"?x.aiModerationAge==="adult"&&x.moderationMode==="bypassed":x.aiModerated===true&&x.aiModerationAge&&(!ageProfile||x.aiModerationAge===ageProfile)))&&Number(x.durationSeconds)>=120&&!short(x.title)&&!(Number(x.thumbWidth)>0&&Number(x.thumbHeight)>Number(x.thumbWidth)));
 }
 async function getLibraryPage({db,householdId,limit=100,ageProfile="",after=null}){
  if(!db||!householdId)return{items:[],nextCursor:null};
  let q=db.collection("households").doc(householdId).collection("youtube_video_library").orderBy("lastSeenAtMs","desc").limit(Math.max(1,Math.min(200,Number(limit)||100)));
  if(after)q=q.startAfter(after);
  const snap=await q.get();
  const items=snap.docs.map(d=>({...d.data(),id:d.id})).filter(x=>x&&((ageProfile==="adult"?x.aiModerationAge==="adult"&&x.moderationMode==="bypassed":x.aiModerated===true&&x.aiModerationAge&&(!ageProfile||x.aiModerationAge===ageProfile)))&&Number(x.durationSeconds)>=120&&!short(x.title)&&!(Number(x.thumbWidth)>0&&Number(x.thumbHeight)>Number(x.thumbWidth)));
  return{items,nextCursor:snap.docs.length===Math.max(1,Math.min(200,Number(limit)||100))?snap.docs[snap.docs.length-1]:null};
 }
 async function fetchPage(apiKey,q,order,token){
  const p={part:"snippet",type:"video",maxResults:"25",safeSearch:"strict",regionCode:"KR",relevanceLanguage:"vi",order,q,key:apiKey};
  if(token)p.pageToken=token;
  const u=new URL("https://www.googleapis.com/youtube/v3/search");u.search=new URLSearchParams(p);
  const r=await fetch(u,{cache:"no-store"}),d=await r.json();if(!r.ok)throw new Error(d.error?.message||"YouTube search.list failed");
  const ids=(d.items||[]).map(x=>x.id?.videoId).filter(Boolean);let items=[];
  if(ids.length){const v=new URL("https://www.googleapis.com/youtube/v3/videos");v.search=new URLSearchParams({part:"snippet,contentDetails",id:ids.join(","),key:apiKey});
   const vr=await fetch(v,{cache:"no-store"}),vd=await vr.json();if(!vr.ok)throw new Error(vd.error?.message||"YouTube videos.list failed");
   items=(vd.items||[]).map(x=>{const s=x.snippet||{},t=s.thumbnails||{},thumb=t.high||t.medium||t.default||{};return{id:x.id,title:s.title||"Video YouTube",channel:s.channelTitle||"",channelId:s.channelId||"",thumb:thumb.url||"",thumbWidth:Number(thumb.width)||0,thumbHeight:Number(thumb.height)||0,durationSeconds:seconds(x.contentDetails?.duration),url:"https://www.youtube.com/watch?v="+x.id};}).filter(x=>x.thumb&&x.durationSeconds>=120&&!short(x.title)&&!(x.thumbWidth>0&&x.thumbHeight>x.thumbWidth));
  }
  return {items,nextPageToken:d.nextPageToken||""};
 }
 async function syncCacheToLibrary({db,householdId}){
  // Never migrate legacy YouTube search cache into the library: those videos
  // predate AI moderation and must not be treated as approved.
  return{documents:0,eligible:0,saved:0,skippedUnmoderated:true};
 }
 async function getPage({db,householdId,apiKey,query,order="date",pageToken=""}){
  const q=String(query||"").trim();if(!db||!householdId||!q)return{items:[],nextPageToken:"",fromCache:false};
  const key=JSON.stringify({v:2,q:q.toLocaleLowerCase(),order,regionCode:"KR",relevanceLanguage:"vi",pageToken:pageToken||""}),id=await hash(key);
  const ref=db.collection("households").doc(householdId).collection("youtube_search_cache").doc(id);
  const owner=(Date.now().toString(36)+Math.random().toString(36).slice(2));
  let leader=false,existing=null;
  try{
   await db.runTransaction(async tx=>{const snap=await tx.get(ref),data=snap.exists?snap.data():{};existing=data;
    if(Number(data.expiresAtMs)>Date.now()&&Array.isArray(data.items))return;
    if(Number(data.leaseUntilMs||0)<Date.now()){leader=true;tx.set(ref,{queryKey:key,items:Array.isArray(data.items)?data.items:[],nextPageToken:data.nextPageToken||"",createdAtMs:data.createdAtMs||0,expiresAtMs:data.expiresAtMs||0,leaseUntilMs:Date.now()+LEASE,ownerToken:owner});}
   });
  }catch(e){console.warn("Shared YouTube cache transaction unavailable",e);return{items:existing?.items||[],nextPageToken:existing?.nextPageToken||"",fromCache:!!existing?.items?.length};}
  if(Number(existing?.expiresAtMs)>Date.now()&&Array.isArray(existing.items)){
   try{await saveLibrary(db,householdId,existing.items,q);}catch(e){console.warn("Không lưu được kho video dùng chung:",e);}
   return{items:existing.items,nextPageToken:existing.nextPageToken||"",fromCache:true};
  }
  if(leader){
   try{if(!apiKey)throw new Error("Thiếu YouTube API key");const result=await fetchPage(apiKey,q,order,pageToken);
    await ref.set({queryKey:key,items:result.items,nextPageToken:result.nextPageToken,createdAtMs:Date.now(),expiresAtMs:Date.now()+TTL,leaseUntilMs:0,ownerToken:""},{merge:true});
    try{await saveLibrary(db,householdId,result.items,q);}catch(e){console.warn("Không lưu được kho video dùng chung:",e);}
    return{...result,fromCache:false};
   }catch(e){
    try{await ref.set({leaseUntilMs:0,ownerToken:""},{merge:true});}catch(_){}
    const message=String(e&&e.message||e);
    const quota=/quotaExceeded|Quota exceeded|dailyLimitExceeded|rateLimitExceeded|Search Queries per day/i.test(message);
    if(quota){
     console.warn("YouTube API hết hạn mức tìm kiếm; chuyển sang kho video dùng chung.");
     const stale=Array.isArray(existing?.items)?existing.items.filter(v=>v&&v.id&&v.thumb):[];
     // Khi YouTube hết quota, vẫn đưa kết quả cache cũ đủ điều kiện vào kho chung.
     if(stale.length){
      try{await saveLibrary(db,householdId,stale,q);}catch(saveError){console.warn("Không lưu được video cache vào kho dùng chung:",saveError);}
      return{items:stale,nextPageToken:existing?.nextPageToken||"",fromCache:true,quotaExceeded:true};
     }
     try{
      const saved=await listLibrary({db,householdId,limit:100});
      if(saved.length)return{items:saved,nextPageToken:"",fromCache:true,quotaExceeded:true};
     }catch(libraryError){console.warn("Không đọc được kho dự phòng:",libraryError);}
     return{items:[],nextPageToken:"",fromCache:true,quotaExceeded:true};
    }
    throw e;
   }
  }
  for(let i=0;i<12;i++){await wait(1500);const snap=await ref.get({source:"server"});if(snap.exists){const d=snap.data()||{};if(Number(d.expiresAtMs)>Date.now()&&Array.isArray(d.items))return{items:d.items,nextPageToken:d.nextPageToken||"",fromCache:true};}}
  const snap=await ref.get({source:"server"}),d=snap.exists?snap.data()||{}:{};
  const waitingItems=Array.isArray(d.items)?d.items:[];try{await saveLibrary(db,householdId,waitingItems,q);}catch(e){};
  return{items:waitingItems,nextPageToken:d.nextPageToken||"",fromCache:true,waiting:true};
 }
 window.KHTVSharedYouTube={getPage,listLibrary,getLibraryPage,saveLibrary,syncCacheToLibrary};
})();