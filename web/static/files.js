const notice = document.querySelector("output");
// Own one durable journal for this tab. Reclaim a closed tab's unsent
// changes on startup without racing another editor using the same origin.
async function journalKey() {
  const base="rgo-outbox-v1";
  if (!navigator.locks) return base;
  const keys=Object.keys(localStorage).filter(k=>k.startsWith(base) && localStorage.getItem(k)!=="[]");
  const previous=sessionStorage.getItem("outbox");
  if (previous && keys.includes(previous)) keys.unshift(previous);
  for (const key of new Set([...keys,base,base+"-"+crypto.randomUUID()])) {
    const acquired=await new Promise((resolve,reject)=>{
      navigator.locks.request(key,{ifAvailable:true},lock=>{
        resolve(!!lock);
        if (lock) return new Promise(release=>addEventListener("pagehide",release,{once:true}));
      }).catch(reject);
    });
    if (acquired) {
      sessionStorage.setItem("outbox",key);
      addEventListener("pageshow",e=>{ if (e.persisted) location.reload(); });
      return key;
    }
  }
  throw Error("No local journal");
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export const post = (route, body = "") => fetch("/api/" + route, {
  method: "POST", headers: {"X-Rgo":"1"}, body, signal: AbortSignal.timeout(30000)
});
const change = (op, path, text = "", version = "", to = "") => ({op, path, version, text, to});
const uploads = new Map();
export const picture = async path => {
  if (uploads.has(path)) return new Blob([Uint8Array.from(atob(uploads.get(path)), c=>c.charCodeAt(0))]);
  const response = await post("file", JSON.stringify(change("picture", path)));
  if (!response.ok) throw Error("Picture unavailable");
  return response.blob();
};

async function uploaded(op) {
  const r=await post("file",JSON.stringify(change("picture",op.path)));
  if (!r.ok) return false;
  const data=new Uint8Array(await r.arrayBuffer()), binary=atob(op.text);
  return data.length===binary.length && data.every((v,i)=>v===binary.charCodeAt(i));
}

function database() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("rgo", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("vault");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve((data) => new Promise((done, fail) => {
      const tx = open.result.transaction("vault", data ? "readwrite" : "readonly");
      const store = tx.objectStore("vault");
      const request = data ? store.put(data, "latest") : store.get("latest");
      tx.oncomplete = () => done(request.result);
      tx.onabort = () => fail(tx.error);
    }));
  });
}
async function bundle() {
  const response = await post("bundle");
  if (!response.ok) throw Error("Cannot open vault");
  return {cursor:response.headers.get("X-Cursor"), rows:await response.json()};
}
const local = (path, text, version) => ({path, text, version, time:Date.now(), size:new Blob([text]).size});
function replay(rows, queue) {
  const map = new Map(rows.map(row => [row.path, row]));
  for (const op of queue) {
    if (op.op === "rename" || op.op === "trash") {
      const old = map.get(op.path);
      if (op.to && old) map.set(op.to, {...old, path:op.to});
      map.delete(op.path);
    } else if (op.op === "upload") {
      map.set(op.path, local(op.path,"",op.version));
    } else map.set(op.path, local(op.path, op.text, op.version));
  }
  return map;
}

export async function files() {
  const cache = await database();
  const journal = await journalKey();
  const queue = JSON.parse(localStorage.getItem(journal) || "[]");
  for (const op of queue) if (op.op === "upload") uploads.set(op.path,op.text);
  let snapshot = await cache();
  if (!snapshot) { snapshot = await bundle(); await cache(snapshot); }
  let view = replay(snapshot.rows, queue);
  const changes = Array.from(view.values()).reverse();
  let active, emit, pending, flushing, retry, conflict, refused, failed = false, revision=0;
  const recovery=document.querySelector("aside");
  recovery.querySelector("a").onclick=e=>{
    const url=URL.createObjectURL(new Blob([JSON.stringify(queue)],{type:"application/json"}));
    e.currentTarget.href=url;
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  };
  recovery.querySelector("button").onclick=()=>{
    refused=null;
    status();
    flush();
  };
  function status() {
    recovery.hidden=!refused;
    notice.textContent = refused ? "Can’t save "+refused+". Local changes are waiting." :
      failed ? "Storage full. Keep this window open." :
      conflict ? "Another copy changed. Open the note to resolve." :
      !navigator.onLine || retry ? (queue.length ? "Offline · saved on this device" : "Offline") :
      queue.length ? "Saving…" : "";
  }
  function persist() {
    try {
      revision++;
      if (queue.length || journal==="rgo-outbox-v1") localStorage.setItem(journal, JSON.stringify(queue));
      else localStorage.removeItem(journal);
      failed = false;
    }
    catch { failed = true; }
    status();
    return !failed;
  }
  function refresh(next) {
    const updated = replay(next.rows, queue);
    for (const path of view.keys()) if (!updated.has(path)) changes.push({path, removed:true});
    for (const [path, row] of updated) {
      const old = view.get(path);
      if (!old || old.text !== row.text || (!row.version && old.stamp !== row.stamp)) changes.push(row);
    }
    view = updated;
    snapshot = next;
    if (changes.length) emit(101);
  }
  async function watch() {
    let delay = 500;
    while (true) {
      try {
        const response = await post("changes", snapshot.cursor);
        if (!response.ok) throw Error();
        const reply = await response.text();
        if (!reply.includes("data:")) throw Error();
        if (!reply.includes("data: []") && !reply.includes("data:[]")) {
          if (queue.length || flushing) { await sleep(1000); continue; }
          const generation=revision;
          const next=await bundle();
          if (revision===generation) {
            await cache(next);
            if (revision===generation) refresh(next);
          }
        }
        retry = false; delay = 500; status();
        if (queue.length) flush();
      } catch {
        retry = true; status(); await sleep(delay); delay = Math.min(delay * 2, 8000);
      }
    }
  }
  async function flush() {
    if (flushing || conflict || refused || !queue.length) return;
    flushing = true;
    try {
      while (queue.length) {
        const op = queue[0], response = await post("file", JSON.stringify(op));
        let version = "";
        if (response.status === 409) {
          const next = await bundle(), remote = next.rows.find(row => row.path === op.path);
          if ((op.op === "create" || op.op === "write") && remote?.text === op.text) {
            version = remote.version; // A lost acknowledgement after a successful save.
          } else if (op.op==="rename" && !remote && next.rows.some(r=>r.path===op.to && r.version===op.version)) {
            version=op.version;
          } else if (op.op==="trash" && !remote) {
            version="";
          } else if (op.op==="upload" && remote && await uploaded(op)) {
            version=remote.version;
          } else {
            if (op.op!=="create" && op.op!=="write") { refused=op.path; return; }
            conflict = {op, remote};
            changes.push(remote || {path:op.path, removed:true});
            emit(101); status(); return;
          }
        } else {
          if (response.status>=400 && response.status<500) { refused=op.path; return; }
          if (!response.ok) throw Error("Save refused");
          version = await response.text();
        }
        const updated = replay(snapshot.rows, [op]);
        const path = op.to || op.path;
        if (updated.has(path)) updated.get(path).version = version;
        const next = {...snapshot, rows:[...updated.values()]};
        await cache(next);
        snapshot = next;
        queue.shift();
        if (op.op === "upload") uploads.delete(op.path);
        const following = queue.find(x => x.path === path);
        if (following && following.op !== "create") following.version = version;
        if (view.has(path)) view.get(path).version = version;
        retry = false;
        persist();
      }
    } catch { retry = true; setTimeout(flush, 2500); }
    finally { flushing = false; status(); }
  }
  function enqueue(code, name, data) {
    if (code===7) {
      // The note remains editable while the conflict bar is open.
      if (name!==conflict?.op.path) return false;
      const last=queue.findLast(op=>op.path===name);
      if (last) last.text=data;
      return persist();
    }
    if (code === 5 || code === 6) {
      if (!conflict || name !== conflict.op.path) return true;
      if (code===5) { conflict.keeping=true; return true; }
      for (let i=queue.length-1;i>=0;i--) if (queue[i].path === name) queue.splice(i,1);
      if (conflict.remote) view.set(name,conflict.remote);
      else view.delete(name);
      conflict = null; persist(); setTimeout(flush); return true;
    }
    if (!name.startsWith("v/")) return false;
    const path = name.slice(2);
    const keeping=conflict?.keeping && path===conflict.op.path;
    const previous = keeping ? conflict.remote : view.get(path);
    let op;
    if (code === 3) {
      const to = data.slice(2);
      op = to.startsWith(".trash/") ? change("trash",path) : change("rename",path,"","",to);
    } else if (code === 4) op = change("upload",path,data);
    else op = change(code === 1 ? "write" : "create",path,data);
    op.version = previous?.version || "";
    if (keeping) {
      // Replace the stale journal entry only after the app successfully
      // prepared its write against the version returned by the server.
      const saved=queue.slice();
      for (let i=queue.length-1;i>=0;i--) if (queue[i].path===path) queue.splice(i,1);
      queue.unshift(op);
      if (!persist()) { queue.splice(0,queue.length,...saved); return false; }
      conflict=null;
      view.set(path,local(path,data,op.version));
      setTimeout(flush);
      return true;
    }
    const tail = queue.at(-1);
    const combine=op.op==="write" && tail && tail!==queue[0] && tail.path===path && tail.op==="write";
    const original=tail?.text;
    if (combine) tail.text=data;
    else queue.push(op);
    if (!persist()) {
      if (combine) tail.text=original;
      else queue.pop();
      return false;
    }
    if (code === 3) {
      if (op.to && previous) view.set(op.to,{...previous,path:op.to});
      view.delete(path);
    } else if (code === 4) {
      uploads.set(path,data);
      view.set(path,local(path,"",""));
    } else view.set(path,local(path,data,op.version));
    clearTimeout(pending); pending = setTimeout(flush, 200);
    return true;
  }
  return {
    next() { active = changes.pop(); return !active ? 0 : active.removed ? 2 : 1; },
    field: n => n===10 ? conflict?.op.path || "" : n ? active?.text : active?.path,
    info: (path, n) => BigInt(n === 2 ? Number(path === conflict?.op.path) : view.get(path)?.[n ? "size" : "time"] ?? 0),
    media(id) {
      const media = JSON.parse(view.get("site/assets/media.json")?.text || "{}");
      const item = media.files?.find(f => String(f.id) === id);
      if (item && /^[^.\\/][^\\/]*\.(png|jpe?g|gif|webp)$/i.test(item.file)) return picture("site/assets/" + item.file);
    },
    enqueue,
    start(send) {
      emit = send; status(); flush(); watch();
      addEventListener("online", () => { retry = false; status(); flush(); });
      addEventListener("offline", status);
      addEventListener("beforeunload", e => { if (failed) { e.preventDefault(); e.returnValue = ""; } });
    }
  };
}
