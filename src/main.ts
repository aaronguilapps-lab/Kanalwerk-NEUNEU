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
let receiverBrand = "GTMedia";
let chlRecords: Record<string, any>[] = [];

const receiverFormats: Record<string, string> = {
  "GTMedia": ".chl (Mars-kompatible Modelle), .sdx (modell-/firmwareabhängig), .db (z. B. GTCombo)",
  "Engel": ".abs (bei mehreren RS-Modellen als USER DB; modellabhängig)",
  "Ferguson": ".abs (Receiver-Dump mit USERDB; modellabhängig)",
  "Qviart": ".db (SQLite-Varianten) oder .sdx (z. B. UNIC/MINI/COMBO; Layout beachten)",
  "Iris": ".xml oder .bin (je nach Modell und Tool; nicht einheitlich)",
  "Viark": ".chl oder .sdx (firmware-/modellabhängig), bei einzelnen älteren Modellen .db"
};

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
  const format = detect(text, name);
  if (format === "CHL") {
    const decoder = new TextDecoder();
    const records: Record<string, any>[] = [];
    let pos = 0;
    while (pos < text.length) {
      while (pos < text.length && /\s/.test(text[pos])) pos++;
      if (pos >= text.length) break;
      const parsed = JSON.parse(text.slice(pos));
      records.push(parsed);
      break;
    }
    // CHL v1 besteht aus mehreren direkt aneinandergehängten JSON-Objekten.
    // JSON.parse auf dem Gesamttext funktioniert deshalb nicht; Objekte einzeln lesen.
    records.length = 0;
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
            else if (ch === "\\\\") escaped = true;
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
    return chlRecords.filter(r => r.Type === "ch").map((r, i) => {
      const tp = transponders.get(Number(r.TPIndex));
      return {
        id: uid(), number: Number(r.Index) + 1, name: String(r.Name || "Unbekannt"),
        type: /radio/i.test(String(r.TVType || "")) ? "Radio" : "TV",
        provider: String(r.Provider || ""), group: tp ? String(tp.Pol || "") : "",
        frequency: tp ? String(tp.Freq || "") : "",
        source: "", extras: { chlRaw: JSON.stringify(r), tpIndex: String(r.TPIndex ?? "") }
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
  throw new Error("Das Dateiformat konnte nicht erkannt werden. Unterstützt werden derzeit M3U/M3U8, CSV/TSV und VDR channels.conf. Weitere Receiver-Formate folgen.");
}

function render() {
  const rows=visible();
  app.innerHTML=`
    <header class="titlebar"><div class="brand"><span class="brandmark">K</span><div><strong>Kanalwerk</strong><small>Senderlisten-Editor</small></div></div><div class="window-actions">● ● ●</div></header>
    <nav class="menubar"><button data-action="open">Datei</button><button data-action="undo">Bearbeiten</button><button data-action="view">Ansicht</button><button data-action="sort">Sortieren</button><button data-action="help">Hilfe</button></nav>
    <div class="toolbar"><button class="primary" data-action="open">Datei öffnen</button><button data-action="add" ${channels.length?"":"disabled"}>＋ Sender</button><button data-action="delete" ${selected.size?"":"disabled"}>Löschen</button><button data-action="undo" ${undoStack.length?"":"disabled"}>↶ Rückgängig</button><span class="toolspacer"></span><button data-action="export" ${channels.length?"":"disabled"}>Exportieren</button></div>
    <main class="layout">
      <aside class="sidebar"><div class="sidehead">RECEIVER-MARKE</div><select id="receiverbrand" class="brandselect">${["GTMedia","Engel","Ferguson","Qviart","Iris","Viark"].map(x=>`<option value="${x}" ${receiverBrand===x?"selected":""}>${x}</option>`).join("")}</select><div class="brandformats"><b>Typische Dateiformate</b><p>${escapeHtml(receiverFormats[receiverBrand])}</p><small>Die genaue Datei hängt vom Receiver-Modell und der Firmware ab.</small></div><div class="sidehead">KANALLISTE</div><button class="sideitem ${filter==="Alle"?"active":""}" data-filter="Alle">▦ Alle Sender <b>${channels.length}</b></button><button class="sideitem ${filter==="TV"?"active":""}" data-filter="TV">▣ TV <b>${channels.filter(c=>c.type==="TV").length}</b></button><button class="sideitem ${filter==="Radio"?"active":""}" data-filter="Radio">♫ Radio <b>${channels.filter(c=>c.type==="Radio").length}</b></button><div class="sidefoot">${fileName?escapeHtml(fileName):"Keine Datei geladen"}<br><small>${channels.length} Sender erkannt</small></div></aside>
      <section class="workspace">
        ${channels.length?"" : `<div class="empty"><div class="uploadicon">⇧</div><h1>Senderliste öffnen</h1><p>Lade eine Senderliste hoch oder ziehe eine Datei in dieses Fenster.</p><button class="primary" data-action="open">Datei auswählen</button><div class="formats">M3U · CSV · TSV · VDR</div><textarea id="paste" placeholder="Oder Senderlistentext hier einfügen …"></textarea><button data-action="paste">Text importieren</button></div>`}
        ${channels.length?`<div class="tabletop"><div><h1>Sender</h1><p>${rows.length} von ${channels.length} Einträgen</p></div><input id="search" placeholder="⌕  Sender suchen …" value="${escapeHtml(query)}"><select id="sort"><option value="">Sortieren …</option><option value="name">Name A–Z</option><option value="number">Sendernummer</option><option value="frequency">Frequenz</option></select></div>
        <div class="tablewrap"><table><thead><tr><th><input type="checkbox" id="selectall"></th><th>Nr.</th><th>Sendername</th><th>Typ</th><th>Anbieter</th><th>Gruppe</th><th>Frequenz</th><th></th></tr></thead><tbody>${rows.map(c=>`<tr data-id="${c.id}"><td><input type="checkbox" data-select="${c.id}" ${selected.has(c.id)?"checked":""}></td><td>${c.number}</td><td class="channelname"><span class="avatar">${escapeHtml(c.name.slice(0,1).toUpperCase())}</span><button class="linklike" data-edit="${c.id}">${escapeHtml(c.name)}</button></td><td><span class="typepill">${c.type}</span></td><td>${escapeHtml(c.provider)}</td><td>${escapeHtml(c.group)}</td><td>${escapeHtml(c.frequency)}</td><td><button class="iconbtn" data-edit="${c.id}">✎</button></td></tr>`).join("")}</tbody></table></div>`:""}
      </section>
    </main>
    <footer><span><i class="dot"></i> Lokal im Browser verarbeitet</span><span>${channels.length} Sender · ${fileName?escapeHtml(fileName):"Bereit"}</span></footer>
    <input id="fileinput" type="file" hidden accept=".m3u,.m3u8,.csv,.tsv,.conf,.txt,.ini,.chl,.sdx,.db,.abs,.xml,.bin"/>
    <dialog id="editdialog"><form method="dialog" id="editform"><h2>Sender bearbeiten</h2><label>Sendername<input name="name" required></label><div class="formrow"><label>Nummer<input name="number" type="number" min="1"></label><label>Typ<select name="type"><option>TV</option><option>Radio</option></select></label></div><label>Anbieter<input name="provider"></label><label>Gruppe<input name="group"></label><label>Frequenz<input name="frequency"></label><div class="dialogactions"><button value="cancel">Abbrechen</button><button class="primary" value="save">Speichern</button></div></form></dialog>
  `;
  app.querySelector<HTMLSelectElement>("#receiverbrand")?.addEventListener("change",e=>{receiverBrand=(e.target as HTMLSelectElement).value;render();});
  app.querySelectorAll<HTMLElement>("[data-action]").forEach(b=>b.addEventListener("click",()=>action(b.dataset.action!)));
  app.querySelectorAll<HTMLElement>("[data-filter]").forEach(b=>b.addEventListener("click",()=>{filter=b.dataset.filter as typeof filter;render();}));
  app.querySelectorAll<HTMLInputElement>("[data-select]").forEach(b=>b.addEventListener("change",()=>{b.checked?selected.add(b.dataset.select!):selected.delete(b.dataset.select!);render();}));
  app.querySelector<HTMLInputElement>("#selectall")?.addEventListener("change",e=>{const on=(e.target as HTMLInputElement).checked;rows.forEach(c=>on?selected.add(c.id):selected.delete(c.id));render();});
  app.querySelector<HTMLInputElement>("#search")?.addEventListener("input",e=>{query=(e.target as HTMLInputElement).value;const pos=(e.target as HTMLInputElement).selectionStart;render();const el=app.querySelector<HTMLInputElement>("#search")!;el.focus();el.setSelectionRange(pos,pos);});
  app.querySelector<HTMLSelectElement>("#sort")?.addEventListener("change",e=>{const k=(e.target as HTMLSelectElement).value as "name"|"number"|"frequency";if(k){snapshot();channels.sort((a,b)=>String(a[k]).localeCompare(String(b[k]),"de",{numeric:true}));channels.forEach((c,i)=>c.number=i+1);render();}});
  app.querySelectorAll<HTMLElement>("[data-edit]").forEach(b=>b.addEventListener("click",()=>edit(b.dataset.edit!)));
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
  d.dataset.id=id;d.showModal();
}
function saveEdit(){
  const d=app.querySelector<HTMLDialogElement>("#editdialog")!,f=d.querySelector("form")!,id=d.dataset.id;
  const c=channels.find(x=>x.id===id);if(!c)return;
  const data=new FormData(f);snapshot();c.name=String(data.get("name"));c.number=Number(data.get("number"))||c.number;c.type=data.get("type") as "TV"|"Radio";c.provider=String(data.get("provider")||"");c.group=String(data.get("group")||"");c.frequency=String(data.get("frequency")||"");d.close();render();
}
async function load(file:File){
  try{const text=await file.text();const parsed=parseFile(text,file.name);snapshot();channels=parsed;fileName=file.name;selected.clear();filter="Alle";query="";render();}
  catch(e){alert(e instanceof Error?e.message:"Datei konnte nicht gelesen werden.");}
}
function action(a:string){
  if(a==="open"){app.querySelector<HTMLInputElement>("#fileinput")?.click();return;}
  if(a==="add"){snapshot();channels.push({id:uid(),number:channels.length+1,name:"Neuer Sender",type:"TV",provider:"",group:"",frequency:"",source:"",extras:{}});render();edit(channels[channels.length-1].id);return;}
  if(a==="delete"){if(!selected.size)return;snapshot();channels=channels.filter(c=>!selected.has(c.id));selected.clear();channels.forEach((c,i)=>c.number=i+1);render();return;}
  if(a==="undo"){const old=undoStack.pop();if(old){channels=old;selected.clear();render();}return;}
  if(a==="paste"){const text=app.querySelector<HTMLTextAreaElement>("#paste")?.value||"";try{channels=parseFile(text,"eingefuegt.csv");fileName="Eingefügter Text";render();}catch(e){alert(e instanceof Error?e.message:"Importfehler");}return;}
  if(a==="export"){exportFile();return;}
  if(a==="sort"){app.querySelector<HTMLSelectElement>("#sort")?.focus();return;}
  if(a==="help")alert("Kanalwerk wird neu aufgebaut. Dateien werden lokal im Browser verarbeitet."); 
}
function exportFile(){
  const ext=fileName.split(".").pop()?.toLowerCase()||"csv";
  let content="",type="text/plain";
  if(ext==="chl"){
    const retained = chlRecords.filter(r=>r.Type!=="ch");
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
  const blob=new Blob([content],{type}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=(fileName.replace(/\.[^.]+$/,"")||"kanalwerk")+"_export."+((ext==="chl")?"chl":(ext==="m3u8")?"m3u8":ext==="m3u"?"m3u":"csv");a.click();URL.revokeObjectURL(url);
}
document.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="z"){e.preventDefault();action("undo");}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="o"){e.preventDefault();action("open");}if(e.key==="Delete"&&selected.size)action("delete");if(e.key==="Escape")app.querySelector<HTMLDialogElement>("#editdialog")?.close();});
document.addEventListener("dragover",e=>{e.preventDefault();document.body.classList.add("dragging");});
document.addEventListener("dragleave",()=>document.body.classList.remove("dragging"));
document.addEventListener("drop",e=>{e.preventDefault();document.body.classList.remove("dragging");const f=(e as DragEvent).dataTransfer?.files[0];if(f)void load(f);});
render();
