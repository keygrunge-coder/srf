(() => {
"use strict";
const $ = id => document.getElementById(id);
const STORE = "srf_scankirim_rpd_v1";
const today = () => new Date().toLocaleDateString("sv-SE");
const norm = v => String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const defaults = () => ({
  cfg:{url:"",key:"",device:"HP-GUDANG"},
  cache:{dicetak:[],batal:[],hariIni:{print:0,keluar:0,batal:0},updated:0},
  queue:[],history:[],date:today(),voice:true
});
let S;
try {
  const saved = JSON.parse(localStorage.getItem(STORE) || "null");
  S = Object.assign(defaults(), saved || {});
  S.cfg = Object.assign(defaults().cfg, saved?.cfg || {});
  S.cache = Object.assign(defaults().cache, saved?.cache || {});
  if (S.date !== today()) { S.date=today(); S.history=[]; }
} catch (_) { S=defaults(); }
const save = () => { try { localStorage.setItem(STORE, JSON.stringify(S)); } catch(e) { notify("Penyimpanan HP penuh", "err"); } };
let qr=null, cameraOn=false, busy=false, syncing=false, lastScan="", lastScanAt=0, lastError="";
let deferredInstall=null, notifyTimer=null;

function notify(message,type="warn") {
  const el=$("notif"); el.textContent=message; el.className="notif "+type;
  clearTimeout(notifyTimer); notifyTimer=setTimeout(()=>el.className="notif",3200);
}
function status(type,message,resi="",info="") {
  $("status").className="status "+type;
  $("statusText").textContent=message;
  $("statusResi").textContent=resi;
  $("statusInfo").textContent=info;
}
function sound(ok=true) {
  try {
    if (S.voice && "speechSynthesis" in window) {
      speechSynthesis.cancel();
      const u=new SpeechSynthesisUtterance(ok?"Berhasil masuk antrean":"Periksa nomor resi");
      u.lang="id-ID"; u.rate=1.1; speechSynthesis.speak(u);
    }
  } catch(_){}
  try { navigator.vibrate?.(ok?70:[100,60,100]); } catch(_){}
}
function validUrl(v) { return /^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec(?:\?.*)?$/i.test(String(v||"").trim()); }
function openModal(id) { $(id).classList.add("open"); render(); }
function closeModal(id) { $(id).classList.remove("open"); }
document.querySelectorAll("[data-open]").forEach(b=>b.addEventListener("click",()=>openModal(b.dataset.open)));
document.querySelectorAll("[data-close]").forEach(b=>b.addEventListener("click",()=>closeModal(b.dataset.close)));
document.querySelectorAll(".modal").forEach(m=>m.addEventListener("click",e=>{if(e.target===m)closeModal(m.id);}));
$("btnSettings").onclick=()=>{ $("url").value=S.cfg.url; $("key").value=S.cfg.key; $("device").value=S.cfg.device; openModal("settingsModal"); };
$("btnVoice").onclick=()=>{S.voice=!S.voice;save();render();if(!S.voice)try{speechSynthesis.cancel()}catch(_){}};
$("btnInstall").onclick=async()=>{if(!deferredInstall)return;deferredInstall.prompt();try{await deferredInstall.userChoice}catch(_){}deferredInstall=null;$("btnInstall").hidden=true;};
window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();deferredInstall=e;$("btnInstall").hidden=false;});

async function api(action,payload={}) {
  if(!validUrl(S.cfg.url)) throw new Error("URL Web App /exec belum benar");
  const response=await fetch(S.cfg.url,{method:"POST",mode:"cors",redirect:"follow",
    headers:{"Content-Type":"text/plain;charset=UTF-8"},
    body:JSON.stringify(Object.assign({aksi:action,kunci:S.cfg.key},payload))});
  if(!response.ok) throw new Error("HTTP "+response.status);
  const raw=await response.text(); let data;
  try{data=JSON.parse(raw)}catch(_){throw new Error("Respons Apps Script bukan JSON");}
  if(data.status==="error" || data.ok===false) throw new Error(data.message||data.pesan||"Apps Script menolak permintaan");
  return data;
}
function packageInfo(item) {
  const sku=item.sku||"", color=item.warna||"", size=item.size||"";
  return [sku,[color,size].filter(Boolean).join(" / ")].filter(Boolean).join(" • ");
}
function findPrinted(resi) { return S.cache.dicetak.find(x=>norm(x.resi)===resi); }
function findCanceled(resi) { return S.cache.batal.find(x=>norm(x.resi)===resi); }
function enqueue(raw, quiet=false) {
  const resi=norm(raw);
  if(!resi) return {ok:false,message:"Resi kosong"};
  const canceled=findCanceled(resi);
  if(canceled) {
    $("cancelResi").textContent=resi; $("alertBatal").classList.add("show");
    status("err","PAKET BATAL — JANGAN DIKIRIM",resi,packageInfo(canceled));
    return {ok:false,message:"Paket berstatus Batal"};
  }
  const found=findPrinted(resi);
  if(!found) {
    const already=S.queue.some(x=>x.resi===resi);
    if(already) return {ok:false,message:"Resi sudah ada di antrean"};
    status("err","RESI TIDAK ADA DI DAFTAR DICETAK",resi,"Perbarui data PAKET atau periksa nomor resi.");
    if(!quiet) notify("RESI TIDAK DITEMUKAN DI PAKET","err");
    sound(false); return {ok:false,message:"Resi tidak ditemukan"};
  }
  if(S.queue.some(x=>x.resi===resi) || S.history.some(x=>x.resi===resi && x.date===today())) {
    status("warn","RESI SUDAH PERNAH DIPROSES DI HP",resi,packageInfo(found));
    return {ok:false,message:"Duplikat lokal"};
  }
  const item={id:Date.now()+"-"+Math.random().toString(36).slice(2,7),resi,jenis:"KELUAR",waktu:new Date().toISOString()};
  S.queue.push(item);
  S.history.push({resi,jenis:"KELUAR",waktu:item.waktu,date:today(),hasil:"ANTREAN"});
  save(); status("ok","MASUK ANTREAN — MENUNGGU SINKRONISASI",resi,packageInfo(found));
  if(!quiet){notify("RESI MASUK ANTREAN","ok");sound(true);}
  render(); scheduleSync(); return {ok:true};
}
function onScan(raw) {
  const code=norm(raw), now=Date.now();
  if(!code || (code===lastScan && now-lastScanAt<2200)) return;
  lastScan=code;lastScanAt=now;enqueue(raw);
}
function parseMass(text) {
  return [...new Set(String(text||"").split(/[\r\n,;\s]+/).map(norm).filter(Boolean))];
}
$("manual").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();onScan(e.target.value);e.target.value="";}});
$("massText").addEventListener("input",()=>{$("massCount").textContent=parseMass($("massText").value).length+" resi unik";});
$("massProcess").onclick=()=>{
  const list=parseMass($("massText").value);let added=0,skipped=0;
  list.forEach(x=>{if(enqueue(x,true).ok)added++;else skipped++;});
  $("massResult").textContent=`Masuk antrean: ${added}. Dilewati / perlu pemeriksaan: ${skipped}.`;
  notify(`${added} RESI MASUK ANTREAN`,added?"ok":"warn");
};

let syncTimer=null;
function scheduleSync(){clearTimeout(syncTimer);syncTimer=setTimeout(()=>sync(false),1200);}
function resultList(response) {
  if(Array.isArray(response.hasil)) return response.hasil;
  if(Array.isArray(response.results)) return response.results;
  return [];
}
function resultResi(r) { return norm(r.resi||r.nomorResi||r.noResi||""); }
function resultState(r) { return String(r.status||r.hasil||r.kode||"").toLowerCase(); }
function isConfirmed(r) {
  const s=resultState(r);
  return ["ok","success","berhasil","keluar","duplikat","duplicate"].includes(s) ||
    r.ok===true || r.duplikat===true;
}
async function sync(manual=false) {
  if(syncing) return;
  if(!S.queue.length){if(manual)notify("ANTREAN KOSONG","warn");return;}
  if(!navigator.onLine){if(manual)notify("OFFLINE — ANTREAN DISIMPAN DI HP","warn");return;}
  if(!validUrl(S.cfg.url)){if(manual){notify("ISI URL DI PENGATURAN","err");openModal("settingsModal");}return;}
  syncing=true; $("btnSync").disabled=true;$("syncQueue").disabled=true;
  try {
    const batch=S.queue.slice(0,100);
    const response=await api("scan",{items:batch.map(x=>({resi:x.resi,jenis:"KELUAR",waktu:x.waktu,perangkat:S.cfg.device}))});
    const results=resultList(response);
    if(!results.length) throw new Error("Respons tidak berisi hasil per resi. Antrean dipertahankan agar tidak kehilangan data.");
    const byResi=new Map(results.map(r=>[resultResi(r),r]));
    const confirmed=new Set();
    const failed=[];
    for(const item of batch){
      const r=byResi.get(item.resi);
      if(r && isConfirmed(r)) confirmed.add(item.id);
      else failed.push({resi:item.resi,reason:r?(r.pesan||r.message||r.status||"Belum dikonfirmasi backend"):"Tidak ada hasil untuk resi ini"});
    }
    S.queue=S.queue.filter(x=>!confirmed.has(x.id));
    S.history.forEach(h=>{if(confirmed.has(batch.find(x=>x.resi===h.resi)?.id))h.hasil="TERKIRIM";});
    save();lastError=failed.length?failed.map(x=>x.resi+": "+x.reason).join("; "):"";
    if(failed.length) {
      status("warn","SEBAGIAN / BELUM TERKONFIRMASI",`${confirmed.size} berhasil • ${failed.length} tertahan`,failed.slice(0,3).map(x=>x.resi).join(", "));
      if(manual)notify(`${confirmed.size} TERKIRIM • ${failed.length} TETAP DI ANTREAN`,"warn");
    } else {
      status("ok","SEMUA HASIL DIKONFIRMASI SERVER",`${confirmed.size} resi`,"Antrean berhasil disinkronkan.");
      if(manual)notify(`${confirmed.size} RESI TERKIRIM`,"ok");
    }
    await refresh(true);
  } catch(e) {
    lastError=e.message;
    if(manual)notify("SYNC GAGAL: "+e.message,"err");
    status("err","SINKRONISASI GAGAL","",e.message);
  } finally {
    syncing=false;$("btnSync").disabled=false;$("syncQueue").disabled=false;render();
    if(S.queue.length && !lastError) scheduleSync();
  }
}
$("btnSync").onclick=()=>sync(true);$("syncQueue").onclick=()=>sync(true);

async function refresh(silent=false) {
  if(!navigator.onLine || !validUrl(S.cfg.url)) return;
  try {
    const data=await api("ambil_scanner",{hari:3});
    S.cache={
      dicetak:Array.isArray(data.dicetak)?data.dicetak:(data.cache?.dicetak||[]),
      batal:Array.isArray(data.batal)?data.batal:(data.cache?.batal||[]),
      hariIni:data.hariIni||data.cache?.hariIni||S.cache.hariIni,
      updated:Date.now()
    };
    lastError="";save();render();
    if(!silent)notify("DATA PAKET DIPERBARUI","ok");
  } catch(e) {
    lastError=e.message;render();if(!silent)notify("GAGAL MEMPERBARUI: "+e.message,"err");
  }
}
$("saveSettings").onclick=()=>{
  const inputUrl=$("url").value.trim();
  if(inputUrl && !validUrl(inputUrl)){$("settingsInfo").textContent="URL harus berupa URL Web App Google Apps Script yang berakhiran /exec.";return;}
  // Kolom URL kosong tidak menghapus URL yang sudah tersimpan.
  const url=inputUrl || S.cfg.url;
  S.cfg={url,key:$("key").value.trim(),device:$("device").value.trim()||"HP-GUDANG"};
  save();
  $("url").value=S.cfg.url;
  $("settingsInfo").textContent="Pengaturan tersimpan.";
  closeModal("settingsModal");
  if(validUrl(S.cfg.url)){status("warn","URL tersimpan. Tekan KAMERA OFF untuk mulai scan.");refresh(false);}
  else {status("warn","URL belum diisi. Kamera tetap bisa dipakai, tetapi sinkronisasi belum tersedia.");}
  render();
};
$("testConnection").onclick=async()=>{
  const url=$("url").value.trim();
  if(!validUrl(url)){$("settingsInfo").textContent="URL /exec belum valid.";return;}
  S.cfg={url,key:$("key").value.trim(),device:$("device").value.trim()||"HP-GUDANG"};save();
  $("settingsInfo").textContent="Menguji koneksi...";
  try{const d=await api("ambil_scanner",{hari:3});$("settingsInfo").textContent=`Terhubung. ${((d.dicetak||d.cache?.dicetak)||[]).length} paket Dicetak tersedia.`;await refresh(true);}
  catch(e){$("settingsInfo").textContent="Gagal: "+e.message;}
};

async function startCamera() {
  if(!window.isSecureContext || !navigator.mediaDevices?.getUserMedia){
    notify("KAMERA BUTUH HTTPS ATAU IZIN BROWSER","err");
    status("err","AKSES KAMERA TIDAK TERSEDIA","","Buka aplikasi melalui HTTPS dan izinkan kamera.");
    return;
  }
  if(typeof Html5Qrcode==="undefined"){
    notify("LIBRARY KAMERA BELUM TERSEDIA","err");
    status("err","LIBRARY KAMERA BELUM TERMUAT","","Periksa internet lalu muat ulang aplikasi.");
    return;
  }
  if(cameraOn||busy)return;
  busy=true;$("btnCamera").disabled=true;
  $("overlay").hidden=false;
  $("overlay").firstChild.textContent="MENYIAPKAN KAMERA";
  $("overlayHint").textContent="Meminta akses dan mencari webcam...";
  try {
    // Minta izin dahulu agar Chrome membuka label perangkat kamera.
    let devices=[];
    const permissionStream=await navigator.mediaDevices.getUserMedia({video:true,audio:false});
    permissionStream.getTracks().forEach(t=>t.stop());
    devices=await Html5Qrcode.getCameras();
    if(!devices || !devices.length) throw new Error("Chrome tidak menemukan perangkat kamera (videoinput).");

    // Laptop umumnya hanya punya satu webcam. HP diprioritaskan kamera belakang.
    const preferred=devices.find(d=>/back|rear|environment|belakang/i.test(d.label||"")) || devices[0];
    qr=qr||new Html5Qrcode("reader",{formatsToSupport:[
      Html5QrcodeSupportedFormats.CODE_128,Html5QrcodeSupportedFormats.CODE_39,
      Html5QrcodeSupportedFormats.CODE_93,Html5QrcodeSupportedFormats.QR_CODE
    ],verbose:false});
    const width=Math.max(220,Math.min(window.innerWidth-40,360));
    const config={fps:12,qrbox:{width,height:145},aspectRatio:1.777,disableFlip:true};
    try {
      await qr.start(preferred.id,config,decoded=>onScan(decoded),()=>{});
    } catch(firstError) {
      // Fallback bila ID kamera tidak diterima browser/perangkat.
      const fallbackMode=/back|rear|environment|belakang/i.test(preferred.label||"")?"environment":"user";
      await qr.start({facingMode:fallbackMode},config,decoded=>onScan(decoded),()=>{});
    }
    cameraOn=true;
    $("overlay").hidden=true;
    $("btnCamera").textContent="KAMERA ON";$("btnCamera").className="hbtn green";
    // Paksa elemen video hasil library tampil di area pembaca.
    document.querySelectorAll("#reader video").forEach(v=>{
      v.style.setProperty("display","block","important");
      v.style.setProperty("visibility","visible","important");
      v.style.setProperty("opacity","1","important");
      v.style.setProperty("width","100%","important");
      v.style.setProperty("height","100%","important");
      v.style.setProperty("object-fit","cover","important");
      v.setAttribute("playsinline","");
      v.play().catch(()=>{});
    });
    status("ok","KAMERA AKTIF — MODE KELUAR",preferred.label||"Webcam terhubung");
  } catch(e) {
    const msg=String(e?.message||e||"Gagal membuka kamera");
    const lower=msg.toLowerCase();
    let help="Tutup aplikasi lain yang memakai webcam, lalu periksa izin kamera Chrome.";
    if(lower.includes("permission")||lower.includes("denied")||lower.includes("notallowed")) help="Izin kamera ditolak. Izinkan kamera untuk situs SRF di pengaturan Chrome.";
    else if(lower.includes("notfound")||lower.includes("no camera")||lower.includes("videoinput")) help="Chrome tidak mendeteksi webcam. Periksa kamera di pengaturan perangkat.";
    else if(lower.includes("secure")||lower.includes("https")) help="Buka aplikasi melalui alamat HTTPS.";
    notify("KAMERA GAGAL: "+msg,"err");
    status("err","TIDAK DAPAT MEMBUKA KAMERA","",help+" "+msg);
    $("overlay").hidden=false;
    $("overlay").firstChild.textContent="KAMERA GAGAL";
    $("overlayHint").textContent=msg;
  } finally {
    busy=false;$("btnCamera").disabled=false;$("btnFlash").disabled=!cameraOn;
  }
}
async function stopCamera() {
  if(!cameraOn||busy)return;busy=true;
  try{await qr.stop();}catch(_){}
  cameraOn=false;busy=false;$("overlay").hidden=false;$("btnCamera").textContent="KAMERA OFF";$("btnCamera").className="hbtn red";$("btnFlash").disabled=true;
  status("warn","KAMERA DIMATIKAN");
}
$("btnCamera").onclick=()=>cameraOn?stopCamera():startCamera();
$("btnFlash").onclick=async()=>{
  try{const torch=qr.getRunningTrackCameraCapabilities().torchFeature();if(!torch.isSupported())throw Error();
    const enabled=$("btnFlash").dataset.on!=="1";await torch.apply(enabled);$("btnFlash").dataset.on=enabled?"1":"0";$("btnFlash").textContent=enabled?"FLASH ON":"FLASH";
  }catch(_){notify("FLASH TIDAK DIDUKUNG PERANGKAT","warn");}
};
$("cancelOk").onclick=()=>$("alertBatal").classList.remove("show");
$("historySearch").addEventListener("input",render);
$("clearHistory").onclick=()=>{if(confirm("Hapus riwayat lokal hari ini? Antrean belum terkirim tidak dihapus.")){S.history=[];save();render();}};
function itemHtml(x,extra="") {
  return `<div class="item"><b>${esc(x.resi)}</b><div class="meta">${esc(x.platform||"")} ${esc(x.sku||"")} ${esc(x.warna||"")} ${esc(x.size||"")} ${x.qty?` • Qty ${esc(x.qty)}`:""} ${extra}</div></div>`;
}
function render() {
  const c=S.cache, h=c.hariIni||{};
  const queued=new Set(S.queue.map(x=>x.resi));
  const pending=(c.dicetak||[]).filter(x=>!queued.has(norm(x.resi)));
  $("nPrint").textContent=h.print??c.dicetak.length;
  $("nOut").textContent=h.keluar??0;
  $("nCancel").textContent=h.batal??c.batal.length;
  $("nPending").textContent=pending.length;
  $("qCount").textContent=S.queue.length;$("pCount").textContent=pending.length;$("cCount").textContent=c.batal.length;
  $("pillNet").textContent=navigator.onLine?"ONLINE":"OFFLINE";$("pillNet").className="net"+(navigator.onLine?"":" off");
  $("btnVoice").textContent=S.voice?"SUARA ON":"SUARA OFF";$("btnVoice").className="hbtn "+(S.voice?"green":"");
  $("btnCamera").disabled=false;
  $("queueList").innerHTML=S.queue.length?S.queue.map(x=>itemHtml(x,`<br>Menunggu sync • ${new Date(x.waktu).toLocaleTimeString("id-ID")}`)).join(""):'<div class="empty">Antrean kosong.</div>';
  $("pendingList").innerHTML=pending.length?pending.map(x=>itemHtml(x,"<br>Status: Dicetak")).join(""):'<div class="empty">Tidak ada paket Dicetak yang menunggu scan.</div>';
  $("cancelList").innerHTML=c.batal.length?c.batal.map(x=>itemHtml(x,"<br><b style=\"color:#b91c1c\">BATAL — JANGAN DIKIRIM</b>")).join(""):'<div class="empty">Tidak ada paket batal pada cache.</div>';
  const q=norm($("historySearch").value);
  const hist=S.history.filter(x=>!q||norm(x.resi).includes(q)).slice(-250).reverse();
  $("historyList").innerHTML=hist.length?hist.map(x=>itemHtml(x,`<br>${esc(x.hasil||"ANTREAN")} • ${new Date(x.waktu).toLocaleTimeString("id-ID")}`)).join(""):'<div class="empty">Belum ada riwayat scan.</div>';
}
window.addEventListener("online",()=>{render();refresh(true);sync(false);});
window.addEventListener("offline",render);
$("url").value=S.cfg.url;$("key").value=S.cfg.key;$("device").value=S.cfg.device;
$("btnCamera").disabled=false;
$("overlayHint").textContent=validUrl(S.cfg.url)?"Kamera siap. URL Apps Script digunakan untuk sinkronisasi.":"Kamera bisa digunakan tanpa URL. Isi URL Apps Script di ATUR untuk sinkronisasi.";
if(!validUrl(S.cfg.url)) openModal("settingsModal");
if("serviceWorker" in navigator){
  navigator.serviceWorker.register("./sw.js").then(()=>{$("swInfo").textContent="Service Worker aktif. File aplikasi dapat disimpan untuk akses offline.";}).catch(e=>{$("swInfo").textContent="Service Worker gagal: "+e.message;});
}else $("swInfo").textContent="Browser tidak mendukung Service Worker.";
render();
if(validUrl(S.cfg.url))refresh(true);
setInterval(()=>{if(document.hidden||!navigator.onLine)return;if(S.queue.length)sync(false);else if(Date.now()-S.cache.updated>90000)refresh(true);},15000);
})();