/* Kids Home TV: one shared YouTube fetch per household/query/page, cached for 6 hours. */
(function(){
 const TTL=6*60*60*1000, LEASE=90000;
 function seconds(v){const m=String(v||"").match(/^PT(?:(\\d+)H)?(?:(\\d+)M)?(?:(\\d+)S)?$/);return m?Number(m[1]||0)*3600+Number(m[2]||0)*60+Number(m[3]||0):0;}
 function short(t){return /(^|\\s)#shorts?(\\b|$)/i.test(String(t||""));}
 async function hash(v){const b=new TextEncoder().encode(v),d=await crypto.subtle.digest("SHA-256",b);return Array.from(new Uint8Array(d),x=>x.toString(16).padStart(2,"0")).join("");}
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 async function fetchPage(apiKey,q,order,token){
  const p={part:"snippet",type:"video",maxResults:"25",safeSearch:"strict",regionCode:"KR",relevanceLanguage:"vi",order,q,key:apiKey};
  if(token)p.pageToken=token;
  const u=new URL("https://www.googleapis.com/youtube/v3/search");u.search=new URLSearchParams(p);
  const r=await fetch(u,{cache:"no-store"}),d=await r.json();if(!r.ok)throw new Error(d.error?.message||"YouTube search.list failed");
  const ids=(d.items||[]).map(x=>x.id?.videoId).filter(Boolean);let items=[];
  if(ids.length){const v=new URL("https://www.googleapis.com/youtube/v3/videos");v.search=new URLSearchParams({part:"snippet,contentDetails",id:ids.join(","),key:apiKey});
   const vr=await fetch(v,{cache:"no-store"}),vd=await vr.json();if(!vr.ok)throw new Error(vd.error?.message||"YouTube videos.list failed");
   items=(vd.items||[]).map(x=>{const s=x.snippet||{},t=s.thumbnails||{};return{id:x.id,title:s.title||"Video YouTube",channel:s.channelTitle||"",channelId:s.channelId||"",thumb:(t.high||t.medium||t.default||{}).url||"",durationSeconds:seconds(x.contentDetails?.duration),url:"https://www.youtube.com/watch?v="+x.id};}).filter(x=>x.thumb&&!short(x.title));
  }
  return {items,nextPageToken:d.nextPageToken||""};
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
  if(Number(existing?.expiresAtMs)>Date.now()&&Array.isArray(existing.items))return{items:existing.items,nextPageToken:existing.nextPageToken||"",fromCache:true};
  if(leader){
   try{if(!apiKey)throw new Error("Thiếu YouTube API key");const result=await fetchPage(apiKey,q,order,pageToken);
    await ref.set({queryKey:key,items:result.items,nextPageToken:result.nextPageToken,createdAtMs:Date.now(),expiresAtMs:Date.now()+TTL,leaseUntilMs:0,ownerToken:""},{merge:true});
    return{...result,fromCache:false};
   }catch(e){try{await ref.set({leaseUntilMs:0,ownerToken:""},{merge:true});}catch(_){}throw e;}
  }
  for(let i=0;i<12;i++){await wait(1500);const snap=await ref.get({source:"server"});if(snap.exists){const d=snap.data()||{};if(Number(d.expiresAtMs)>Date.now()&&Array.isArray(d.items))return{items:d.items,nextPageToken:d.nextPageToken||"",fromCache:true};}}
  const snap=await ref.get({source:"server"}),d=snap.exists?snap.data()||{}:{};
  return{items:Array.isArray(d.items)?d.items:[],nextPageToken:d.nextPageToken||"",fromCache:true,waiting:true};
 }
 window.KHTVSharedYouTube={getPage};
})();