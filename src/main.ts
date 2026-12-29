import "./styles.css";

type Channel = {
  id: string; number: number; name: string; type: "TV" | "Radio";
  provider: string; group: string; frequency: string; source: string;
  extras: Record<string, string>;
};

declare const __APP_VERSION__: string;
const app = document.querySelector<HTMLDivElement>("#app")!;
let channels: Channel[] = [];
let selected = new Set<string>();
let activeRowId = "";
let filter: "Alle" | "TV" | "Radio" | "Favoriten" = "Alle";
let favorites=new Set<string>(),hiddenColumns=new Set<string>(),darkMode=false;
let query = "";
let fileName = "";
let undoStack: Channel[][] = [];
let selectedFormat = "CHL";
let selectedBrand = "GTMedia";
const brandFormats: Record<string, string[]> = {
  GTMedia: [".chl", ".sdx"],
  Engel: [],
  Ferguson: [".rs232"],
  Qviart: [".db", ".bin", ".sdx"],
  Iris: [],
  Viark: [".chl", ".sdx"]
};
let appLastUpdated = "28.12.2026";
let chlRecords: Record<string, any>[] = [];

const uid = () => crypto.randomUUID();
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
const snapshot = () => { undoStack.push(channels.map(c => ({...c, extras:{...c.extras}}))); if (undoStack.length > 50) undoStack.shift(); };
function uiAlert(message:string,title="Kanalwerk"):void{
 const id="kw-message-dialog";document.getElementById(id)?.remove();const d=document.createElement("dialog");d.id=id;d.className="kw-dialog kw-message-dialog";
 const h=document.createElement("h2");h.textContent=title;const body=document.createElement("div");body.className="kw-dialog-body";body.textContent=message;
 const actions=document.createElement("div");actions.className="kw-dialog-actions";const close=document.createElement("button");close.type="button";close.className="kw-primary";close.textContent="Schließen";close.onclick=()=>d.close();
 actions.append(close);d.append(h,body,actions);document.body.appendChild(d);d.addEventListener("close",()=>d.remove(),{once:true});d.showModal();
}
function uiPrompt(message:string,initial=""):Promise<string|null>{
 const d=document.createElement("dialog");d.className="kw-dialog";const h=document.createElement("h2");h.textContent="Kanalwerk";const p=document.createElement("p");p.textContent=message;
 const input=document.createElement("input");input.className="kw-dialog-input";input.value=initial;const actions=document.createElement("div");actions.className="kw-dialog-actions";
 const cancel=document.createElement("button");cancel.type="button";cancel.textContent="Abbrechen";const ok=document.createElement("button");ok.type="button";ok.className="kw-primary";ok.textContent="Übernehmen";actions.append(cancel,ok);d.append(h,p,input,actions);document.body.appendChild(d);
 return new Promise(resolve=>{const finish=(v:string|null)=>{d.close();d.remove();resolve(v);};cancel.onclick=()=>finish(null);ok.onclick=()=>finish(input.value);d.addEventListener("cancel",e=>{e.preventDefault();finish(null);},{once:true});d.showModal();input.focus();input.select();});
}
function uiConfirm(message:string,title="Bitte bestätigen"):Promise<boolean>{
 const d=document.createElement("dialog");d.className="kw-dialog kw-confirm-dialog";const h=document.createElement("h2");h.textContent=title;const p=document.createElement("p");p.textContent=message;
 const actions=document.createElement("div");actions.className="kw-dialog-actions";const cancel=document.createElement("button");cancel.type="button";cancel.textContent="Abbrechen";const ok=document.createElement("button");ok.type="button";ok.className="kw-danger";ok.textContent="Bestätigen";actions.append(cancel,ok);d.append(h,p,actions);document.body.appendChild(d);
 return new Promise(resolve=>{const finish=(v:boolean)=>{d.close();d.remove();resolve(v);};cancel.onclick=()=>finish(false);ok.onclick=()=>finish(true);d.addEventListener("cancel",e=>{e.preventDefault();finish(false);},{once:true});d.showModal();});
}

function globalRecordObject(raw:string):Record<string,any>{try{return raw?JSON.parse(raw):{};}catch{return {};}}
function globalFieldInput(section:string,key:string,value:any):string{
  const labels:Record<string,string>={TVType:"TV-Typ",Index:"Nummer",TPIndex:"Transponder-Index",SID:"Service-ID",Name:"Name",VideoPID:"Video-PID",AudioPID:"Audio PID",AudioPid:"Audio PID",Audio:"Audio PID",PcrPID:"PCR-PID",PmtPID:"PMT-PID",TTXPID:"Teletext-PID",Provider:"Anbieter",CA:"Verschlüsselt",Lock:"Gesperrt",Skip:"Überspringen",Hide:"Versteckt",VideoType:"Service-Typ",Freq:"Frequenz (MHz)",SR:"Symbolrate",Pol:"Polarität",FEC:"FEC",SatIndex:"Satelliten-Index",Angle:"Position",Band:"Frequenzband"};
  const flagKeys=["Lock","Skip","Hide","CA"];
  const isFlag=flagKeys.includes(key);
  const complex=value!==null&&typeof value==="object",type=isFlag||typeof value==="boolean"?"checkbox":typeof value==="number"?"number":"text",shown=complex?JSON.stringify(value,null,2):String(value??"");
  const checked=value==="1"||String(value).toLowerCase()==="true"||String(value).toLowerCase()==="yes";
  return `<label class="editfield ${type==="checkbox"?"editcheck":""}">${escapeHtml(labels[key]||key.replace(/([a-z])([A-Z])/g,"$1 $2"))}<input data-record="${section}" data-key="${escapeHtml(key)}" data-kind="${complex?"json":type}" type="${type==="checkbox"?"checkbox":type==="number"?"number":"text"}" ${type==="checkbox"?(checked?"checked":""):`value="${escapeHtml(shown)}"`} ${complex?'class="jsonfield"':""} /></label>`;
}
const visible = () => channels.filter(c => (filter === "Alle" || c.type === filter || (filter==="Favoriten"&&favorites.has(c.id))) && [c.name,c.provider,c.group,c.frequency].join(" ").toLowerCase().includes(query.toLowerCase()));
function saveBackup(){if(channels.length)try{localStorage.setItem("kw-backup",JSON.stringify({channels,chlRecords,fileName,favorites:[...favorites]}));localStorage.setItem("kw-backup-date",new Date().toISOString());}catch{}}
async function restoreBackup(){try{const x=JSON.parse(localStorage.getItem("kw-backup")||"null");if(x?.channels?.length&&await uiConfirm("Automatische Sicherung vom "+new Date(localStorage.getItem("kw-backup-date")||"").toLocaleString("de-DE")+" wiederherstellen?")){channels=x.channels;chlRecords=x.chlRecords||[];fileName=x.fileName||"Sicherung.chl";favorites=new Set(x.favorites||[]);render();}}catch{}}
function rawOf(c:Channel){return globalRecordObject(c.extras.chlRaw||"{}");}
function pidCheck(){const problems:string[]=[];channels.forEach(c=>{const r=rawOf(c),seen=new Set<number>();const add=(label:string,v:any)=>{if(v==null||v==="")return;const n=Number(v);if(!Number.isInteger(n)||n<0||n>8191)problems.push(c.name+": "+label+" ungültig ("+v+")");else if(n!==0&&seen.has(n))problems.push(c.name+": PID "+n+" doppelt");else if(n!==0)seen.add(n);};add("Video PID",r.VideoPID);add("PCR PID",r.PcrPID);const au=r.Audio??r.AudioPID??r.AudioPid;if(Array.isArray(au))au.forEach((v:any)=>add("Audio PID",v?.PID));else if(au&&typeof au==="object")add("Audio PID",au.PID);else add("Audio PID",au);});uiAlert(problems.length?problems.slice(0,50).join("\n"):"PID-Prüfung: Keine Auffälligkeiten gefunden.");}
function duplicateCheck(){const m=new Map<string,Channel[]>();channels.forEach(c=>{const r=rawOf(c),sid=String(r.SID||"").trim(),k=sid&&sid!=="0"?"SID "+sid:"Name "+c.name.toLowerCase().trim();m.set(k,[...(m.get(k)||[]),c]);});const d=[...m.entries()].filter(([,v])=>v.length>1);uiAlert(d.length?d.map(([k,v])=>k+": "+v.map(c=>c.number+". "+c.name).join(", ")).join("\n"):"Keine doppelten Sender gefunden.");}
function transponderView(){const m=new Map<string,Channel[]>();channels.forEach(c=>{const t=globalRecordObject(c.extras.tpRaw||"{}"),sat=globalRecordObject(c.extras.satRaw||"{}"),k=[sat.Name||c.group,t.Freq||c.frequency,t.Pol||"",t.SR||""].join(" · ");m.set(k,[...(m.get(k)||[]),c]);});uiAlert([...m].map(([k,v])=>k+" ("+v.length+"): "+v.map(c=>c.name).join(", ")).join("\n\n")||"Keine Transponderdaten vorhanden.");}
async function multiEdit(){const list=channels.filter(c=>selected.has(c.id));if(!list.length){uiAlert("Mehrere Sender mit Strg-Klick markieren.");return;}const p=await uiPrompt("Neuer Anbieter für "+list.length+" Sender (leer = unverändert):");if(p===null)return;const g=await uiPrompt("Neuer Satellit/Gruppe (leer = unverändert):");if(g===null)return;snapshot();list.forEach(c=>{const r=rawOf(c);if(p){r.Provider=p;c.provider=p;}if(g){c.group=g;const t=globalRecordObject(c.extras.satRaw||"{}");t.Name=g;c.extras.satRaw=JSON.stringify(t);}c.extras.chlRaw=JSON.stringify(r);});render();}
function favoriteToggle(){if(!selected.size){uiAlert("Zuerst Sender markieren.");return;}const remove=[...selected].every(id=>favorites.has(id));selected.forEach(id=>remove?favorites.delete(id):favorites.add(id));try{localStorage.setItem("kw-favorites",JSON.stringify([...favorites]));}catch{}render();}
async function columnsDialog(){const all=["Kurzname","Gesperrt","Überspringen","Versteckt","Verschlüsselt","Service Typ","Frequenz (MHz)","Polarität","Satellit","Netzwerk (ONID)","TS ID","Service ID","PCR PID","Video PID","Audio PID","Symbolrate","Netzwerk Name","Netzwerk Betreiber","Anbieter"];const ans=await uiPrompt("Sichtbare Spalten (Namen kommagetrennt):\n"+all.join(", "),all.filter(x=>!hiddenColumns.has(x)).join(", "));if(ans===null)return;const keep=new Set(ans.split(",").map(x=>x.trim()));hiddenColumns=new Set(all.filter(x=>!keep.has(x)));try{localStorage.setItem("kw-columns",JSON.stringify([...hiddenColumns]));}catch{}render();}
function applyTheme(){document.documentElement.classList.toggle("dark-mode",darkMode);document.body.classList.toggle("dark-mode",darkMode);document.documentElement.style.colorScheme=darkMode?"dark":"light";}\nfunction darkToggle(){darkMode=!darkMode;applyTheme();try{localStorage.setItem("kw-dark",darkMode?"1":"0");}catch{}}

function detect(text: string, name: string) {
  const lower = name.toLowerCase();
  if (lower.endsWith(".chl") || /^\s*\{\s*"Type"\s*:\s*"index"/.test(text)) return "CHL";
  if (lower.endsWith(".m3u") || lower.endsWith(".m3u8") || text.trimStart().startsWith("#EXTM3U")) return "M3U";
  if (lower.endsWith(".csv") || lower.endsWith(".tsv") || text.includes(";") || text.includes("\t")) return "CSV/TSV";
  if (text.includes(":") && text.split("\n").some(l => l.includes(":") && l.split(":").length >= 10)) return "VDR";
  if (text.includes("eDVB services /4/") || text.includes("eDVB services /5/")) return "Enigma2";
  return "Unbekannt";
}

function parseFile(text: string, name: string): Channel[] {
  const format = detect(text, name);
  if (format === "CHL") {
    // CHL v1 besteht aus mehreren direkt aneinandergehängten JSON-Objekten.
    // JSON.parse auf dem Gesamttext funktioniert deshalb nicht; Objekte einzeln lesen.
    const jsonDecoder = (source: string) => {
      const out: Record<string, any>[] = [];
      // Manche Receiver exportieren Trennzeilen als sichtbare \\n-/\\r-Zeichenfolgen statt als echte Zeilenumbrüche.
      // Diese dürfen nur zwischen JSON-Objekten übersprungen werden, nicht innerhalb von Stringwerten.
      let at = source.charCodeAt(0) === 0xFEFF ? 1 : 0;
      while (at < source.length) {
        while (at < source.length) {
          if (/\s/.test(source[at])) { at++; continue; }
          if (source.startsWith("\\r\\n", at)) { at += 4; continue; }
          if (source.startsWith("\\n", at) || source.startsWith("\\r", at)) { at += 2; continue; }
          break;
        }
        if (at >= source.length) break;
        let depth = 0, quoted = false, escaped = false, start = at;
        for (; at < source.length; at++) {
          const ch = source[at];
          if (quoted) {
            if (escaped) escaped = false;
            else if (ch === "\\") escaped = true;
            else if (ch === '"') quoted = false;
          } else {
            if (ch === '"') quoted = true;
            else if (ch === "{") depth++;
            else if (ch === "}" && --depth === 0) { at++; break; }
          }
        }
        if (depth !== 0) throw new Error("Die CHL-Datei ist unvollständig oder beschädigt.");
        out.push(JSON.parse(source.slice(start, at)));
      }
      return out;
    };
    chlRecords = jsonDecoder(text);
    const index = chlRecords.find(r => r.Type === "index");
    if (!index || !chlRecords.some(r => r.Type === "ch")) throw new Error("Die Datei enthält keine gültige CHL-Kanalliste.");
    const transponders = new Map(chlRecords.filter(r => r.Type === "tp").map(r => [Number(r.Index), r]));
    const satellites = new Map(chlRecords.filter(r => r.Type === "sat").map(r => [Number(r.Index), r]));
    return chlRecords.filter(r => r.Type === "ch").map((r, i) => {
      const tp = transponders.get(Number(r.TPIndex));
      const sat = tp ? satellites.get(Number(tp.SatIndex)) : undefined;
      return {
        id: uid(), number: Number(r.Index) + 1, name: String(r.Name || "Unbekannt"),
        type: /radio/i.test(String(r.TVType || "")) ? "Radio" : "TV",
        provider: String(r.Provider || ""), group: sat ? String(sat.Name || "") : "",
        frequency: tp ? String(tp.Freq || "") : "",
        source: "", extras: { chlRaw: JSON.stringify(r), tpRaw: tp ? JSON.stringify(tp) : "{}", satRaw: sat ? JSON.stringify(sat) : "{}", tpIndex: String(r.TPIndex ?? ""), satIndex: String(tp?.SatIndex ?? "") }
      };
    });
  }
  if (format === "M3U") {
    const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
    const result: Channel[] = [];
    let meta = "";
    for (const line of lines) {
      if (line.startsWith("#EXTINF:")) meta = line;
      else if (line.trim() && !line.startsWith("#") && meta) {
        const comma = meta.indexOf(",");
        const title = comma >= 0 ? meta.slice(comma + 1).trim() : "Unbekannter Sender";
        const group = meta.match(/group-title="([^"]*)"/)?.[1] ?? "";
        const radio = /radio=true|tvg-type="radio"|group-title="[^"]*radio/i.test(meta);
        result.push({id:uid(),number:result.length+1,name:title,type:radio?"Radio":"TV",provider:meta.match(/tvg-id="([^"]*)"/)?.[1]??"",group,frequency:"",source:line.trim(),extras:{extinf:meta}});
        meta = "";
      }
    }
    return result;
  }
  if (format === "CSV/TSV") {
    const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean);
    if (!lines.length) return [];
    const sep = lines[0].includes("\t") ? "\t" : lines[0].includes(";") ? ";" : ",";
    const cells = (line:string) => line.split(sep).map(x=>x.trim().replace(/^"|"$/g,""));
    const first = cells(lines[0]);
    const hasHeader = first.some(x=>/name|sender|kanal|type|typ|group|gruppe/i.test(x));
    const headers = hasHeader ? first : [];
    const rows = hasHeader ? lines.slice(1) : lines;
    return rows.map((line,i)=>{
      const a=cells(line); const get=(...keys:string[])=>{const ix=headers.findIndex(h=>keys.some(k=>h.toLowerCase().includes(k)));return ix>=0?a[ix]??"":"";};
      return {id:uid(),number:Number(get("number","nummer","programm"))||i+1,name:get("name","sender","kanal")||a[0]||"Unbekannt",type:/radio/i.test(get("type","typ"))?"Radio":"TV",provider:get("provider","anbieter"),group:get("group","gruppe"),frequency:get("frequency","frequenz"),source:line,extras:Object.fromEntries(headers.map((h,j)=>[h,a[j]??""]))};
    });
  }
  if (format === "VDR") {
    return text.split(/\r?\n/).filter(Boolean).map((line,i)=>{
      const a=line.split(":");
      return {id:uid(),number:i+1,name:a[0]||"Unbekannt",type:Number(a[9])===2?"Radio":"TV",provider:"",group:"",frequency:a[1]||"",source:line,extras:{vdr:line}};
    });
  }
  if (format === "Enigma2" && text.includes("/5/")) throw new Error("Enigma2 lamedb v5 wird noch nicht unterstützt. Bitte eine lamedb-Version 4 verwenden.");
  throw new Error("Dateiformat nicht erkannt oder noch nicht unterstützt. Importierbar sind CHL (.chl), M3U (.m3u/.m3u8), CSV/TSV (.csv/.tsv) sowie VDR-Kanallisten (.conf, Erkennung über den Dateiinhalt).");
}

function render() {
  const rows=visible().slice().sort((a,b)=>a.number-b.number);
  const fieldDefs = [
    ["Kurzname","ShortName","Shortname"],["Gesperrt","Lock"],["Überspringen","Skip"],["Versteckt","Hide"],["Verschlüsselt","CA"],
    ["Service Typ","__serviceType","VideoType","ServiceType"],["Frequenz (MHz)","TP.Freq"],["Polarität","TP.Pol"],["Satellit","SAT.Name"],
    ["Netzwerk (ONID)","ONID","TP.ONID"],["TS ID","TSID","TP.TSID"],["Service ID","SID"],["PCR PID","PcrPID"],["Video PID","VideoPID"],
    ["Audio PID","AudioPID","AudioPid","Audio"],["Symbolrate","TP.SR"],["Netzwerk Name","NetworkName","TP.NetworkName"],["Netzwerk Betreiber","NetworkProvider","TP.NetworkProvider"],["Anbieter","Provider"]
  ] as [string,...string[]][];
  const valueFor = (c:Channel,key:string) => {if(key==="__serviceType")return c.type;const p=key.startsWith("TP.")?"TP.":key.startsWith("SAT.")?"SAT.":"",field=p?key.slice(p.length):key;try{const o=JSON.parse(p==="TP."?c.extras.tpRaw||"{}":p==="SAT."?c.extras.satRaw||"{}":c.extras.chlRaw||"{}");const v=o[field];if(v==null)return "";if(field==="AudioPID"||field==="AudioPid"||field==="Audio"){if(Array.isArray(v)){const first=v.find(x=>x?.PID!==undefined&&x?.PID!==null&&x?.PID!=="");return first?String(first.PID):"";}if(typeof v==="object"&&v.PID!==undefined)return String(v.PID);}return typeof v==="object"?JSON.stringify(v):String(v);}catch{return "";}};
  const displayFields=fieldDefs.map(([label,...keys])=>({label,keys})).filter(f=>!hiddenColumns.has(f.label));
  const recordObject=(raw:string)=>{try{return raw?JSON.parse(raw):{};}catch{return {};}};
  const fieldLabel=(key:string)=>(({TVType:"TV-Typ",Index:"Nummer",TPIndex:"Transponder-Index",SID:"Service-ID",Name:"Name",VideoPID:"Video-PID",PcrPID:"PCR-PID",PmtPID:"PMT-PID",TTXPID:"Teletext-PID",Provider:"Anbieter",CA:"Verschlüsselt",Lock:"Gesperrt",Skip:"Überspringen",Hide:"Versteckt",VideoType:"Service-Typ",Freq:"Frequenz (MHz)",SR:"Symbolrate",Pol:"Polarität",FEC:"FEC",SatIndex:"Satelliten-Index",Angle:"Position",Band:"Frequenzband"} as Record<string,string>)[key]||key.replace(/([a-z])([A-Z])/g,"$1 $2"));
  const fieldInput=(section:string,key:string,value:any)=>{const complex=value!==null&&typeof value==="object",type=typeof value==="boolean"?"checkbox":typeof value==="number"?"number":"text",shown=complex?JSON.stringify(value,null,2):String(value??"");return `<label class="editfield">${escapeHtml(fieldLabel(key))}<input data-record="${section}" data-key="${escapeHtml(key)}" data-kind="${complex?"json":type}" type="${type==="checkbox"?"checkbox":type==="number"?"number":"text"}" ${type==="checkbox"?(value?"checked":""):`value="${escapeHtml(shown)}"`} ${complex?'class="jsonfield"':""} /></label>`;};
  app.innerHTML=`
    <header class="titlebar"><div class="brand"><img class="brandmark" src="./kanalwerk-mark.svg" alt="" /><div><div class="brand-title"><strong>Kanalwerk</strong><span class="version-badge">v${escapeHtml(__APP_VERSION__)}</span></div><small>Senderlisten-Editor</small></div></div><div class="window-actions">● ● ●</div></header>
    <nav class="menubar">
      <div class="menu-group"><button data-menu="datei">Datei</button><div class="menu-dropdown" data-menu-panel="datei"><button data-action="open">Datei öffnen …</button><button data-action="export">Senderliste exportieren</button><button data-action="restore">Sicherung wiederherstellen</button></div></div>
      <div class="menu-group"><button data-menu="bearbeiten">Bearbeiten</button><div class="menu-dropdown" data-menu-panel="bearbeiten"><button data-action="undo">Rückgängig</button><button data-action="multi">Mehrere Sender bearbeiten</button><button data-action="favorite">Favoriten umschalten</button><button data-action="pid">PID-Prüfung</button><button data-action="duplicates">Doppelte Sender erkennen</button></div></div>
      <div class="menu-group"><button data-menu="ansicht">Ansicht</button><div class="menu-dropdown" data-menu-panel="ansicht"><button data-action="dark">Dunkelmodus umschalten</button><button data-action="columns">Spalten ein-/ausblenden</button><button data-action="transponders">Transponderübersicht</button></div></div>
      <div class="menu-group"><button data-menu="sortieren">Sortieren</button><div class="menu-dropdown" data-menu-panel="sortieren"><button data-sort-value="name">Name A–Z</button><button data-sort-value="number">Sendernummer</button><button data-sort-value="frequency">Frequenz</button></div></div>
      <div class="menu-group"><button data-menu="hilfe">Hilfe</button><div class="menu-dropdown" data-menu-panel="hilfe"><button data-action="help-formats">Unterstützte Dateiformate</button><button data-action="help-ticket">Support-Ticket erstellen</button><button data-action="ticket-open">Ticket-Unterhaltung öffnen</button><button data-action="admin-tickets">Admin: Tickets ansehen</button></div></div>
    </nav>
    <div class="toolbar"><button class="primary" data-action="open">Datei öffnen</button><button data-action="add" ${channels.length?"":"disabled"}>＋ Sender</button><button data-action="delete" ${selected.size?"":"disabled"}>Löschen</button><button data-action="undo" ${undoStack.length?"":"disabled"}>↶ Rückgängig</button><span class="toolspacer"></span><button data-action="export" ${channels.length?"":"disabled"}>Exportieren</button><button data-action="updates">Nach Updates suchen</button><button data-action="dark">☾ Dunkelmodus</button></div>
    <main class="layout">
      <aside class="sidebar"><div class="sidehead">RECEIVER-MARKE</div><select class="brandselect" id="brandselect" aria-label="Receiver-Marke">${Object.keys(brandFormats).map(brand=>`<option value="${brand}" ${selectedBrand===brand?"selected":""}>${brand}</option>`).join("")}</select><div class="brandformats"><b>${selectedBrand} – typische Formate</b><p>${brandFormats[selectedBrand].map(x=>escapeHtml(x)).join(" · ")}</p><small>Je nach Modell und Firmware unterschiedlich. Die Anzeige bedeutet nicht, dass jedes Format bereits importierbar ist.</small></div><div class="lastupdated"><span>Letzte Änderung</span><b id="appupdated">${escapeHtml(appLastUpdated)}</b><span class="installed-version-label">Aktuelle Version</span><b class="installed-version">v${escapeHtml(__APP_VERSION__)}</b></div><div class="sidehead">KANALLISTE</div><button class="sideitem ${filter==="Alle"?"active":""}" data-filter="Alle">▦ Alle Sender <b>${channels.length}</b></button><button class="sideitem ${filter==="TV"?"active":""}" data-filter="TV">▣ TV <b>${channels.filter(c=>c.type==="TV").length}</b></button><button class="sideitem ${filter==="Radio"?"active":""}" data-filter="Radio">♫ Radio <b>${channels.filter(c=>c.type==="Radio").length}</b></button><button class="sideitem ${filter==="Favoriten"?"active":""}" data-filter="Favoriten">☆ Favoriten <b>${favorites.size}</b></button><div class="sidefoot">${fileName?escapeHtml(fileName):"Keine Datei geladen"}<br><small>${channels.length} Sender erkannt</small></div></aside>
      <section class="workspace">
        ${channels.length?"" : `<div class="empty"><div class="uploadicon">⇧</div><h1>Senderliste öffnen</h1><p>Lade eine Senderliste hoch oder ziehe eine Datei in dieses Fenster.</p><button class="primary" data-action="open">Datei auswählen</button><div class="formats">Import: .chl · .m3u · .m3u8 · .csv · .tsv · VDR .conf</div></div><section class="format-panel"><div class="format-panel-head"><div><h2>Dateiformate für ${escapeHtml(selectedBrand)}</h2><p>Die Auswahl der Receiver-Marke passt diese Übersicht automatisch an.</p></div><span class="import-supported">Import: <b>.chl · .m3u · .m3u8 · .csv · .tsv · .conf (VDR)</b></span></div><div class="format-panel-grid"><div><b>Von diesem Receiver bekannte Endungen</b><p class="receiver-extensions">${brandFormats[selectedBrand].length?brandFormats[selectedBrand].map(x=>escapeHtml(x)).join(" · "):"Für diese Marke sind noch keine Endungen zuverlässig hinterlegt."}</p><small>Die tatsächlichen Dateien können je nach Modell und Firmware abweichen.</small></div><div><b>Direkt in Kanalwerk importierbar</b><p class="supported-extensions">.chl · .m3u · .m3u8 · .csv · .tsv · .conf (VDR)</p><small>VDR .conf wird anhand des Inhalts erkannt. Andere Receiver-Backups wie .sdx, .db, .bin oder .rs232 sind noch nicht automatisch importierbar.</small></div></div><div class="format-request"><div><b>Dein Dateiformat fehlt?</b><p>Schlage eine weitere Dateiendung vor. Bitte gib möglichst auch das genaue Receiver-Modell an.</p></div><div class="format-request-fields"><input id="request-model" type="text" placeholder="Receiver-Modell (z. B. Modellbezeichnung)"><input id="request-extension" type="text" placeholder="Dateiendung (z. B. .bin)"><button class="primary" data-action="request-format">Dateiendung vorschlagen</button></div></div></section>`}
        ${channels.length?`<div class="tabletop"><div><h1>Sender</h1><p>${rows.length} von ${channels.length} Einträgen</p></div><input id="search" placeholder="⌕  Sender suchen …" value="${escapeHtml(query)}"><select id="sort"><option value="">Sortieren …</option><option value="name">Name A–Z</option><option value="number">Sendernummer</option><option value="frequency">Frequenz</option></select></div>
        <div class="tablewrap"><table><thead><tr><th class="poshead">Neue<br>Pos. <span class="sortmark">⌄</span></th><th>Sendername</th>${displayFields.map(f=>`<th>${escapeHtml(f.label)}</th>`).join("")}</tr></thead><tbody>${rows.map(c=>`<tr data-id="${c.id}" draggable="true" class="${activeRowId===c.id?"row-selected":""}" title="Klick markieren · Strg-Klick Mehrfachauswahl · Doppelklick bearbeiten · Ziehen sortieren"><td class="poscell">${c.number}</td><td class="channelname"><span>${escapeHtml(c.name)}</span></td>${displayFields.map(f=>{const key=f.keys[0];const value=f.keys.map(k=>valueFor(c,k)).find(v=>v!=="")||"";if(["Lock","Skip","Hide","CA"].includes(key)){const checked=value==="1"||String(value).toLowerCase()==="true"||String(value).toLowerCase()==="yes";return `<td class="flagcell"><input type="checkbox" data-flag="${key}" data-channel="${c.id}" aria-label="${escapeHtml(f.label)}" ${checked?"checked":""}></td>`;}return `<td>${escapeHtml(value)}</td>`;}).join("")}</tr>`).join("")}</tbody></table></div>`:""}
      </section>
    </main>
    <footer><span><i class="dot"></i> Lokal im Browser verarbeitet</span><span>${channels.length} Sender · ${fileName?escapeHtml(fileName):"Bereit"}</span></footer>
    <input id="fileinput" type="file" hidden accept=".chl,.m3u,.m3u8,.csv,.tsv,.conf"/>
    <dialog id="updatedialog"><h2 id="update-title">Kanalwerk-Update verfügbar</h2><p id="update-version"></p><div id="update-notes" class="updatenotes"></div><p id="update-progress" class="updateprogress"></p><div class="dialogactions"><button id="update-later">Später</button><button class="primary" id="update-now">Update herunterladen</button></div></dialog>
    <dialog id="editdialog" class="editdialog"><form method="dialog" id="editform"><div class="edithead"><h2>Sender bearbeiten</h2><p>Hier werden ausschließlich die Spalten aus der Sender-Tabelle angezeigt.</p></div><div class="editbody"><section class="editsection"><div id="table-edit-fields" class="editgrid"></div></section></div><div class="dialogactions"><button type="button" id="edit-cancel">Abbrechen</button><button class="primary" type="submit" value="save">Speichern</button></div></form></dialog>
  `;
  app.querySelector<HTMLSelectElement>("#brandselect")?.addEventListener("change",e=>{selectedBrand=(e.target as HTMLSelectElement).value;render();});
  app.querySelector<HTMLSelectElement>("#fileformat")?.addEventListener("change",e=>{selectedFormat=(e.target as HTMLSelectElement).value;});
  app.querySelectorAll<HTMLElement>("[data-action]").forEach(b=>b.addEventListener("click",()=>{document.querySelectorAll(".menu-dropdown.open").forEach(x=>x.classList.remove("open"));action(b.dataset.action!);}));
  app.querySelectorAll<HTMLElement>("[data-menu]").forEach(b=>b.addEventListener("click",()=>{const name=b.dataset.menu!;const panel=app.querySelector<HTMLElement>(`[data-menu-panel="${name}"]`);const was=panel?.classList.contains("open");app.querySelectorAll(".menu-dropdown.open").forEach(x=>x.classList.remove("open"));if(!was)panel?.classList.add("open");}));
  app.querySelectorAll<HTMLElement>("[data-sort-value]").forEach(b=>b.addEventListener("click",()=>{const sel=app.querySelector<HTMLSelectElement>("#sort");if(sel){sel.value=b.dataset.sortValue!;sel.dispatchEvent(new Event("change"));}document.querySelectorAll(".menu-dropdown.open").forEach(x=>x.classList.remove("open"));}));
  app.querySelectorAll<HTMLElement>("[data-filter]").forEach(b=>b.addEventListener("click",()=>{filter=b.dataset.filter as typeof filter;render();}));
  app.querySelectorAll<HTMLInputElement>("[data-select]").forEach(b=>b.addEventListener("change",()=>{b.checked?selected.add(b.dataset.select!):selected.delete(b.dataset.select!);render();}));
  app.querySelector<HTMLInputElement>("#selectall")?.addEventListener("change",e=>{const on=(e.target as HTMLInputElement).checked;rows.forEach(c=>on?selected.add(c.id):selected.delete(c.id));render();});
  app.querySelector<HTMLInputElement>("#search")?.addEventListener("input",e=>{query=(e.target as HTMLInputElement).value;const pos=(e.target as HTMLInputElement).selectionStart;render();const el=app.querySelector<HTMLInputElement>("#search")!;el.focus();el.setSelectionRange(pos,pos);});
  app.querySelector<HTMLSelectElement>("#sort")?.addEventListener("change",e=>{const k=(e.target as HTMLSelectElement).value as "name"|"number"|"frequency";if(k){snapshot();channels.sort((a,b)=>String(a[k]).localeCompare(String(b[k]),"de",{numeric:true}));channels.forEach((c,i)=>c.number=i+1);render();}});
  app.querySelectorAll<HTMLInputElement>("input[data-flag][data-channel]").forEach(input=>{
    input.addEventListener("click",e=>e.stopPropagation());
    input.addEventListener("change",()=>{
      const c=channels.find(x=>x.id===input.dataset.channel);if(!c)return;
      snapshot();
      const raw=globalRecordObject(c.extras.chlRaw||"{}");
      const key=input.dataset.flag!;
      const current=raw[key];
      raw[key]=typeof current==="boolean"?input.checked:typeof current==="string"?(input.checked?"1":"0"):(input.checked?1:0);
      c.extras.chlRaw=JSON.stringify(raw);
      render();
    });
  });
  app.querySelectorAll<HTMLTableRowElement>("tr[data-id]").forEach(row=>{
    row.addEventListener("click",e=>{if((e.target as HTMLElement).closest("input"))return;const id=row.dataset.id!,ev=e as MouseEvent;if(ev.ctrlKey||ev.metaKey){if(selected.has(id))selected.delete(id);else selected.add(id);}else selected=new Set([id]);activeRowId=id;app.querySelectorAll<HTMLTableRowElement>("tr[data-id]").forEach(r=>r.classList.toggle("row-selected",selected.has(r.dataset.id!)));const del=app.querySelector<HTMLButtonElement>('[data-action="delete"]');if(del)del.disabled=!selected.size;});
    row.addEventListener("dragstart",e=>{(e as DragEvent).dataTransfer?.setData("text/kanalwerk-row",row.dataset.id!);});
    row.addEventListener("dragover",e=>e.preventDefault());
    row.addEventListener("drop",e=>{e.preventDefault();const from=(e as DragEvent).dataTransfer?.getData("text/kanalwerk-row"),to=row.dataset.id;if(!from||!to||from===to)return;snapshot();const ordered=channels.slice().sort((a,b)=>a.number-b.number);const ai=ordered.findIndex(c=>c.id===from),bi=ordered.findIndex(c=>c.id===to);if(ai<0||bi<0)return;const moved=ordered.splice(ai,1)[0];ordered.splice(bi,0,moved);ordered.forEach((c,i)=>c.number=i+1);channels=ordered;render();});
    row.addEventListener("dblclick",e=>{if((e.target as HTMLElement).closest("input"))return;edit(row.dataset.id!);});
  });
  app.querySelector<HTMLButtonElement>("#edit-cancel")?.addEventListener("click",()=>app.querySelector<HTMLDialogElement>("#editdialog")?.close());
  app.querySelector<HTMLInputElement>("#fileinput")?.addEventListener("change",async e=>{const f=(e.target as HTMLInputElement).files?.[0];if(f)await load(f);});
  app.querySelector<HTMLTextAreaElement>("#paste")?.addEventListener("keydown",e=>{if(e.ctrlKey&&e.key==="Enter")action("paste");});
  app.querySelector("#editform")?.addEventListener("submit",e=>{e.preventDefault();saveEdit();});
  saveBackup();
}


function edit(id:string) {
 const c=channels.find(x=>x.id===id);if(!c)return;
 const d=app.querySelector<HTMLDialogElement>("#editdialog")!;
 const raw=globalRecordObject(c.extras.chlRaw||"{}"),tp=globalRecordObject(c.extras.tpRaw||"{}"),sat=globalRecordObject(c.extras.satRaw||"{}");
 const definitions:[string,...string[]][]=[
  ["Kurzname","ShortName","Shortname"],["Gesperrt","Lock"],["Überspringen","Skip"],["Versteckt","Hide"],["Verschlüsselt","CA"],
  ["Service Typ","__serviceType","VideoType","ServiceType"],["Frequenz (MHz)","TP.Freq"],["Polarität","TP.Pol"],["Satellit","SAT.Name"],
  ["Netzwerk (ONID)","ONID","TP.ONID"],["TS ID","TSID","TP.TSID"],["Service ID","SID"],["PCR PID","PcrPID"],["Video PID","VideoPID"],
  ["Audio PID","AudioPID","AudioPid","Audio"],["Symbolrate","TP.SR"],["Netzwerk Name","NetworkName","TP.NetworkName"],["Netzwerk Betreiber","NetworkProvider","TP.NetworkProvider"],["Anbieter","Provider"]
 ];
 const resolve=(keys:string[])=>{
  if(keys[0]==="__serviceType")return {section:"chl",key:"TVType"};
  for(const candidate of keys){const section=candidate.startsWith("TP.")?"tp":candidate.startsWith("SAT.")?"sat":"chl";const key=candidate.replace(/^(TP|SAT)\./,"");const obj=section==="tp"?tp:section==="sat"?sat:raw;if(Object.prototype.hasOwnProperty.call(obj,key))return {section,key};}
  const candidate=keys[0];return {section:candidate.startsWith("TP.")?"tp":candidate.startsWith("SAT.")?"sat":"chl",key:candidate.replace(/^(TP|SAT)\./,"")};
 };
 const value=(section:string,key:string)=>{
  if(section==="chl"&&key==="Name")return c.name;
  if(section==="chl"&&key==="Index")return c.number;
  if(section==="chl"&&key==="TVType")return c.type;
  if(section==="chl"&&key==="Provider")return c.provider;
  if(section==="tp"&&key==="Freq")return c.frequency;
  if(section==="sat"&&key==="Name")return c.group;
  const obj=section==="tp"?tp:section==="sat"?sat:raw;let v=obj[key];
  if(["AudioPID","AudioPid","Audio"].includes(key)){if(Array.isArray(v)){const first=v.find((x:any)=>x?.PID!==undefined);v=first?.PID??"";}else if(v&&typeof v==="object")v=v.PID??"";}
  return v??"";
 };
 const fields:{label:string;section:string;key:string;value:any}[]=[
  {label:"Neue Pos.",section:"chl",key:"Index",value:c.number},
  {label:"Sendername",section:"chl",key:"Name",value:c.name}
 ];
 definitions.filter(([label])=>!hiddenColumns.has(label)).forEach(([label,...keys])=>{const target=resolve(keys);fields.push({label,section:target.section,key:target.key,value:value(target.section,target.key)});});
 const host=d.querySelector<HTMLElement>("#table-edit-fields")!;
 host.innerHTML=fields.map(f=>{
  const flag=["Lock","Skip","Hide","CA"].includes(f.key),checked=f.value==="1"||String(f.value).toLowerCase()==="true"||String(f.value).toLowerCase()==="yes";
  return '<label class="editfield '+(flag?"editcheck":"")+'">'+escapeHtml(f.label)+'<input data-edit-section="'+f.section+'" data-edit-key="'+escapeHtml(f.key)+'" type="'+(flag?"checkbox":f.key==="Index"?"number":"text")+'" '+(flag?(checked?"checked":""):'value="'+escapeHtml(String(f.value??""))+'"')+' /></label>';
 }).join("");
 d.dataset.id=id;d.showModal();
}
function saveEdit(){
 const d=app.querySelector<HTMLDialogElement>("#editdialog")!,c=channels.find(x=>x.id===d.dataset.id);if(!c)return;
 const raw=globalRecordObject(c.extras.chlRaw||"{}"),tp=globalRecordObject(c.extras.tpRaw||"{}"),sat=globalRecordObject(c.extras.satRaw||"{}");
 const objects:Record<string,Record<string,any>>={chl:raw,tp,sat};
 d.querySelectorAll<HTMLInputElement>("[data-edit-section][data-edit-key]").forEach(input=>{
  const section=input.dataset.editSection!,key=input.dataset.editKey!,obj=objects[section];
  let val:any=input.type==="checkbox"?input.checked:input.value;
  if(key==="Index")val=Number(input.value);
  if(["Lock","Skip","Hide","CA"].includes(key)){
   const old=obj[key];val=typeof old==="string"?(val?"1":"0"):typeof old==="number"?(val?1:0):val;
  }
  if(["Audio","AudioPID","AudioPid"].includes(key)&&Array.isArray(obj[key])){
   const first=obj[key].find((x:any)=>x&&typeof x==="object"&&"PID" in x);
   if(first)first.PID=val;else obj[key].push({PID:val});
  }else if(["Audio","AudioPID","AudioPid"].includes(key)&&obj[key]&&typeof obj[key]==="object"){
   obj[key].PID=val;
  }else obj[key]=val;
 });
 snapshot();
 c.name=String(raw.Name??c.name);
 c.number=Number(raw.Index??c.number);
 raw.Index=c.number-1;
 c.type=/radio/i.test(String(raw.TVType??c.type))?"Radio":"TV";
 c.provider=String(raw.Provider??c.provider);
 c.frequency=String(tp.Freq??c.frequency);
 c.group=String(sat.Name??c.group);
 c.extras.chlRaw=JSON.stringify(raw);
 if(c.extras.tpRaw||Object.keys(tp).length)c.extras.tpRaw=JSON.stringify(tp);
 if(c.extras.satRaw||Object.keys(sat).length)c.extras.satRaw=JSON.stringify(sat);
 const ti=c.extras.tpIndex,si=c.extras.satIndex;
 channels.forEach(o=>{if(o.id!==c.id&&ti!==undefined&&o.extras.tpIndex===ti)o.extras.tpRaw=JSON.stringify(tp);if(o.id!==c.id&&si!==undefined&&o.extras.satIndex===si)o.extras.satRaw=JSON.stringify(sat);});
 d.close();render();
}

async function showUpdatePopup(info:any){
  const api=window.kanalwerkUpdates;if(!api)return;
  const dialog=document.querySelector<HTMLDialogElement>("#updatedialog");
  if(!dialog)return;
  const version=String(info.version||"Neue Version");
  const notes=info.releaseNotes;
  const noteText=Array.isArray(notes)?notes.map((n:any)=>typeof n==="string"?n:(n.note||"")).join("\n"):typeof notes==="string"?notes:"";
  dialog.querySelector("#update-version")!.textContent="Version "+version+" ist verfügbar.";
  dialog.querySelector("#update-notes")!.textContent=noteText.trim()||"Verbesserungen und Fehlerbehebungen. Die vollständigen Änderungen werden mit dem Update angezeigt.";
  const progress=dialog.querySelector<HTMLElement>("#update-progress")!;
  progress.textContent="";
  const later=dialog.querySelector<HTMLButtonElement>("#update-later")!;
  const now=dialog.querySelector<HTMLButtonElement>("#update-now")!;
  later.onclick=()=>dialog.close();
  now.disabled=false;now.textContent="Update herunterladen";
  now.onclick=async()=>{
    now.disabled=true;now.textContent="Wird heruntergeladen …";
    api.onProgress(percent=>{progress.textContent="Download: "+percent+"%";});
    const result=await api.download();
    if(result.status!=="downloaded"){progress.textContent="Download fehlgeschlagen: "+(result.message||"Bitte später erneut versuchen.");now.disabled=false;now.textContent="Erneut versuchen";return;}
    progress.textContent="Download abgeschlossen.";
    now.textContent="Jetzt installieren";
    now.disabled=false;
    now.onclick=async()=>{await api.install();};
  };
  if(!dialog.open)dialog.showModal();
}

async function load(file:File){
  try{const text=await file.text();const parsed=parseFile(text,file.name);snapshot();channels=parsed;fileName=file.name;selected.clear();filter="Alle";query="";render();}
  catch(e){uiAlert(e instanceof Error?e.message:"Datei konnte nicht gelesen werden.");}
}
declare global { interface Window { kanalwerkUpdates?: { check:()=>Promise<any>; download:()=>Promise<any>; install:()=>Promise<any>; onProgress:(callback:(percent:number)=>void)=>void; onAvailable:(callback:(info:any)=>void)=>void } } }

async function updateApp(){
  const api=window.kanalwerkUpdates;
  if(!api){uiAlert("Die Update-Funktion ist nur in der installierten Windows-App verfügbar.");return;}
  const result=await api.check();
  if(result.status==="dev"){uiAlert("Updates können nur in der installierten Windows-App geprüft werden.");return;}
  if(result.status==="current"){uiAlert("Kanalwerk ist bereits auf dem neuesten Stand (Version "+result.version+").");return;}
  if(result.status==="error"){uiAlert("Update-Prüfung fehlgeschlagen: "+result.message);return;}
  if(result.status==="available")showUpdatePopup({version:result.version,releaseNotes:result.releaseNotes||""});

}


const SUPABASE_URL="https://iunmaxzfdaqozgqnjkxu.supabase.co";
const SUPABASE_KEY="sb_publishable_QOiE54-QVuGSz2h22xRhIQ_ilHX_2Rz";
let adminAccessToken="";
async function supabaseFetch(path:string,options:RequestInit={}){
  const headers=new Headers(options.headers||{});
  headers.set("apikey",SUPABASE_KEY);
  headers.set("Content-Type","application/json");
  if(adminAccessToken)headers.set("Authorization","Bearer "+adminAccessToken);
  else headers.set("Authorization","Bearer "+SUPABASE_KEY);
  const response=await fetch(SUPABASE_URL+path,{...options,headers});
  const body=await response.text();
  if(!response.ok)throw new Error(body||("Supabase-Fehler "+response.status));
  return body?JSON.parse(body):null;
}
async function supabasePublicFetch(path:string,options:RequestInit={}){
  const headers=new Headers(options.headers||{});
  headers.set("apikey",SUPABASE_KEY);
  headers.set("Authorization","Bearer "+SUPABASE_KEY);
  headers.set("Content-Type","application/json");
  const response=await fetch(SUPABASE_URL+path,{...options,headers});
  const body=await response.text();
  if(!response.ok)throw new Error("HTTP "+response.status+": "+(body||"Supabase-Fehler"));
  return body?JSON.parse(body):null;
}

function makeDialog(id:string,title:string,content:string){
  let d=document.getElementById(id) as HTMLDialogElement|null;
  if(!d){d=document.createElement("dialog");d.id=id;document.body.appendChild(d);}
  d.innerHTML=`<h2>${title}</h2>${content}<div class="dialogactions"><button type="button" data-close>Schließen</button></div>`;
  d.querySelector("[data-close]")?.addEventListener("click",()=>d?.close());
  return d;
}

function confirmTicketDelete(subject:string):Promise<boolean>{
 return uiConfirm("Ticket „"+subject+"“ und der gesamte Nachrichtenverlauf werden endgültig gelöscht. Diese Aktion kann nicht rückgängig gemacht werden.","Ticket wirklich löschen?");
}

async function sha256Hex(value:string){
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,"0")).join("");
}
function newReplyToken(){
  return [...crypto.getRandomValues(new Uint8Array(32))].map(x=>x.toString(16).padStart(2,"0")).join("");
}
function supportTicketDialog(){
  const d=makeDialog("support-ticket-dialog","Support-Ticket erstellen",'<p>Beschreibe dein Problem. Nach dem Absenden erhältst du eine Ticketnummer und einen geheimen Zugangscode. Bewahre beides auf.</p><form id="support-ticket-form"><label>Name<input name="name" required maxlength="100"></label><label>E-Mail<input name="email" type="email" required maxlength="200"></label><label>Kategorie<select name="category" required><option value="">Bitte auswählen</option><option>Import / Dateiformat</option><option>Sender bearbeiten</option><option>Export</option><option>Fehler / Absturz</option><option>Funktionswunsch</option><option>Sonstiges</option></select></label><label>Betreff<input name="subject" required maxlength="160"></label><label>Nachricht<textarea name="message" required maxlength="5000" rows="5"></textarea></label><button class="primary" type="submit">Ticket absenden</button><p id="ticket-result" role="status"></p></form>');
  const form=d.querySelector<HTMLFormElement>("#support-ticket-form")!;
  form.addEventListener("submit",async e=>{
    e.preventDefault();const button=form.querySelector<HTMLButtonElement>('button[type="submit"]')!;button.disabled=true;
    const data=new FormData(form),result=d!.querySelector<HTMLElement>("#ticket-result")!;
    try{
      const ticketId=crypto.randomUUID(),token=newReplyToken(),hash=await sha256Hex(token);
      await supabasePublicFetch("/rest/v1/support_tickets",{method:"POST",headers:{"Prefer":"return=minimal"},body:JSON.stringify({id:ticketId,name:String(data.get("name")).trim(),email:String(data.get("email")).trim(),category:String(data.get("category")),subject:String(data.get("subject")).trim(),message:String(data.get("message")).trim(),status:"Offen",reply_token_hash:hash})});
      form.innerHTML='<p><strong>Dein Ticket wurde übermittelt.</strong></p><p>Ticketnummer:</p><code>'+escapeHtml(ticketId)+'</code><p>Geheimer Zugangscode (nur jetzt sichtbar):</p><code class="ticket-secret">'+escapeHtml(token)+'</code><p><strong>Speichere beide Angaben sicher.</strong> Ohne den Zugangscode kannst du die Unterhaltung später nicht öffnen.</p><button type="button" class="primary" id="copy-ticket-access">Zugangsdaten kopieren</button>';
      form.querySelector("#copy-ticket-access")?.addEventListener("click",()=>void navigator.clipboard.writeText("Ticketnummer: "+ticketId+"\nZugangscode: "+token));
    }catch(err){const detail=err instanceof Error?err.message:String(err);result.textContent="Senden fehlgeschlagen: "+detail;button.disabled=false;console.error("Support-Ticket konnte nicht erstellt werden:",err);}
  });
  d.showModal();
}
async function loadUserTicketThread(host:HTMLElement,ticketId:string,token:string){
  host.textContent="Unterhaltung wird geladen …";
  try{
    const rows=await supabaseFetch("/rest/v1/rpc/get_support_ticket_messages",{method:"POST",body:JSON.stringify({p_ticket_id:ticketId,p_reply_token:token})});
    host.innerHTML=(rows||[]).map((m:any)=>'<div class="ticket-message"><b>'+escapeHtml(m.sender)+'</b><small>'+new Date(m.created_at).toLocaleString("de-DE")+'</small><p>'+escapeHtml(m.message)+'</p></div>').join("")||"<p>Noch keine Antworten vorhanden.</p>";
    host.insertAdjacentHTML("beforeend",'<form id="user-ticket-reply"><label>Deine Antwort<textarea name="message" required maxlength="5000" rows="4"></textarea></label><button class="primary" type="submit">Antwort senden</button></form>');
    host.querySelector<HTMLFormElement>("#user-ticket-reply")?.addEventListener("submit",async e=>{
      e.preventDefault();const form=e.currentTarget as HTMLFormElement,button=form.querySelector<HTMLButtonElement>("button")!;button.disabled=true;
      try{await supabaseFetch("/rest/v1/rpc/send_support_ticket_message",{method:"POST",body:JSON.stringify({p_ticket_id:ticketId,p_reply_token:token,p_message:String(new FormData(form).get("message")||"").trim()})});await loadUserTicketThread(host,ticketId,token);}
      catch(err){uiAlert("Antwort fehlgeschlagen. Prüfe Ticketnummer und Zugangscode.");button.disabled=false;console.error(err);}
    });
  }catch(err){host.textContent="Ticket nicht gefunden oder Zugangscode ungültig.";console.error(err);}
}
function openUserTicketDialog(){
  const d=makeDialog("open-user-ticket-dialog","Ticket-Unterhaltung öffnen",'<form id="open-user-ticket-form"><label>Ticketnummer<input name="ticket" required></label><label>Geheimer Zugangscode<input name="token" required autocomplete="off"></label><button class="primary" type="submit">Unterhaltung öffnen</button></form><div id="user-ticket-thread"></div>');
  d.querySelector<HTMLFormElement>("#open-user-ticket-form")!.addEventListener("submit",async e=>{e.preventDefault();const fd=new FormData(e.currentTarget as HTMLFormElement);await loadUserTicketThread(d!.querySelector<HTMLElement>("#user-ticket-thread")!,String(fd.get("ticket")).trim(),String(fd.get("token")).trim());});
  d.showModal();
}
async function adminTicketsDialog(){
  const d=makeDialog("admin-tickets-dialog","Kanalwerk – Admin-Login",'<form id="admin-login-form"><label>Admin-E-Mail<input name="email" type="email" required autocomplete="username"></label><label>Passwort<input name="password" type="password" required autocomplete="current-password"></label><button class="primary" type="submit">Anmelden</button></form><div id="admin-ticket-list"></div>');
  d.style.width="min(760px,calc(100% - 28px))";
  const form=d.querySelector<HTMLFormElement>("#admin-login-form")!;
  form.addEventListener("submit",async e=>{
    e.preventDefault();const fd=new FormData(form),host=d!.querySelector<HTMLElement>("#admin-ticket-list")!;host.textContent="Anmeldung läuft …";
    try{
      const auth=await supabaseFetch("/auth/v1/token?grant_type=password",{method:"POST",body:JSON.stringify({email:String(fd.get("email")),password:String(fd.get("password"))})});
      adminAccessToken=auth.access_token;
      const tickets=await supabaseFetch("/rest/v1/support_tickets?select=id,created_at,name,email,category,subject,message,status&order=created_at.desc");
      host.innerHTML='<h3>Support-Tickets (' + tickets.length + ')</h3><div class="ticket-tools"><input id="ticket-search" type="search" placeholder="Tickets suchen: Betreff, Name, E-Mail …"><select id="ticket-filter"><option value="">Alle Status</option><option>Offen</option><option>In Bearbeitung</option><option>Erledigt</option></select></div>'+(tickets.length?tickets.map((t:any)=>'<article class="ticket-card" data-admin-ticket="'+escapeHtml(t.id)+'"><b>'+escapeHtml(t.subject)+'</b><p>'+escapeHtml(t.category)+' · '+escapeHtml(t.name)+' · '+escapeHtml(t.email)+'</p><p>'+escapeHtml(t.message)+'</p><label>Status<select data-ticket-status="'+escapeHtml(t.id)+'"><option '+(t.status==="Offen"?"selected":"") +'>Offen</option><option '+(t.status==="In Bearbeitung"?"selected":"") +'>In Bearbeitung</option><option '+(t.status==="Erledigt"?"selected":"") +'>Erledigt</option></select></label><small>'+new Date(t.created_at).toLocaleString("de-DE")+'</small><div class="admin-thread" data-thread-for="'+escapeHtml(t.id)+'">Nachrichten werden geladen …</div><form data-admin-reply="'+escapeHtml(t.id)+'"><label>Antwort vom Support<textarea name="message" required maxlength="5000" rows="3"></textarea></label><button class="primary" type="submit">Antwort senden</button></form><button type="button" class="ticket-delete" data-ticket-delete="'+escapeHtml(t.id)+'">Ticket endgültig löschen</button></article>').join(""):"<p>Keine Tickets vorhanden.</p>");
      for(const t of tickets){
        const thread=host.querySelector<HTMLElement>('[data-thread-for="'+CSS.escape(t.id)+'"]');
        try{const messages=await supabaseFetch("/rest/v1/support_ticket_messages?ticket_id=eq."+encodeURIComponent(t.id)+"&select=id,sender,message,created_at&order=created_at.asc");if(thread)thread.innerHTML=(messages||[]).map((m:any)=>'<div class="ticket-message"><b>'+escapeHtml(m.sender)+'</b><small>'+new Date(m.created_at).toLocaleString("de-DE")+'</small><p>'+escapeHtml(m.message)+'</p></div>').join("")||"<p>Noch keine Antworten.</p>";}
        catch{if(thread)thread.textContent="Nachrichten konnten nicht geladen werden.";}
      }
      const applyTicketFilters=()=>{
        const term=(host.querySelector<HTMLInputElement>("#ticket-search")?.value||"").toLocaleLowerCase("de-DE");
        const status=host.querySelector<HTMLSelectElement>("#ticket-filter")?.value||"";
        host.querySelectorAll<HTMLElement>("[data-admin-ticket]").forEach(card=>{
          const text=(card.textContent||"").toLocaleLowerCase("de-DE");
          const select=card.querySelector<HTMLSelectElement>("[data-ticket-status]");
          card.hidden=!(text.includes(term)&&(!status||select?.value===status));
        });
      };
      host.querySelector<HTMLInputElement>("#ticket-search")?.addEventListener("input",applyTicketFilters);
      host.querySelector<HTMLSelectElement>("#ticket-filter")?.addEventListener("change",applyTicketFilters);
      host.querySelectorAll<HTMLButtonElement>("[data-ticket-delete]").forEach(button=>button.addEventListener("click",async()=>{
        const ticketId=button.dataset.ticketDelete!;
        const card=button.closest<HTMLElement>("[data-admin-ticket]");
        const subject=card?.querySelector("b")?.textContent||"dieses Ticket";
        if(!await confirmTicketDelete(subject))return;
        button.disabled=true;
        try{
          await supabaseFetch("/rest/v1/support_tickets?id=eq."+encodeURIComponent(ticketId),{method:"DELETE",headers:{"Prefer":"return=minimal"}});
          card?.remove();
          const heading=host.querySelector("h3");
          if(heading){const count=host.querySelectorAll("[data-admin-ticket]").length;heading.textContent="Support-Tickets ("+count+")";}
        }catch(err){uiAlert("Ticket konnte nicht gelöscht werden. Prüfe die DELETE-Berechtigung in Supabase.");button.disabled=false;console.error(err);}
      }));
      host.querySelectorAll<HTMLSelectElement>("[data-ticket-status]").forEach(sel=>sel.addEventListener("change",async()=>{try{await supabaseFetch("/rest/v1/support_tickets?id=eq."+encodeURIComponent(sel.dataset.ticketStatus!),{method:"PATCH",headers:{"Prefer":"return=minimal"},body:JSON.stringify({status:sel.value})});}catch{uiAlert("Status konnte nicht gespeichert werden.");}}));
      host.querySelectorAll<HTMLFormElement>("[data-admin-reply]").forEach(reply=>reply.addEventListener("submit",async e=>{
        e.preventDefault();const ticketId=reply.dataset.adminReply!,button=reply.querySelector<HTMLButtonElement>("button")!;button.disabled=true;
        try{await supabaseFetch("/rest/v1/support_ticket_messages",{method:"POST",headers:{"Prefer":"return=minimal"},body:JSON.stringify({ticket_id:ticketId,sender:"Support",message:String(new FormData(reply).get("message")||"").trim()})});const messages=await supabaseFetch("/rest/v1/support_ticket_messages?ticket_id=eq."+encodeURIComponent(ticketId)+"&select=id,sender,message,created_at&order=created_at.asc");const thread=host.querySelector<HTMLElement>('[data-thread-for="'+CSS.escape(ticketId)+'"]');if(thread)thread.innerHTML=messages.map((m:any)=>'<div class="ticket-message"><b>'+escapeHtml(m.sender)+'</b><small>'+new Date(m.created_at).toLocaleString("de-DE")+'</small><p>'+escapeHtml(m.message)+'</p></div>').join("");reply.reset();}
        catch(err){uiAlert("Antwort konnte nicht gespeichert werden. Prüfe die Nachrichten-Berechtigungen.");console.error(err);}
        finally{button.disabled=false;}
      }));
      form.hidden=true;
    }catch(err){host.textContent="Anmeldung fehlgeschlagen. Prüfe E-Mail und Passwort sowie die Admin-Berechtigung.";adminAccessToken="";console.error(err);}
  });
  d.showModal();
}

function action(a:string){
  if(a==="request-format"){const model=app.querySelector<HTMLInputElement>("#request-model")?.value.trim()||"Nicht angegeben";const ext=app.querySelector<HTMLInputElement>("#request-extension")?.value.trim()||"";if(!ext){uiAlert("Bitte gib die gewünschte Dateiendung an.");return;}const normalized=ext.startsWith(".")?ext:"."+ext;const title="Unterstützung für "+selectedBrand+" "+normalized+" anfragen";const body="Receiver-Marke: "+selectedBrand+"\nReceiver-Modell: "+model+"\nGewünschte Dateiendung: "+normalized+"\n\nBitte prüft, ob dieses Format in Kanalwerk unterstützt werden kann.";const url="https://github.com/aaronguilapps-lab/Kanalwerk-NEUNEU/issues/new?title="+encodeURIComponent(title)+"&body="+encodeURIComponent(body);window.open(url,"_blank","noopener,noreferrer");return;}
  if(a==="open"){app.querySelector<HTMLInputElement>("#fileinput")?.click();return;}
  if(a==="add"){snapshot();channels.push({id:uid(),number:channels.length+1,name:"Neuer Sender",type:"TV",provider:"",group:"",frequency:"",source:"",extras:{}});render();edit(channels[channels.length-1].id);return;}
  if(a==="delete"){if(!selected.size)return;snapshot();channels=channels.filter(c=>!selected.has(c.id));selected.clear();channels.forEach((c,i)=>c.number=i+1);render();return;}
  if(a==="undo"){const old=undoStack.pop();if(old){channels=old;selected.clear();render();}return;}
  if(a==="paste"){uiAlert("Bitte importiere eine .chl-Datei über „Datei auswählen“.");return;}
  if(a==="export"){exportFile();return;}
  if(a==="updates"){void updateApp();return;}if(a==="favorite"){favoriteToggle();return;}if(a==="multi"){multiEdit();return;}if(a==="pid"){pidCheck();return;}if(a==="duplicates"){duplicateCheck();return;}if(a==="transponders"){transponderView();return;}if(a==="columns"){columnsDialog();return;}if(a==="dark"){darkToggle();return;}
  if(a==="sort"){app.querySelector<HTMLSelectElement>("#sort")?.focus();return;}
  if(a==="restore"){restoreBackup();return;}
  if(a==="help-formats"){uiAlert("Importierbar: CHL (.chl), M3U (.m3u/.m3u8), CSV/TSV (.csv/.tsv) sowie VDR-Kanallisten (.conf, Erkennung über den Dateiinhalt). Receiver-Backups wie .sdx, .db, .bin und .rs232 sind noch nicht importierbar.");return;}
  if(a==="help-ticket"){supportTicketDialog();return;}
  if(a==="ticket-open"){openUserTicketDialog();return;}
  if(a==="admin-tickets"){adminTicketsDialog();return;}
  if(a==="help")uiAlert("Wähle im Hilfe-Menü ein Thema oder erstelle ein Support-Ticket."); 
}
function exportFile(){
  const ext=fileName.split(".").pop()?.toLowerCase()||"csv";
  let content="",type="text/plain";
  if(ext==="chl"){
    const retained = chlRecords.filter(r=>r.Type!=="ch").map(r=>({...r}));
    const tpUpdates=new Map<string,Record<string,any>>(),satUpdates=new Map<string,Record<string,any>>();
    channels.forEach(c=>{try{if(c.extras.tpRaw&&c.extras.tpIndex!==undefined)tpUpdates.set(c.extras.tpIndex,JSON.parse(c.extras.tpRaw));if(c.extras.satRaw&&c.extras.satIndex!==undefined)satUpdates.set(c.extras.satIndex,JSON.parse(c.extras.satRaw));}catch{}});
    retained.forEach(r=>{if(r.Type==="tp"&&tpUpdates.has(String(r.Index)))Object.assign(r,tpUpdates.get(String(r.Index)));if(r.Type==="sat"&&satUpdates.has(String(r.Index)))Object.assign(r,satUpdates.get(String(r.Index)));});
    const updated = channels.map((c,i)=>{
      const original = chlRecords.find(r=>r.Type==="ch" && Number(r.Index)+1===c.number);
      const raw = c.extras.chlRaw ? JSON.parse(c.extras.chlRaw) : (original ? {...original} : {
        Type:"ch", TVType:c.type, Index:i, TPIndex:0, SID:"0", Name:c.name, VideoPID:0, PcrPID:0, PmtPID:0, TTXPID:0,
        Provider:c.provider, CA:0, Lock:0, Skip:0, Hide:0, VideoType:"MPEG-2", t2miPg:0, t2miPlpId:0, t2miPayloadPid:0,
        Audio:[], Sub:[], sattv:null, data_pid:null, PvtPID:null, CaSystemIdList:null
      });
      raw.Index=i; raw.Name=c.name; raw.Provider=c.provider; raw.TVType=c.type;
      return raw;
    });
    const indexRecord = retained.find(r=>r.Type==="index");
    if(indexRecord){indexRecord.ChTV=updated.filter(r=>r.TVType!=="Radio").length;indexRecord.CHRadio=updated.filter(r=>r.TVType==="Radio").length;}
    content=[...retained,...updated].map(r=>JSON.stringify(r,null,2)).join("\\n")+"\\n";
    type="application/json;charset=utf-8";
  }
  else if(ext==="m3u"||ext==="m3u8"){content="#EXTM3U\n"+channels.map(c=>`#EXTINF:-1 tvg-id="${c.provider}" group-title="${c.group}"${c.type==="Radio"?' radio="true"':""},${c.name}\n${c.source}`).join("\n");}
  else {const cols=["Nummer","Name","Typ","Anbieter","Gruppe","Frequenz"];content="\uFEFF"+cols.join(";")+"\r\n"+channels.map(c=>[c.number,c.name,c.type,c.provider,c.group,c.frequency].map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(";")).join("\r\n");type="text/csv;charset=utf-8";}
  const blob=new Blob([content],{type}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=(fileName.replace(/\.[^.]+$/,"")||"kanalwerk")+"_NEU."+((ext==="chl")?"chl":(ext==="m3u8")?"m3u8":ext==="m3u"?"m3u":"csv");a.click();URL.revokeObjectURL(url);
}
document.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="z"){e.preventDefault();action("undo");}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="o"){e.preventDefault();action("open");}if(e.key==="Delete"&&selected.size)action("delete");if(e.key==="Escape")app.querySelector<HTMLDialogElement>("#editdialog")?.close();});
document.addEventListener("dragover",e=>{e.preventDefault();document.body.classList.add("dragging");});
document.addEventListener("dragleave",()=>document.body.classList.remove("dragging"));
document.addEventListener("drop",e=>{e.preventDefault();document.body.classList.remove("dragging");const f=(e as DragEvent).dataTransfer?.files[0];if(f)void load(f);});
try{favorites=new Set(JSON.parse(localStorage.getItem("kw-favorites")||"[]"));hiddenColumns=new Set(JSON.parse(localStorage.getItem("kw-columns")||"[]"));darkMode=localStorage.getItem("kw-dark")==="1";if(darkMode)applyTheme();}catch{}
render();
// Keine automatische Wiederherstellung beim Neuladen. Manuell weiterhin über Datei > Sicherung wiederherstellen möglich.
window.addEventListener("beforeunload",saveBackup);
fetch("./app-info.json").then(r=>r.ok?r.json():null).then(info=>{
  if(info?.lastUpdated){appLastUpdated=new Date(info.lastUpdated+"T12:00:00").toLocaleDateString("de-DE");const el=document.querySelector("#appupdated");if(el)el.textContent=appLastUpdated;}
}).catch(()=>{});
if(window.kanalwerkUpdates){
  window.kanalwerkUpdates.onAvailable(info=>showUpdatePopup(info));
}

