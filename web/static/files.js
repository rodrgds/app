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
export const post = (route, body = "", signal = AbortSignal.timeout(30000)) => fetch("/api/" + route, {
  method: "POST", headers: {"X-Rgo":"1"}, body, signal
});
const change = (op, path, text = "", version = "", to = "") => ({op, path, version, text, to});
const uploads = new Map();
// Retry reads only. A write whose response was lost must go through the
// durable journal and version check before it can be sent again.
export async function retryRead(label,read) {
  const message="Couldn’t load "+label+". Retrying…";
  for (let attempt=0;;attempt++) {
    try {
      const result=await read();
      if (notice.textContent===message) notice.textContent="";
      return result;
    } catch (error) {
      if (attempt===2 || !navigator.onLine) {
        if (notice.textContent===message) notice.textContent="Couldn’t load "+label+".";
        throw error;
      }
      if (!notice.textContent || notice.textContent==="Opening notes…") notice.textContent=message;
      await new Promise(resolve=>setTimeout(resolve,300*2**attempt));
    }
  }
}

const waitingPictures=[];
let readingPictures=0;
function downloadPicture(path) {
  return retryRead("a picture",async()=>{
    if (readingPictures<6) readingPictures++;
    else await new Promise(resolve=>waitingPictures.push(resolve));
    try {
      const response=await post("file",JSON.stringify(change("picture",path)),AbortSignal.timeout(15000));
      if (!response.ok) throw Error("Picture unavailable");
      return await response.blob();
    } finally {
      const next=waitingPictures.shift();
      if (next) next();
      else readingPictures--;
    }
  });
}

// Cache only viewed pictures. Keep the LRU in the same Cache Storage bucket,
// updating its small index on a hit instead of copying multi-megabyte blobs.
const photoCache="rgo-pictures-v1";
const photoLimit=60*1024*1024;
const photoIndex="/_pictures/index";
let currentFiles;
const mediaPath="site/assets/media.json";
// Wasm owns the text after the initial transfer. Keep the one manifest
// that media() reads and the separate, durable queue of unconfirmed edits.
export function handed_over() {
  if (!currentFiles) return;
  for (const row of currentFiles.values()) if (!kept(row)) row.text="";
}
// Files the app keeps for itself. Nobody opens them, so nobody could choose between two versions.
const internal=path=>/^_setup\/[^/]+\.json$/.test(path);
// What changed on either side since `base`. Where both changed the same thing, `mine` stays.
function merged(base,mine,theirs) {
  const plain=v=>v && typeof v==="object" && !Array.isArray(v), same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  if (!plain(mine) || !plain(theirs)) return same(mine,base) ? theirs : mine;
  const old=plain(base) ? base : {}, out=[];
  for (const key of new Set([...Object.keys(theirs),...Object.keys(mine)])) {
    const here=Object.hasOwn(mine,key), there=Object.hasOwn(theirs,key);
    if (here && there) out.push([key,merged(old[key],mine[key],theirs[key])]);
    else if (!Object.hasOwn(old,key) || !same(old[key],here ? mine[key] : theirs[key])) out.push([key,here ? mine[key] : theirs[key]]);
  }
  return Object.fromEntries(out);
}
const kept=row=>row.path===mediaPath || internal(row.path);
const metadata=row=>kept(row) || !row.text ? row : {...row,text:""};

async function cachedPicture(key, blob) {
  if (!navigator.locks || !globalThis.caches) return;
  return navigator.locks.request(photoCache,async()=>{
    const cache=await caches.open(photoCache);
    const saved=await cache.match(photoIndex);
    const entries=new Map(saved ? await saved.json() : []);
    const insert=!!blob;
    if (!insert) {
      if (!entries.has(key)) return;
      const response=await cache.match(key);
      if (!response) return;
      blob=await response.blob();
    }
    entries.delete(key);
    let used=blob.size;
    for (const size of entries.values()) used+=size;
    for (const [old,size] of entries) {
      if (used<=photoLimit) break;
      await cache.delete(old);
      entries.delete(old);
      used-=size;
    }
    entries.set(key,blob.size);
    // Write the index first. An interrupted insert can leave a cache miss
    // but no unaccounted image. Cache failure must never block a download.
    try {
      await cache.put(photoIndex,Response.json([...entries]));
      if (insert) await cache.put(key,new Response(blob));
    } catch { /* An offline hit still works if the cache is full. */ }
    return blob;
  });
}
export const picture = async path => {
  if (uploads.has(path)) return new Blob([Uint8Array.from(atob(uploads.get(path)), c=>c.charCodeAt(0))]);
  const stamp=currentFiles?.get(path)?.stamp;
  const key="/_pictures/"+encodeURIComponent(path)+"?stamp="+encodeURIComponent(stamp);
  if (stamp) {
    const hit=await cachedPicture(key).catch(()=>null);
    if (hit) return hit;
  }
  const blob=await downloadPicture(path);
  if (stamp && stamp===currentFiles.get(path)?.stamp && blob.size<=photoLimit) {
    await cachedPicture(key,blob).catch(()=>{});
  }
  return blob;
};

async function uploaded(op) {
  const picture=await downloadPicture(op.path);
  const data=new Uint8Array(await picture.arrayBuffer()), binary=atob(op.text);
  return data.length===binary.length && data.every((v,i)=>v===binary.charCodeAt(i));
}

// The empty key cannot be a vault path. The cursor and its rows always
// commit in the same transaction. An older tab must not roll back a newer
// snapshot when a delayed response arrives.
async function database() {
  const db=await new Promise((resolve,reject)=>{
    const open=indexedDB.open("rgo",2);
    open.onupgradeneeded=()=>{
      if (open.result.objectStoreNames.contains("vault")) open.transaction.objectStore("vault").clear();
      else open.result.createObjectStore("vault");
    };
    open.onblocked=()=>{notice.textContent="Close older windows to update notes.";};
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>resolve(open.result);
  });
  db.onversionchange=()=>db.close();

  function transaction(mode,work) {
    return new Promise((resolve,reject)=>{
      const tx=db.transaction("vault",mode);
      const result=work(tx.objectStore("vault"));
      tx.oncomplete=()=>resolve(result());
      tx.onabort=()=>reject(tx.error);
    });
  }
  return {
    load:()=>transaction("readonly",store=>{
      const cursor=store.get(""), rows=store.getAll(IDBKeyRange.lowerBound("",true));
      return ()=>cursor.result && {cursor:cursor.result,rows:rows.result};
    }),
    update:(base,patch)=>transaction("readwrite",store=>{
      let ok=false;
      const cursor=store.get("");
      cursor.onsuccess=()=>{
        if (cursor.result===patch.cursor) { ok=true; return; }
        if (cursor.result!==base) return;
        if (patch.full) store.clear();
        for (const path of patch.removed) store.delete(path);
        for (const row of patch.rows) store.put(row,row.path);
        store.put(patch.cursor,"");
        ok=true;
      };
      return ()=>ok;
    }),
    // A reply may update the snapshot the request started from, or the
    // exact predecessor certified by the server. An absent path alone is
    // ambiguous: another tab may have already seen it created and deleted.
    acknowledge:(op,meta,base,before,after)=>transaction("readwrite",store=>{
      const cursor=store.get(""), source=store.get(op.path);
      const target=op.op==="rename" ? store.get(op.to) : null;
      (target || source).onsuccess=()=>{
        const exact=before && before===cursor.result && after;
        if (!exact && (cursor.result!==base || (source.result?.version || "")!==op.version || target?.result)) return;
        if (op.op==="rename" || op.op==="trash") store.delete(op.path);
        if (op.op!=="trash") {
          const text=op.op==="rename" ? source.result?.text : op.op==="upload" ? "" : op.text;
          if (text===undefined) return;
          store.put({...meta,text},meta.path);
        }
        if (exact) store.put(after,"");
      };
      return ()=>{};
    })
  };
}

async function fetchRows(paths) {
  const full=!paths;
  const response=await post(full?"bundle":"files",full?"":JSON.stringify(paths));
  if (!response.ok) throw Error("Cannot read vault");
  const rows=await response.json(), cursor=response.headers.get("X-Cursor");
  if (!cursor || !Array.isArray(rows)) throw Error("Incomplete vault response");
  const removed=full?[]:paths.filter(path=>!rows.some(r=>r.path===path));
  return {cursor,rows,removed,full};
}

function event(text) {
  const data=text.match(/^data: *(.*)$/m);
  if (!data) throw Error("Incomplete change event");
  const paths=JSON.parse(data[1]);
  if (!Array.isArray(paths)) throw Error("Invalid change event");
  const cursor=text.match(/^id: *([0-9a-f]{64})/m)?.[1];
  return {paths,cursor};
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
  let snapshot=await cache.load();
  if (!snapshot) {
    snapshot=await retryRead("notes",()=>fetchRows());
    if (!await cache.update(undefined,snapshot)) snapshot=await cache.load();
  }
  let cursor=snapshot.cursor;
  const view=replay(snapshot.rows,queue);
  currentFiles=view;
  snapshot=null;
  const changes = Array.from(view.values()).reverse();
  let active, emit, pending, flushing, sending, retry, refused, failed = false, revision=0, page="";
  // Notes that changed here and elsewhere, by path. Only their own edits wait for a choice.
  const conflicts=new Map();
  // The next edit to send. One that builds on a note in conflict waits with it.
  function ready() {
    const held=new Set(conflicts.keys());
    return queue.find(op=>{
      if (!held.has(op.path) && !held.has(op.to)) return true;
      held.add(op.path);
      if (op.to) held.add(op.to);
    });
  }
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
    const waiting=[...conflicts.keys()].find(path=>path!==page);
    notice.textContent = refused ? "Can’t save "+refused+". Local changes are waiting." :
      failed ? "Storage full. Keep this window open." :
      !navigator.onLine || retry ? (queue.length ? "Offline · saved on this device" : "Offline") :
      ready() ? "Saving…" :
      waiting ? "“"+waiting.split("/").pop().replace(/\.md$/,"")+"” also changed elsewhere. Open it to choose." : "";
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
  function refresh(patch) {
    if (patch.full) {
      const current=new Set(patch.rows.map(row=>row.path));
      patch.removed=[...view.keys()].filter(path=>!current.has(path));
    }
    for (const path of patch.removed) {
      const waiting=conflicts.get(path);
      if (waiting) { if (waiting.remote) { waiting.remote=undefined; changes.push({path,removed:true}); } }
      else if (view.delete(path)) changes.push({path,removed:true});
    }
    for (const row of patch.rows) {
      const waiting=conflicts.get(row.path);
      if (waiting) {
        if (waiting.remote?.version!==row.version) { waiting.remote=row; changes.push(row); }
        continue;
      }
      const old=view.get(row.path);
      if (!old || old.version!==row.version || (!row.version && old.stamp!==row.stamp)) changes.push(row);
      view.set(row.path,metadata(row));
    }
    cursor=patch.cursor;
    if (changes.length) emit(101);
  }

  let poll, nextPoll, retrySave, backoff=500;
  const visible=()=>navigator.onLine && !document.hidden;
  function schedule(delay=0) {
    clearTimeout(nextPoll);
    if (visible() && !poll && !ready() && !flushing) nextPoll=setTimeout(watch,delay);
  }
  async function watch() {
    if (!visible() || poll || ready() || flushing) return;
    const request=new AbortController();
    poll=request;
    const timeout=setTimeout(()=>request.abort(),30000);
    let delay=0;
    try {
      const base=cursor;
      const response=await post("changes",base,request.signal);
      if (!response.ok) throw Error("Changes unavailable");
      const change=event(await response.text());
      backoff=500; retry=false;
      if (!visible() || !change.paths.length || base!==cursor || ready() || flushing) return;
      const generation=revision;
      const all=!change.cursor || change.paths.includes("");
      const patch=await fetchRows(all?null:change.paths);
      // Files can change again between the event and the row request.
      // Ask from the old cursor again so we receive the union of paths.
      if (!all && change.cursor!==patch.cursor) return;
      if (generation!==revision) return;
      if (!await cache.update(base,patch)) {
        const cached=await cache.load();
        if (generation===revision && cached) refresh({...cached,full:true});
      } else if (generation===revision) refresh(patch);
    } catch {
      if (!request.signal.aborted) {
        retry=true; delay=backoff; backoff=Math.min(backoff*2,8000);
      }
    } finally {
      clearTimeout(timeout);
      poll=null;
      status();
      schedule(delay);
    }
  }
  function resume() {
    clearTimeout(retrySave);
    if (visible()) {
      retry=false; backoff=500;
      flush(); schedule();
    } else {
      clearTimeout(nextPoll);
      poll?.abort();
      // A foreground edit can still be waiting for its debounce. Send it
      // once when hiding, without cancelling a save that already started.
      if (navigator.onLine && pending) { clearTimeout(pending); flush(); }
    }
    status();
  }
  async function flush() {
    if (!navigator.onLine || flushing || refused || !ready()) return;
    clearTimeout(pending); pending=null;
    clearTimeout(retrySave);
    flushing = true;
    try {
      for (let op; (op=ready());) {
        const base=cursor;
        sending=op;
        const response = await post("file", JSON.stringify({...op,base:undefined}));
        let version = "";
        if (response.status === 409) {
          const next = await fetchRows(op.to ? [op.path,op.to] : [op.path]);
          const remote = next.rows.find(row => row.path === op.path);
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
            if (remote && internal(op.path) && merge(op,remote)) continue;
            conflicts.set(op.path,{remote});
            changes.push(remote || {path:op.path, removed:true});
            emit(101); status(); continue;
          }
        } else {
          if (response.status>=400 && response.status<500) { refused=op.path; return; }
          if (!response.ok) throw Error("Save refused");
          version = await response.text();
        }
        const path=op.to || op.path;
        const before=response.headers.get("X-Prev-Cursor"), after=response.headers.get("X-Cursor");
        const meta={
          path,version:op.op==="upload"?"":version,
          size:Number(response.headers.get("X-Size") ?? view.get(path)?.size ?? 0),
          time:Number(response.headers.get("X-Time") ?? Date.now()),
          stamp:response.headers.get("X-Stamp") || ""
        };
        await cache.acknowledge(op,meta,base,before,after);
        if (before===cursor && after) cursor=after;
        queue.splice(queue.indexOf(op),1);
        if (op.op === "upload") uploads.delete(op.path);
        const following = queue.find(x => x.path === path);
        if (following && following.op !== "create") following.version = version;
        if (view.has(path)) {
          if (following) view.get(path).version=version;
          else Object.assign(view.get(path),meta);
        }
        retry = false;
        persist();
      }
    } catch {
      retry=true;
      if (visible()) retrySave=setTimeout(flush,2500);
    } finally { flushing=false; sending=null; status(); schedule(); }
  }
  // Bring the edits waiting for a data file onto the version that got there first.
  function merge(op,remote) {
    const waiting=queue.filter(x=>x.path===op.path && (x.op==="write" || x.op==="create"));
    try {
      let last=remote.text;
      const texts=waiting.map(x=>last=JSON.stringify(merged(x.base && JSON.parse(x.base),JSON.parse(x.text),JSON.parse(last)),null,2)+"\n");
      waiting.forEach((x,i)=>{ x.base=i ? texts[i-1] : remote.text; x.text=texts[i]; });
    } catch { return false; }
    op.op="write"; op.version=remote.version;
    persist();
    changes.push(local(op.path,waiting.at(-1).text,remote.version));
    emit(101);
    return true;
  }
  function enqueue(code, name, data) {
    if (code===7) {
      // The note remains editable while the conflict bar is open.
      if (!conflicts.has(name)) return false;
      const last=queue.findLast(op=>op.path===name);
      if (last) last.text=data;
      return persist();
    }
    if (code === 5 || code === 6) {
      const conflict=conflicts.get(name);
      if (!conflict) return true;
      if (code===5) { conflict.keeping=true; return true; }
      for (let i=queue.length-1;i>=0;i--) if (queue[i].path === name) queue.splice(i,1);
      if (conflict.remote) view.set(name,metadata(conflict.remote));
      else view.delete(name);
      conflicts.delete(name); persist(); setTimeout(flush); schedule(); return true;
    }
    if (!name.startsWith("v/")) return false;
    const path = name.slice(2);
    const conflict=conflicts.get(path), keeping=conflict?.keeping;
    const previous = keeping ? conflict.remote : view.get(path);
    let op;
    if (code === 3) {
      const to = data.slice(2);
      op = to.startsWith(".trash/") ? change("trash",path) : change("rename",path,"","",to);
    } else if (code === 4) op = change("upload",path,data);
    else op = change(code === 1 ? "write" : "create",path,data);
    op.version = previous?.version || "";
    if (internal(path)) op.base=previous?.text;
    if (keeping) {
      // Replace the stale journal entry only after the app successfully
      // prepared its write against the version returned by the server.
      const saved=queue.slice();
      for (let i=queue.length-1;i>=0;i--) if (queue[i].path===path) queue.splice(i,1);
      queue.unshift(op);
      if (!persist()) { queue.splice(0,queue.length,...saved); return false; }
      conflicts.delete(path);
      view.set(path,metadata(local(path,data,op.version)));
      setTimeout(flush);
      return true;
    }
    const tail = queue.at(-1);
    const combine=op.op==="write" && tail && tail!==sending && tail.path===path && tail.op==="write";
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
    } else view.set(path,metadata(local(path,data,op.version)));
    clearTimeout(pending); pending = setTimeout(flush, 200);
    return true;
  }
  return {
    next() { active = changes.pop(); return !active ? 0 : active.removed ? 2 : 1; },
    field: n => n===10 ? [...conflicts.keys()].at(-1) || "" : n===13 ? changes.findLast(row=>conflicts.has(row.path))?.path || "" : n ? active?.text : active?.path,
    info: (path, n) => BigInt(n === 2 ? Number(conflicts.has(path)) : view.get(path)?.[n ? "size" : "time"] ?? 0),
    media(id) {
      const media = JSON.parse(view.get(mediaPath)?.text || "{}");
      const item = media.files?.find(f => String(f.id) === id);
      if (item && /^[^.\\/][^\\/]*\.(png|jpe?g|gif|webp)$/i.test(item.file)) return picture("site/assets/" + item.file);
    },
    enqueue, handed_over,
    /** The page on screen shows its own conflict. */
    show(path) { page=path; status(); },
    start(send) {
      emit=send;
      addEventListener("online",resume);
      addEventListener("offline",resume);
      document.addEventListener("visibilitychange",resume);
      resume();
      addEventListener("beforeunload", e => { if (failed) { e.preventDefault(); e.returnValue = ""; } });
    }
  };
}
