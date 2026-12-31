/* Kids Home TV: shared YouTube search cache, scoped to one paired household. */
(function(){
  const CACHE_TTL_MS=6*60*60*1000;
  function durationSeconds(value){
    const m=String(value||"").match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
    return m?(Number(m[1]||0)*3600+Number(m[2]||0)*60+Number(m[3]||0)):0;
  }
  function isShort(title){return /(^|\s)#shorts?(\b|$)/i.test(String(title||""));}
  async function cacheId(value){
    const bytes=new TextEncoder().encode(value);
    if(window.crypto&&crypto.subtle){
      const digest=await crypto.subtle.digest("SHA-256",bytes);
      return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
    }
    let binary="";for(const b of bytes)binary+=String.fromCharCode(b);
    return btoa(binary).replace(/[^a-zA-Z0-9]/g,"").slice(0,120);
  }
  async function getPage({db,householdId,apiKey,query,order="relevance",pageToken=""}){
    const q=String(query||"").trim();
    if(!db||!householdId)throw new Error("Thiết bị chưa kết nối hộ gia đình để dùng tìm kiếm chung.");
    if(!q) return {items:[],nextPageToken:"",fromCache:false};
    const key=JSON.stringify({v:1,q:q.toLocaleLowerCase(),order,regionCode:"KR",relevanceLanguage:"vi",pageToken:pageToken||""});
    const id=await cacheId(key);
    const ref=db.collection("households").doc(householdId).collection("youtube_search_cache").doc(id);
    try{
      const snap=await ref.get({source:"server"});
      if(snap.exists){
        const saved=snap.data()||{};
        if(Number(saved.expiresAtMs)>Date.now()&&Array.isArray(saved.items)){
          return {items:saved.items,nextPageToken:saved.nextPageToken||"",fromCache:true};
        }
      }
    }catch(e){console.warn("Kids Home TV: shared cache read unavailable; using YouTube API.",e);}
    const searchUrl=new URL("https://www.googleapis.com/youtube/v3/search");
    const params={part:"snippet",type:"video",maxResults:"25",safeSearch:"strict",regionCode:"KR",relevanceLanguage:"vi",order,q,key:apiKey};
    if(pageToken)params.pageToken=pageToken;
    searchUrl.search=new URLSearchParams(params).toString();
    const sr=await fetch(searchUrl,{cache:"no-store"});
    const sd=await sr.json();
    if(!sr.ok)throw new Error(sd.error?.message||"YouTube search.list failed");
    const ids=(sd.items||[]).map(x=>x.id&&x.id.videoId).filter(Boolean);
    let items=[];
    if(ids.length){
      const detailsUrl=new URL("https://www.googleapis.com/youtube/v3/videos");
      detailsUrl.search=new URLSearchParams({part:"snippet,contentDetails",id:ids.join(","),key:apiKey}).toString();
      const dr=await fetch(detailsUrl,{cache:"no-store"});
      const dd=await dr.json();
      if(!dr.ok)throw new Error(dd.error?.message||"YouTube videos.list failed");
      items=(dd.items||[]).map(v=>{
        const sn=v.snippet||{},thumbs=sn.thumbnails||{};
        return {id:v.id,title:sn.title||"Video YouTube",channel:sn.channelTitle||"",channelId:sn.channelId||"",thumb:(thumbs.high||thumbs.medium||thumbs.default||{}).url||"",durationSeconds:durationSeconds(v.contentDetails&&v.contentDetails.duration),url:"https://www.youtube.com/watch?v="+v.id};
      }).filter(v=>v.thumb&&!isShort(v.title));
    }
    const payload={items,nextPageToken:sd.nextPageToken||"",queryKey:key,createdAtMs:Date.now(),expiresAtMs:Date.now()+CACHE_TTL_MS};
    try{await ref.set(payload);}catch(e){console.warn("Kids Home TV: shared cache write unavailable.",e);}
    return {items:payload.items,nextPageToken:payload.nextPageToken,fromCache:false};
  }
  window.KHTVSharedYouTube={getPage};
})();