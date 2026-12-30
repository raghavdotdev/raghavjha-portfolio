/**
 * Reloads by itself when one of the page's scripts fails to download, which happens on patchy
 * mobile data. It is written into the page's HTML because the scripts it guards may be missing.
 * Waits a little longer each time and gives up after four tries, so a real fault cannot loop.
 */
export const RECOVER_SCRIPT = `(function(){
var K="afterhours:reloads",waits=[500,2000,5000,10000],busy=false;
function recover(){
  if(busy)return true;
  var now=Date.now(),t;
  try{t=JSON.parse(sessionStorage.getItem(K)||"[]").filter(function(x){return now-x<120000})}catch(e){return false}
  if(t.length>=waits.length)return false;
  busy=true;
  setTimeout(function go(){
    if(!navigator.onLine){addEventListener("online",go,{once:true});return}
    try{t.push(Date.now());sessionStorage.setItem(K,JSON.stringify(t))}catch(e){return}
    location.reload();
  },waits[t.length]);
  return true;
}
window.__recover=recover;
function tell(){
  if(!document.body||document.getElementById("reload-bar"))return;
  var d=document.createElement("div"),b=document.createElement("button");
  d.id="reload-bar";d.setAttribute("role","alert");d.textContent="Part of this page did not load. ";
  d.style.cssText="position:fixed;inset:auto 0 0;z-index:99;padding:16px;text-align:center;background:#40101f;color:#fff3ee";
  b.textContent="Reload";b.style.cssText="margin-left:12px;padding:10px 20px;border-radius:99px;background:#e8899a;color:#080506;font-weight:600";
  b.onclick=function(){location.reload()};d.appendChild(b);document.body.appendChild(d);
}
function failed(e){var s=e.target;if(s&&s.tagName==="SCRIPT"&&/\\/_next\\//.test(s.src)&&!recover())tell()}
addEventListener("error",failed,true);
// Later failures are usually harmless preloading. If one matters, the error page asks for a reload.
addEventListener("load",function(){removeEventListener("error",failed,true)});
})()`;

declare global { interface Window { __recover?: () => boolean } }

/** Only a failed download is worth retrying unasked; a genuine bug would just happen again. */
export const isDownloadError = (e: unknown) => e instanceof Error && (e.name === "ChunkLoadError" || /load(ing)? (css )?chunk|dynamically imported module/i.test(e.message));
