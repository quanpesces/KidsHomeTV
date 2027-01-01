(function(){
  async function moderate(videos, ageProfile){
    const endpoint=String(window.KHTV_MODERATION_URL||"").trim();
    if(!endpoint) throw new Error("Chưa cấu hình địa chỉ Cloudflare AI. Hãy triển khai Worker và nhập URL vào moderation-config.js.");
    const approved=[];
    for(let offset=0;offset<videos.length;offset+=8){
      const chunk=videos.slice(offset,offset+8);
      const auth = window.firebase && firebase.apps.length ? firebase.auth() : null;
      const user = auth && auth.currentUser;
      if(!user) throw new Error("Chưa đăng nhập Firebase. Hãy tải lại ứng dụng rồi thử lại.");
      const idToken = await user.getIdToken();
      const response=await fetch(endpoint,{
        method:"POST",
        headers:{"Content-Type":"application/json","Authorization":"Bearer "+idToken},
        body:JSON.stringify({ageProfile:ageProfile||"4-6",videos:chunk.map(v=>({
          id:String(v.id||""),
          title:String(v.title||"").slice(0,300),
          channel:String(v.channel||"").slice(0,200),
          thumb:String(v.thumb||"")
        }))})
      });
      const data=await response.json();
      if(!response.ok) throw new Error(data.error||"Cloudflare AI moderation failed");
      if(!Array.isArray(data.results)||data.results.length!==chunk.length) throw new Error("Kết quả kiểm duyệt AI không đầy đủ.");
      const byId=new Map(data.results.map(x=>[String(x.id),x]));
      for(const v of chunk){
        const verdict=byId.get(String(v.id));
        if(verdict&&verdict.approved===true&&verdict.riskLevel==="low")
          approved.push({...v,aiModerated:true,aiModerationAge:ageProfile||"4-6",aiModerationAt:Date.now()});
      }
    }
    return approved;
  }
  window.KHTVModeration={moderate};
})();
