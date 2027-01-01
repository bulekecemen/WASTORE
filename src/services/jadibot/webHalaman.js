/** Halaman web jadibot: satu dokumen HTML tanpa pustaka luar. Data dari /api diisi lewat textContent. */
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const STYLE = `
@font-face{font-family:Poppins;font-weight:500;src:url(/f500.woff2) format('woff2');font-display:swap}
@font-face{font-family:Poppins;font-weight:700;src:url(/f700.woff2) format('woff2');font-display:swap}
:root{color-scheme:dark;--bg:#0a0e2a;--panel:#141a42;--line:#2c3570;--ink:#f1f4ff;--soft:#b3bce6;--aksi:#35e4ea;--pink:#f06be0}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:500 16px/1.55 Poppins,system-ui,sans-serif;overflow-x:clip}
[hidden]{display:none!important}
h1,h2,h3,p{margin:0}
h1{font-size:clamp(30px,5vw,48px);line-height:1.08;text-wrap:balance}
h2{font-size:24px;line-height:1.2}h3{font-size:20px;line-height:1.25;overflow-wrap:anywhere}
.soft{color:var(--soft)}small{font-size:14px;color:var(--soft)}
header{position:relative;min-height:min(52vh,460px);display:flex;align-items:flex-end;background:#10164a url(/gambar) 50% 18%/cover}
header::after{content:"";position:absolute;inset:0;background:linear-gradient(#0a0e2a00 35%,#0a0e2a 98%)}
header>div{position:relative;z-index:1;display:grid;gap:8px;padding-top:180px}
header p{max-width:34em}
.lebar{width:min(1080px,100%);margin-inline:auto;padding-inline:max(18px,4vw)}
main{display:grid;gap:36px;padding-block:28px 56px}
.dua{display:grid;gap:28px;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);align-items:start}
.panel{background:var(--panel);border-radius:18px;padding:clamp(18px,3vw,28px);display:grid;gap:18px}
form{display:grid;gap:18px}
label,legend{display:block;font-weight:700;padding:0;margin-bottom:6px}
fieldset{border:0;margin:0;padding:0}
input[type=text],input[type=tel]{width:100%;min-height:50px;border:1px solid var(--line);border-radius:12px;background:#0c1135;color:var(--ink);font:inherit;padding:10px 14px}
input#kode{font-size:26px;letter-spacing:.3em;font-weight:700}
button{min-height:48px;border:0;border-radius:12px;padding:10px 20px;font:700 16px/1.2 Poppins,system-ui,sans-serif;background:var(--aksi);color:#05212b;cursor:pointer}
button.dua2{background:#26307066;color:var(--ink);box-shadow:inset 0 0 0 1px var(--line)}
button.polos{background:none;color:var(--aksi);padding-inline:0;min-height:44px}
button:disabled{opacity:.55;cursor:default}
:focus-visible{outline:3px solid var(--pink);outline-offset:2px}
.baris{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.jauh{justify-content:space-between}
.pilih{display:grid;gap:8px;grid-template-columns:repeat(auto-fit,minmax(140px,1fr))}
.pilih label{position:relative;margin:0;font-weight:500;cursor:pointer}
.pilih input{position:absolute;opacity:0;inset:0}
.pilih span{display:block;height:100%;padding:12px 14px;border-radius:12px;box-shadow:inset 0 0 0 1px var(--line)}
.pilih b{display:block}
.pilih input:checked+span{box-shadow:inset 0 0 0 2px var(--aksi);background:#35e4ea1c}
.pilih input:focus-visible+span{outline:3px solid var(--pink);outline-offset:2px}
.chat{background:#0b141a;border-radius:18px;padding:18px;display:grid;gap:10px}
.balon{justify-self:start;max-width:100%;background:#202c33;color:#e9edef;border-radius:0 12px 12px;padding:12px 14px;font-size:15px;line-height:1.6;overflow-wrap:anywhere}
.balon .kaki{display:block;margin-top:10px;color:#9fb0ba;font-size:14px}
.aku{justify-self:end;background:#005c4b;border-radius:12px 0 12px 12px}
#dalam{display:grid;gap:40px}#dalam>section:first-child{display:grid;gap:16px}
#daftar{display:grid;gap:16px}
.kode{font-size:clamp(30px,9vw,46px);font-weight:700;letter-spacing:.06em;color:var(--aksi);line-height:1.1;font-variant-numeric:tabular-nums}
.qr{width:min(260px,100%);border-radius:12px;background:#fff;padding:8px;display:block}
.tanda{font-weight:700;font-size:14px;padding:4px 12px;border-radius:99px;background:#26307080;color:var(--soft)}
.tanda.nyala{background:var(--aksi);color:#05212b}.tanda.perlu{background:var(--pink);color:#2c0529}
a{color:var(--aksi)}
ol{margin:0;padding-left:1.3em}
#pesan{position:fixed;left:16px;right:16px;bottom:16px;z-index:9;margin:auto;width:fit-content;max-width:min(520px,calc(100% - 32px));padding:12px 18px;border-radius:12px;background:var(--ink);color:#10143a}
#pesan.salah{background:#ffd7f8;color:#4d0a45}
dialog{border:0;border-radius:18px;background:var(--panel);color:var(--ink);width:min(480px,calc(100% - 32px));padding:24px}
dialog::backdrop{background:#050717cc}
footer{border-top:1px solid var(--line);padding-block:22px 40px}
@media(max-width:780px){.dua{grid-template-columns:minmax(0,1fr)}header{min-height:330px;background-position:9% 20%}}
@media(prefers-reduced-motion:no-preference){button{transition:filter .15s}button:hover:enabled{filter:brightness(1.1)}}
`;

// Dijalankan di browser; INFO disisipkan oleh server.
const SCRIPT = `{
const $=(id)=>document.getElementById(id);
const el=(tag,props={},...kids)=>{const n=Object.assign(document.createElement(tag),props);n.append(...kids.filter((k)=>k||k===0));return n};
let data=null,jeda=0,terakhir='',pesanTimer=0,bayarNomor='',namaNomor='',buktiNomor='',selisih=0;
const pesan=(teks,salah)=>{const p=$('pesan');p.textContent=teks;p.className=salah?'salah':'';p.hidden=false;clearTimeout(pesanTimer);pesanTimer=setTimeout(()=>{p.hidden=true},salah?7000:4000)};
const api=async(jalur,isi)=>{
  let r;
  const opsi=isi===undefined?{}:{method:'POST',headers:{'x-jadibot-web':'1'},body:isi instanceof Blob?isi:JSON.stringify(isi)};
  try{r=await fetch('/api/'+jalur,opsi)}catch{throw new Error('Tidak bisa terhubung ke server.')}
  const j=await r.json().catch(()=>({}));
  if(!r.ok){const e=new Error(j.error||'Terjadi kesalahan.');e.status=r.status;throw e}
  return j};
const aksi=async(tombol,kerja)=>{
  if(tombol)tombol.disabled=true;
  try{return await kerja()}catch(e){if(e.status===401&&data)keluar();pesan(e.message,true)}finally{if(tombol)tombol.disabled=false}};
const ubah=(tombol,jalur,isi,sukses)=>aksi(tombol,async()=>{terima(await api(jalur,isi));if(sukses)pesan(sukses);return true});
const waktu=(ms)=>new Date(ms).toLocaleString('id-ID',{day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'});
const pilihan=(form,nama)=>form.querySelector('input[name='+nama+']:checked')?.value||'';

function contoh(){
  const nama=$('nama').value.trim()||INFO.nama,trial=pilihan($('buat'),'paket')==='trial';
  $('c-nama').textContent=nama;$('c-judul').textContent=nama.toUpperCase();
  $('c-kaki').textContent=trial||!$('nama').value.trim()?INFO.footer:'© '+nama;
  $('c-ket').textContent=trial?'Saat trial, menu memakai nama botmu. Watermark di bawah menu dan di stiker tetap '+INFO.nama+'.':'Dengan paket, watermark di menu dan stiker ikut memakai nama botmu.'}

function keluar(){data=null;terakhir='';clearTimeout(jeda);$('dalam').hidden=true;$('luar').hidden=false;$('form-kode').hidden=true;$('form-nomor').hidden=false}

const KET={aktif:['Menyala','nyala'],menyambung:['Menyambung',''],menautkan:['Menunggu ditautkan','perlu'],'belum-tertaut':['Belum ditautkan','perlu'],'pilih-paket':['Pilih paket','perlu'],berhenti:['Dihentikan',''],dihentikan:['Dihentikan owner',''],habis:['Masa aktif habis','perlu'],belum:['Belum aktif','']};

function kartu(b){
  const tombol=(teks,kerja,kelas='dua2')=>el('button',{type:'button',className:kelas,textContent:teks,onclick:(e)=>kerja(e.currentTarget)});
  const [ket,warna]=KET[b.status]||[b.status,''];
  const isi=[el('div',{className:'baris jauh'},el('h3',{textContent:b.nama}),el('span',{className:'tanda '+warna,textContent:ket})),
    el('p',{className:'soft'},'Nomor '+b.nomor,b.paket?' · '+b.paket:'',b.sampai>data.sekarang?' · aktif sampai '+waktu(b.sampai):'')];
  const t=b.tautan;
  if(t&&b.status==='menautkan'){
    if(t.kode)isi.push(el('p',{className:'kode',textContent:t.kode}),el('small',{id:'sisa-'+b.nomor}),
      el('ol',{},el('li',{textContent:'Buka WhatsApp nomor '+b.nomor+', lalu Setelan, Perangkat Tertaut.'}),el('li',{textContent:'Pilih Tautkan Perangkat, lalu Tautkan dengan nomor telepon.'}),el('li',{textContent:'Masukkan kode di atas.'})),
      tombol('Salin kode',()=>navigator.clipboard?navigator.clipboard.writeText(t.kode.replace('-','')).then(()=>pesan('Kode disalin.'),()=>pesan('Salin kodenya secara manual.',true)):pesan('Salin kodenya secara manual.',true)));
    else if(t.qr)isi.push(el('img',{className:'qr',alt:'Kode QR untuk menautkan bot',src:'/api/qr?nomor='+b.nomor+'&v='+t.qr}),el('p',{textContent:'Buka WhatsApp nomor '+b.nomor+', lalu Setelan, Perangkat Tertaut, Tautkan Perangkat. Arahkan kamera ke QR ini.'}));
    else isi.push(el('p',{textContent:t.mode==='restore'?'Berhasil ditautkan, sedang menyambung.':'Menyiapkan, tunggu beberapa detik.'}));
  }
  if(b.status==='menyambung')isi.push(el('p',{textContent:'Bot sedang menyambung ke WhatsApp.'}));
  if(b.status==='aktif')isi.push(el('p',{},'Kirim ',el('b',{textContent:b.prefix+'menu'}),' ke nomor bot untuk mulai. Watermark: '+b.watermark));
  if(b.status==='dihentikan')isi.push(el('p',{textContent:'Hubungi owner untuk menyalakannya lagi.'}));
  if(b.tunggu>0)isi.push(el('p',{textContent:'Terlalu banyak percobaan. Coba lagi dalam '+Math.ceil(b.tunggu/60000)+' menit.'}));
  if(b.order?.otomatis)isi.push(el('div',{},el('p',{},el('b',{textContent:'Bayar '+b.order.harga}),' untuk '+b.order.paket+' dengan QRIS. Nominal di aplikasi bisa ditambah biaya layanan. Paket aktif otomatis setelah pembayaran masuk.'),el('small',{textContent:'ID order: '+b.order.id})),
    el('img',{className:'qr',alt:'QRIS untuk membayar '+b.order.paket,src:'/api/qris?nomor='+b.nomor+'&v='+b.order.id}),
    b.order.link&&el('a',{href:b.order.link,target:'_blank',rel:'noopener noreferrer',textContent:'Buka halaman pembayaran'}));
  else if(b.order)isi.push(b.order.bukti?el('p',{textContent:'Bukti pembayaran '+b.order.paket+' ('+b.order.harga+') sedang diperiksa owner.'}):
    el('div',{},el('p',{},el('b',{textContent:'Bayar '+b.order.harga}),' untuk '+b.order.paket+'. '+INFO.caraBayar),el('small',{textContent:'ID order: '+b.order.id})));
  const baris=[];
  if(b.order&&!b.order.otomatis&&!b.order.bukti)baris.push(tombol('Kirim foto bukti',()=>{buktiNomor=b.nomor;$('berkas').value='';$('berkas').click()},''));
  if(b.status==='menautkan'&&t?.mode!=='restore')baris.push(tombol('Batalkan',(k)=>ubah(k,'batal',{nomor:b.nomor},'Penautan dibatalkan.')));
  if(b.status==='belum-tertaut'&&!b.tunggu)baris.push(tombol('Tautkan dengan kode',(k)=>ubah(k,'mulai',{nomor:b.nomor,cara:'kode'}),''),tombol('Pakai QR',(k)=>ubah(k,'mulai',{nomor:b.nomor,cara:'qr'})));
  if(b.status==='pilih-paket'&&b.bolehTrial)baris.push(tombol('Mulai trial '+INFO.trialJam+' jam',(k)=>ubah(k,'mulai',{nomor:b.nomor,paket:'trial'}),''));
  if(b.status==='berhenti')baris.push(tombol('Nyalakan',(k)=>ubah(k,'nyalakan',{nomor:b.nomor},'Bot dinyalakan.'),''));
  if(!b.order?.bukti&&b.status!=='menautkan'&&b.status!=='dihentikan'&&INFO.paket.length)baris.push(tombol(b.sampai>data.sekarang&&!b.trial?'Perpanjang':b.order?'Ganti paket':'Beli paket',()=>bukaBayar(b)));
  baris.push(tombol('Ganti nama',()=>{namaNomor=b.nomor;$('nama2').value=b.nama;$('d-nama').showModal()}));
  if(b.status==='aktif'||b.status==='menyambung')baris.push(tombol('Hentikan',(k)=>confirm('Hentikan bot '+b.nama+'? Masa aktifnya tetap berjalan.')&&ubah(k,'hentikan',{nomor:b.nomor},'Bot dihentikan.')));
  isi.push(el('div',{className:'baris'},...baris));
  return el('article',{className:'panel'},...isi.filter(Boolean))}

function hitung(){for(const b of data?.bot||[]){const n=$('sisa-'+b.nomor);if(n){const s=Math.max(0,Math.round((b.tautan.sampai-Date.now()-selisih)/1000));n.textContent=s?'Berlaku '+s+' detik lagi. Kode baru muncul otomatis.':'Membuat kode baru.'}}}

function terima(baru){
  const lama=new Map((data?.bot||[]).map((b)=>[b.nomor,b.status]));
  data=baru;selisih=baru.sekarang-Date.now();
  $('luar').hidden=true;$('dalam').hidden=false;$('akun').textContent=baru.nomor;
  const tanda=JSON.stringify(baru.bot.map((b)=>({...b,tunggu:Math.ceil(b.tunggu/60000)})));
  if(tanda!==terakhir){terakhir=tanda;$('daftar').replaceChildren(...baru.bot.map(kartu));$('kosong').hidden=baru.bot.length>0}
  for(const b of baru.bot)if(b.status==='aktif'&&['menautkan','pilih-paket'].includes(lama.get(b.nomor)))pesan(b.nama+' sudah menyala.');
  hitung();atur()}
function atur(){clearTimeout(jeda);if(data)jeda=setTimeout(segarkan,data.bot.some((b)=>['menautkan','menyambung'].includes(b.status))?2500:data.bot.some((b)=>b.order?.otomatis)?5000:15000)}
async function segarkan(){
  if(document.hidden)return atur();
  try{terima(await api('bot'))}catch(e){if(e.status===401){keluar();pesan('Silakan masuk lagi.',true)}else atur()}}

function bukaBayar(b){bayarNomor=b.nomor;$('bayar-nama').textContent=b.nama+' ('+b.nomor+')';$('d-bayar').showModal()}

$('form-nomor').onsubmit=(e)=>{e.preventDefault();aksi(e.submitter,async()=>{const r=await api('otp',{nomor:$('nomor').value});$('nomor').value=r.nomor;$('tujuan').textContent=r.nomor;$('form-nomor').hidden=true;$('form-kode').hidden=false;$('kode').value='';$('kode').focus()})};
$('form-kode').onsubmit=(e)=>{e.preventDefault();aksi(e.submitter,async()=>{const r=await api('masuk',{nomor:$('nomor').value,kode:$('kode').value});terima(r);if(!$('nomor-bot').value)$('nomor-bot').value=r.nomor})};
$('ganti').onclick=()=>{$('form-kode').hidden=true;$('form-nomor').hidden=false};
$('keluar').onclick=(e)=>aksi(e.currentTarget,async()=>{await api('keluar',{});keluar()});
$('buat').onsubmit=async(e)=>{e.preventDefault();const f=e.target;if(await ubah(e.submitter,'mulai',{nomor:$('nomor-bot').value,nama:$('nama').value,paket:pilihan(f,'paket'),cara:pilihan(f,'cara')}))$('daftar').scrollIntoView({block:'start'})};
$('buat').oninput=contoh;
$('form-bayar').onsubmit=(e)=>{if(e.submitter?.value==='ya'){const paket=pilihan(e.target,'beli');metode=pilihan(e.target,'metode')||'manual';ubah(null,'pesan',{nomor:bayarNomor,paket,metode},metode==='auto'?'Tagihan QRIS dibuat.':'Tagihan dibuat. Bayar, lalu kirim fotonya.')}};
$('form-nama').onsubmit=(e)=>{if(e.submitter?.value==='ya')ubah(null,'nama',{nomor:namaNomor,nama:$('nama2').value},'Nama bot diganti.')};
$('berkas').onchange=(e)=>{const f=e.target.files[0];if(!f)return;if(f.size>5242880)return pesan('Foto paling besar 5 MB.',true);pesan('Mengirim bukti.');ubah(null,'bukti?nomor='+encodeURIComponent(buktiNomor),f,'Bukti terkirim. Tunggu konfirmasi owner.')};
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&data)segarkan()});
setInterval(hitung,1000);contoh();
api('bot').then((r)=>{terima(r);if(!$('nomor-bot').value)$('nomor-bot').value=r.nomor},()=>{});
}`;

export function renderPage(info, nonce) {
  const name = escapeHtml(info.nama);
  const option = (group, id, title, detail, checked) =>
    `<label><input type="radio" name="${group}" value="${escapeHtml(id)}"${checked ? ' checked' : ''}><span><b>${escapeHtml(title)}</b>${escapeHtml(detail)}</span></label>`;
  const plans = (group, first) => info.paket.map((plan, index) => option(group, plan.id, plan.nama, plan.harga, first && index === 0)).join('');
  return `<!doctype html>
<html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Jadi bot ${name}</title><meta name="description" content="Jadikan nomor WhatsApp sendiri sebagai bot ${name}."><meta name="theme-color" content="#0a0e2a">
<style nonce="${nonce}">${STYLE}</style></head><body>
<header><div class="lebar"><h1>Jadikan nomormu bot WhatsApp</h1><p>Pakai semua fitur ${name} di nomor sendiri, dengan nama bot pilihanmu. Coba gratis ${Number(info.trialJam)} jam.</p></div></header>
<main class="lebar">
<section class="dua" id="luar">
  <div class="panel">
    <form id="form-nomor"><h2>Masuk dengan WhatsApp</h2><div><label for="nomor">Nomor WhatsApp kamu</label><input id="nomor" type="tel" autocomplete="tel" inputmode="tel" placeholder="081234567890" required></div><button>Kirim kode</button><small>Bot ${name} akan mengirim kode 6 angka ke WhatsApp nomor ini.</small></form>
    <form id="form-kode" hidden><h2>Masukkan kode</h2><p class="soft">Kode dikirim ke WhatsApp <b id="tujuan"></b>.</p><div><label for="kode">Kode 6 angka</label><input id="kode" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></div><button>Masuk</button><button class="polos" type="button" id="ganti">Ganti nomor atau kirim ulang</button></form>
  </div>
  <div class="panel"><h2>Sebelum mulai</h2><p>Nomormu akan tertaut ke server bot ini seperti WhatsApp Web, jadi server bisa membaca dan mengirim pesan dari nomor itu. Pakai nomor cadangan, bukan nomor utama.</p><p>WhatsApp bisa memblokir nomor yang dipakai sebagai bot.</p><p class="soft">Kamu bisa memutuskannya kapan saja dari WhatsApp, di menu Perangkat Tertaut.</p></div>
</section>
<div id="dalam" hidden>
  <section>
    <div class="baris jauh"><h2>Bot saya</h2><div class="baris"><small id="akun"></small><button class="polos" id="keluar" type="button">Keluar</button></div></div>
    <p class="soft" id="kosong">Belum ada bot. Buat yang pertama di bawah.</p><div id="daftar"></div>
  </section>
  <section class="dua">
    <form class="panel" id="buat"><h2>Buat bot baru</h2>
      <div><label for="nama">Nama bot</label><input id="nama" type="text" maxlength="30" placeholder="${name}" autocomplete="off"></div>
      <div><label for="nomor-bot">Nomor yang dijadikan bot</label><input id="nomor-bot" type="tel" inputmode="tel" placeholder="081234567890" required></div>
      <fieldset><legend>Paket</legend><div class="pilih">${option('paket', 'trial', 'Trial', `Gratis ${Number(info.trialJam)} jam`, true)}${plans('paket')}</div></fieldset>
      <fieldset><legend>Cara menautkan</legend><div class="pilih">${option('cara', 'kode', 'Kode 8 digit', 'Cukup satu HP', true)}${option('cara', 'qr', 'Scan QR', 'Buka web di layar lain')}</div></fieldset>
      <button>Buat bot</button></form>
    <div class="chat"><div class="balon aku">${escapeHtml('!menu')}</div><div class="balon"><b>╭─〔 🛍️ <span id="c-judul"></span> 〕</b><br>┃ Nama : <span id="c-nama"></span><br>┃ Mode : 🔓 Publik<span class="kaki" id="c-kaki"></span></div><small id="c-ket"></small></div>
  </section>
</div>
</main>
<footer class="lebar"><small>${escapeHtml(info.footer)}</small></footer>
<dialog id="d-nama"><form id="form-nama" method="dialog"><h2>Ganti nama bot</h2><div><label for="nama2">Nama baru</label><input id="nama2" type="text" maxlength="30" autocomplete="off"></div><small>Selama trial, watermark tetap ${name}.</small><div class="baris"><button value="ya">Simpan</button><button class="dua2" value="batal" formnovalidate>Batal</button></div></form></dialog>
<dialog id="d-bayar"><form id="form-bayar" method="dialog"><h2>Pilih paket</h2><p class="soft" id="bayar-nama"></p><div class="pilih">${plans('beli', true)}</div>${info.otomatis ? `<fieldset><legend>Cara bayar</legend><div class="pilih">${option('metode', 'auto', 'QRIS', 'Aktif otomatis', true)}${option('metode', 'manual', 'Transfer', 'Dicek owner')}</div></fieldset>` : ''}<div class="baris"><button value="ya">Buat tagihan</button><button class="dua2" value="batal">Batal</button></div></form></dialog>
<input id="berkas" type="file" accept="image/jpeg,image/png,image/webp" aria-label="Foto bukti pembayaran" hidden>
<div id="pesan" role="status" hidden></div>
<script nonce="${nonce}">const INFO=${JSON.stringify(info).replace(/</g, '\\u003c')};${SCRIPT}</script>
</body></html>`;
}
