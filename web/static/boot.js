// A failed module (including any of its imports) stays failed in this
// document. Retry with a fresh module map before an editor is attached.
(() => {
  const key="rgo-opening-attempt";
  const output=document.querySelector("output");
  let pending=false;
  function failed() {
    if (pending || document.body.dataset.ready) return;
    pending=true;
    const attempt=Number(sessionStorage.getItem(key) || 0);
    if (attempt>=3 || !navigator.onLine) {
      output.textContent="Couldn’t open notes. Check your connection and reload.";
      addEventListener("online",()=>location.reload(),{once:true});
      sessionStorage.removeItem(key);
      return;
    }
    output.textContent="Couldn’t open notes. Retrying…";
    sessionStorage.setItem(key,String(attempt+1));
    setTimeout(()=>{if (!document.body.dataset.ready) location.reload();},400*2**attempt);
  }
  addEventListener("error",event=>{
    if (event.target instanceof HTMLScriptElement || event instanceof ErrorEvent) failed();
  },true);
  addEventListener("rgo-open-failed",failed);
  const ready=new MutationObserver(()=>{
    if (document.body.dataset.ready) {
      sessionStorage.removeItem(key);
      ready.disconnect();
    }
  });
  ready.observe(document.body,{attributes:true,attributeFilter:["data-ready"]});
})();
