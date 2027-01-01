(function(){
  function bind(){
    var button=document.getElementById('tvCodeSubmit');
    var input=document.getElementById('tvPairCode');
    var status=document.getElementById('tvCodeStatus');
    if(!button||button.dataset.pairBootstrapBound==='1')return;
    button.dataset.pairBootstrapBound='1';
    button.removeAttribute('onclick');
    button.addEventListener('click',function(){
      var code=(input&&input.value||'').trim();
      if(!code){if(status)status.textContent='Vui lòng nhập ID TV.';if(input)input.focus();return;}
      if(typeof window.submitTVCode==='function'){
        Promise.resolve(window.submitTVCode()).catch(function(e){if(status)status.textContent='Lỗi ghép nối: '+(e&&e.message||e);});
      }else{
        if(status)status.textContent='Lỗi: tập lệnh ghép nối chính không khởi động. Hãy gửi ảnh này cho hỗ trợ.';
      }
    });
    if(input)input.addEventListener('input',function(){if(status)status.textContent='Đã nhận ID: '+input.value.trim();});
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bind);else bind();
})();