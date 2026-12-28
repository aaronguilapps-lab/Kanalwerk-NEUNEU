import "./styles.css";

type Channel = {
  id: string; number: number; name: string; type: "TV" | "Radio";
  provider: string; group: string; frequency: string; source: string;
  extras: Record<string, string>;
};

const app = document.querySelector<HTMLDivElement>("#app")!;
let channels: Channel[] = [];
let selected = new Set<string>();
let filter: "Alle" | "TV" | "Radio" = "Alle";
let query = "";
let fileName = "";
let undoStack: Channel[][] = [];
let selectedFormat = "CHL";
let selectedBrand = "GTMedia";
const brandFormats: Record<string, string[]> = {
  GTMedia: [".chl", ".sdx", "modellabhängig weitere"],
  Engel: [".abs", "modellabhängig weitere"],
  Ferguson: [".abs", "modellabhängig weitere"],
  Qviart: [".sdx", ".db", "modellabhängig weitere"],
  Iris: [".bin", ".xml", "modellabhängig weitere"],
  Viark: [".chl", ".sdx", "modellabhängig weitere"]
};
let appLastUpdated = "28.12.2026";
let chlRecords: Record<string, any>[] = [];

const uid = () => crypto.randomUUID();
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
const snapshot = () => { undoStack.push(channels.map(c => ({...c, extras:{...c.extras}}))); if (undoStack.length > 50) undoStack.shift(); };
const visible = () => channels.filter(c => (filter === "Alle" || c.type === filter) && [c.name,c.provider,c.group,c.frequency].join(" ").toLowerCase().includes(query.toLowerCase()));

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
  if (!name.toLowerCase().endsWith(".chl")) throw new Error("Bitte wähle eine .chl-Datei. Andere Formate werden derzeit nicht angeboten.");
  const format = detect(text, name);
  if (format === "CHL") {
    // CHL v1 besteht aus mehreren direkt aneinandergehängten JSON-Objekten.
    // JSON.parse auf dem Gesamttext funktioniert deshalb nicht; Objekte einzeln lesen.
    const jsonDecoder = (source: string) => {
      const out: Record<string, any>[] = [];
      let at = 0;
      while (at < source.length) {
        while (at < source.length && /\s/.test(source[at])) at++;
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
  throw new Error("Das Dateiformat konnte nicht erkannt werden. Unterstützt wird derzeit ausschließlich CHL (.chl). Weitere Formate folgen.");
}

function render() {
  const rows=visible().slice().sort((a,b)=>a.number-b.number);
  const detailKeys = Array.from(new Set(channels.flatMap(c => {
    const keys:string[]=[];
    for (const [prefix,raw] of [["",c.extras.chlRaw],["TP.",c.extras.tpRaw],["SAT.",c.extras.satRaw]] as [string,string][]) {
      try { const obj=raw?JSON.parse(raw):{}; keys.push(...Object.keys(obj).filter(k=>!(prefix===""&&["Name","Provider","TVType","Index"].includes(k))).map(k=>prefix+k)); } catch {}
    }
    return keys;
  })));
  const rawDetails = (c:Channel, key:string) => { try { const prefix=key.startsWith("TP.")?"TP.":key.startsWith("SAT.")?"SAT.":""; const field=prefix?key.slice(prefix.length):key; const raw=prefix==="TP."?c.extras.tpRaw:prefix==="SAT."?c.extras.satRaw:c.extras.chlRaw; const obj=raw?JSON.parse(raw):{}; const v=obj[field]; return v===undefined?"":typeof v==="object"?JSON.stringify(v):String(v); } catch { return ""; } };
  app.innerHTML=`
    <header class="titlebar"><div class="brand"><span class="brandmark">K</span><div><strong>Kanalwerk</strong><small>Senderlisten-Editor</small></div></div><div class="window-actions">● ● ●</div></header>
    <nav class="menubar"><button data-action="open">Datei</button><button data-action="undo">Bearbeiten</button><button data-action="view">Ansicht</button><button data-action="sort">Sortieren</button><button data-action="help">Hilfe</button></nav>
    <div class="toolbar"><button class="primary" data-action="open">Datei öffnen</button><button data-action="add" ${channels.length?"":"disabled"}>＋ Sender</button><button data-action="delete" ${selected.size?"":"disabled"}>Löschen</button><button data-action="undo" ${undoStack.length?"":"disabled"}>↶ Rückgängig</button><span class="toolspacer"></span><button data-action="export" ${channels.length?"":"disabled"}>Exportieren</button><button data-action="updates">Nach Updates suchen</button></div>
    <main class="layout">
      <aside class="sidebar"><div class="sidehead">RECEIVER-MARKE</div><select class="brandselect" id="brandselect" aria-label="Receiver-Marke">${Object.keys(brandFormats).map(brand=>`<option value="${brand}" ${selectedBrand===brand?"selected":""}>${brand}</option>`).join("")}</select><div class="brandformats"><b>${selectedBrand} – typische Formate</b><p>${brandFormats[selectedBrand].map(x=>escapeHtml(x)).join(" · ")}</p><small>Je nach Modell und Firmware unterschiedlich. Die Anzeige bedeutet nicht, dass jedes Format bereits importierbar ist.</small></div><div class="lastupdated"><span>Letzte Aktualisierung</span><b>${escapeHtml(appLastUpdated)}</b></div><div class="sidehead">KANALLISTE</div><button class="sideitem ${filter==="Alle"?"active":""}" data-filter="Alle">▦ Alle Sender <b>${channels.length}</b></button><button class="sideitem ${filter==="TV"?"active":""}" data-filter="TV">▣ TV <b>${channels.filter(c=>c.type==="TV").length}</b></button><button class="sideitem ${filter==="Radio"?"active":""}" data-filter="Radio">♫ Radio <b>${channels.filter(c=>c.type==="Radio").length}</b></button><div class="sidefoot">${fileName?escapeHtml(fileName):"Keine Datei geladen"}<br><small>${channels.length} Sender erkannt</small></div></aside>
      <section class="workspace">
        ${channels.length?"" : `<div class="empty"><div class="uploadicon">⇧</div><h1>Senderliste öffnen</h1><p>Lade eine Senderliste hoch oder ziehe eine Datei in dieses Fenster.</p><button class="primary" data-action="open">Datei auswählen</button><div class="formats">CHL (.chl)</div></div>`}
        ${channels.length?`<div class="tabletop"><div><h1>Sender</h1><p>${rows.length} von ${channels.length} Einträgen</p></div><input id="search" placeholder="⌕  Sender suchen …" value="${escapeHtml(query)}"><select id="sort"><option value="">Sortieren …</option><option value="name">Name A–Z</option><option value="number">Sendernummer</option><option value="frequency">Frequenz</option></select></div>
        <div class="tablewrap"><table><thead><tr><th><input type="checkbox" id="selectall"></th><th>Nr.</th><th>Sendername</th><th>Typ</th><th>Anbieter</th><th>Gruppe</th><th>Frequenz</th>${detailKeys.map(k=>`<th>${escapeHtml(k)}</th>`).join("")}<th>Bearbeiten</th></tr></thead><tbody>${rows.map(c=>`<tr data-id="${c.id}" title="Doppelklick zum Bearbeiten"><td><input type="checkbox" data-select="${c.id}" ${selected.has(c.id)?"checked":""}></td><td>${c.number}</td><td class="channelname"><span class="avatar">${escapeHtml(c.name.slice(0,1).toUpperCase())}</span><button class="linklike" data-edit="${c.id}">${escapeHtml(c.name)}</button></td><td><span class="typepill">${c.type}</span></td><td>${escapeHtml(c.provider)}</td><td>${escapeHtml(c.group)}</td><td>${escapeHtml(c.frequency)}</td>${detailKeys.map(k=>`<td>${escapeHtml(rawDetails(c,k))}</td>`).join("")}<td><button class="iconbtn" data-edit="${c.id}">✎</button></td></tr>`).join("")}</tbody></table></div>`:""}
      </section>
    </main>
    <footer><span><i class="dot"></i> Lokal im Browser verarbeitet</span><span>${channels.length} Sender · ${fileName?escapeHtml(fileName):"Bereit"}</span></footer>
    <input id="fileinput" type="file" hidden accept=".chl"/>
    <dialog id="updatedialog"><h2 id="update-title">Kanalwerk-Update verfügbar</h2><p id="update-version"></p><div id="update-notes" class="updatenotes"></div><p id="update-progress" class="updateprogress"></p><div class="dialogactions"><button id="update-later">Später</button><button class="primary" id="update-now">Update herunterladen</button></div></dialog>
    <dialog id="editdialog"><form method="dialog" id="editform"><h2>Sender bearbeiten</h2><label>Sendername<input name="name" required></label><div class="formrow"><label>Nummer<input name="number" type="number" min="1"></label><label>Typ<select name="type"><option>TV</option><option>Radio</option></select></label></div><label>Anbieter<input name="provider"></label><label>Gruppe<input name="group"></label><label>Frequenz<input name="frequency"></label><details open><summary><b>Senderdaten</b> (JSON)</summary><label>Alle Senderfelder<textarea name="rawRecord" rows="9" spellcheck="false"></textarea></label></details><details open><summary><b>Transponderdaten</b> (JSON)</summary><label>Frequenz, Polarisation, Symbolrate, FEC usw. – alle vorhandenen Felder<textarea name="tpRecord" rows="8" spellcheck="false"></textarea></label></details><details open><summary><b>Satellitendaten</b> (JSON)</summary><label>Satellit, Position und weitere vorhandene Felder<textarea name="satRecord" rows="6" spellcheck="false"></textarea></label></details><div class="dialogactions"><button value="cancel">Abbrechen</button><button class="primary" value="save">Speichern</button></div></form></dialog>
  `;
  app.querySelector<HTMLSelectElement>("#brandselect")?.addEventListener("change",e=>{selectedBrand=(e.target as HTMLSelectElement).value;render();});
  app.querySelector<HTMLSelectElement>("#fileformat")?.addEventListener("change",e=>{selectedFormat=(e.target as HTMLSelectElement).value;});
  app.querySelectorAll<HTMLElement>("[data-action]").forEach(b=>b.addEventListener("click",()=>action(b.dataset.action!)));
  app.querySelectorAll<HTMLElement>("[data-filter]").forEach(b=>b.addEventListener("click",()=>{filter=b.dataset.filter as typeof filter;render();}));
  app.querySelectorAll<HTMLInputElement>("[data-select]").forEach(b=>b.addEventListener("change",()=>{b.checked?selected.add(b.dataset.select!):selected.delete(b.dataset.select!);render();}));
  app.querySelector<HTMLInputElement>("#selectall")?.addEventListener("change",e=>{const on=(e.target as HTMLInputElement).checked;rows.forEach(c=>on?selected.add(c.id):selected.delete(c.id));render();});
  app.querySelector<HTMLInputElement>("#search")?.addEventListener("input",e=>{query=(e.target as HTMLInputElement).value;const pos=(e.target as HTMLInputElement).selectionStart;render();const el=app.querySelector<HTMLInputElement>("#search")!;el.focus();el.setSelectionRange(pos,pos);});
  app.querySelector<HTMLSelectElement>("#sort")?.addEventListener("change",e=>{const k=(e.target as HTMLSelectElement).value as "name"|"number"|"frequency";if(k){snapshot();channels.sort((a,b)=>String(a[k]).localeCompare(String(b[k]),"de",{numeric:true}));channels.forEach((c,i)=>c.number=i+1);render();}});
  app.querySelectorAll<HTMLElement>("[data-edit]").forEach(b=>b.addEventListener("click",()=>edit(b.dataset.edit!)));
  app.querySelectorAll<HTMLTableRowElement>("tr[data-id]").forEach(row=>row.addEventListener("dblclick",e=>{if((e.target as HTMLElement).closest("input,button"))return;edit(row.dataset.id!);}));
  app.querySelector<HTMLInputElement>("#fileinput")?.addEventListener("change",async e=>{const f=(e.target as HTMLInputElement).files?.[0];if(f)await load(f);});
  app.querySelector<HTMLTextAreaElement>("#paste")?.addEventListener("keydown",e=>{if(e.ctrlKey&&e.key==="Enter")action("paste");});
  app.querySelector("#editform")?.addEventListener("submit",e=>{e.preventDefault();saveEdit();});
}

function edit(id:string) {
  const c=channels.find(x=>x.id===id);if(!c)return;
  const d=app.querySelector<HTMLDialogElement>("#editdialog")!,f=d.querySelector("form")!;
  (f.elements.namedItem("name") as HTMLInputElement).value=c.name;
  (f.elements.namedItem("number") as HTMLInputElement).value=String(c.number);
  (f.elements.namedItem("type") as HTMLSelectElement).value=c.type;
  (f.elements.namedItem("provider") as HTMLInputElement).value=c.provider;
  (f.elements.namedItem("group") as HTMLInputElement).value=c.group;
  (f.elements.namedItem("frequency") as HTMLInputElement).value=c.frequency;
  (f.elements.namedItem("rawRecord") as HTMLTextAreaElement).value=c.extras.chlRaw ? JSON.stringify(JSON.parse(c.extras.chlRaw),null,2) : JSON.stringify(c.extras,null,2);
  (f.elements.namedItem("tpRecord") as HTMLTextAreaElement).value=c.extras.tpRaw ? JSON.stringify(JSON.parse(c.extras.tpRaw),null,2) : "{}";
  (f.elements.namedItem("satRecord") as HTMLTextAreaElement).value=c.extras.satRaw ? JSON.stringify(JSON.parse(c.extras.satRaw),null,2) : "{}";
  d.dataset.id=id;d.showModal();
}
function saveEdit(){
  const d=app.querySelector<HTMLDialogElement>("#editdialog")!,f=d.querySelector("form")!,id=d.dataset.id;
  const c=channels.find(x=>x.id===id);if(!c)return;
  const data=new FormData(f); let raw:Record<string,any>,tp:Record<string,any>,sat:Record<string,any>;
  try {
    raw=JSON.parse(String(data.get("rawRecord")||"{}")); tp=JSON.parse(String(data.get("tpRecord")||"{}")); sat=JSON.parse(String(data.get("satRecord")||"{}"));
    if(!raw||typeof raw!=="object"||Array.isArray(raw)||!tp||typeof tp!=="object"||Array.isArray(tp)||!sat||typeof sat!=="object"||Array.isArray(sat)) throw new Error();
  } catch { alert("Mindestens ein Datenbereich enthält kein gültiges JSON. Bitte Syntax prüfen."); return; }
  snapshot();c.name=String(data.get("name"));c.number=Number(data.get("number"))||c.number;c.type=data.get("type") as "TV"|"Radio";c.provider=String(data.get("provider")||"");c.group=String(data.get("group")||"");c.frequency=String(data.get("frequency")||"");
  if(c.extras.chlRaw){raw.Name=c.name;raw.Provider=c.provider;raw.TVType=c.type;raw.Index=c.number-1;c.extras.chlRaw=JSON.stringify(raw);
    if("Freq" in tp)tp.Freq=c.frequency;
    if("Name" in sat)sat.Name=c.group;
    const tpIndex=c.extras.tpIndex, satIndex=c.extras.satIndex;
    channels.forEach(other=>{if(other.extras.tpIndex===tpIndex&&tpIndex!==undefined)other.extras.tpRaw=JSON.stringify(tp);if(other.extras.satIndex===satIndex&&satIndex!==undefined)other.extras.satRaw=JSON.stringify(sat);});
    c.extras.tpRaw=JSON.stringify(tp);c.extras.satRaw=JSON.stringify(sat);
  } else { c.extras=raw as Record<string,string>; }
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

function load(file:File){
  try{const text=await file.text();const parsed=parseFile(text,file.name);snapshot();channels=parsed;fileName=file.name;selected.clear();filter="Alle";query="";render();}
  catch(e){alert(e instanceof Error?e.message:"Datei konnte nicht gelesen werden.");}
}
declare global { interface Window { kanalwerkUpdates?: { check:()=>Promise<any>; download:()=>Promise<any>; install:()=>Promise<any>; onProgress:(callback:(percent:number)=>void)=>void } } }

async function updateApp(){
  const api=window.kanalwerkUpdates;
  if(!api){alert("Die Update-Funktion ist nur in der installierten Windows-App verfügbar.");return;}
  const result=await api.check();
  if(result.status==="dev"){alert("Updates können nur in der installierten Windows-App geprüft werden.");return;}
  if(result.status==="current"){alert("Kanalwerk ist bereits auf dem neuesten Stand (Version "+result.version+").");return;}
  if(result.status==="error"){alert("Update-Prüfung fehlgeschlagen: "+result.message);return;}
  if(result.status==="available"){
    if(!confirm("Version "+result.version+" ist verfügbar. Möchtest du sie jetzt herunterladen?"))return;
    api.onProgress(percent=>{const el=document.querySelector<HTMLElement>("#update-progress");if(el)el.textContent="Download: "+percent+"%";});
    const downloaded=await api.download();
    if(downloaded.status!=="downloaded"){alert("Update konnte nicht geladen werden: "+(downloaded.message||"Unbekannter Fehler"));return;}
    if(confirm("Update wurde heruntergeladen. Kanalwerk jetzt schließen und installieren?"))await api.install();
    else alert("Das Update ist heruntergeladen und wird erst installiert, wenn du es bestätigst.");
  }
}

function action(a:string){
  if(a==="open"){app.querySelector<HTMLInputElement>("#fileinput")?.click();return;}
  if(a==="add"){snapshot();channels.push({id:uid(),number:channels.length+1,name:"Neuer Sender",type:"TV",provider:"",group:"",frequency:"",source:"",extras:{}});render();edit(channels[channels.length-1].id);return;}
  if(a==="delete"){if(!selected.size)return;snapshot();channels=channels.filter(c=>!selected.has(c.id));selected.clear();channels.forEach((c,i)=>c.number=i+1);render();return;}
  if(a==="undo"){const old=undoStack.pop();if(old){channels=old;selected.clear();render();}return;}
  if(a==="paste"){alert("Bitte importiere eine .chl-Datei über „Datei auswählen“.");return;}
  if(a==="export"){exportFile();return;}\n  if(a==="updates"){void updateApp();return;}
  if(a==="sort"){app.querySelector<HTMLSelectElement>("#sort")?.focus();return;}
  if(a==="help")alert("Kanalwerk verarbeitet derzeit CHL-Dateien (.chl) lokal im Browser."); 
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
render();
if(window.kanalwerkUpdates){
  window.kanalwerkUpdates.onAvailable(info=>showUpdatePopup(info));
}

