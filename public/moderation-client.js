(function(){
  async function moderate(videos, ageProfile){
    if(ageProfile==="adult"){
      return videos.map(v=>({...v,aiModerated:true,aiModerationAge:"adult",aiModerationAt:Date.now(),aiModerationBypass:true}));
    }
    const endpoint=String(window.KHTV_MODERATION_URL||"").trim();
    if(!endpoint) throw new Error("Chưa cấu hình địa chỉ Cloudflare AI. Hãy triển khai Worker và nhập URL vào moderation-config.js.");
    const approved=[];
    const rejected=[];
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
        if(verdict&&verdict.approved===true&&(verdict.riskLevel==="low"||(ageProfile==="adult"&&verdict.riskLevel==="medium"))){
          approved.push({...v,aiModerated:true,aiModerationAge:ageProfile||"4-6",aiModerationAt:Date.now()});
        }else{
          rejected.push({id:String(v.id||""),title:String(v.title||"Video").slice(0,100),reason:String(verdict?.reason||"AI không trả lý do").slice(0,220),unavailable:!!verdict?.unavailable});
        }
      }
    }
    if(!approved.length&&rejected.length){
      const unavailable=rejected.filter(x=>x.unavailable).length;
      const examples=rejected.slice(0,3).map(x=>x.reason).join(" | ");
      throw new Error(unavailable
        ? "AI chưa thể kiểm duyệt "+unavailable+"/"+rejected.length+" video do lỗi dịch vụ: "+examples
        : "AI đã từ chối "+rejected.length+" video theo tiêu chí an toàn. Ví dụ: "+examples);
    }
    return approved;
  }
  window.KHTVModeration={moderate};
})();
