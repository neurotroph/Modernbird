/* Original implementation. UI state, local data and explicitly enabled native IMAP message streams.
 * No automatic message mutations or account writes. Optional domain icons fetched by background only.
 * Direct file reads are limited to bounded native Sent .msf summaries and explicitly enabled, profile-owned contact JPEGs. */
var { ExtensionCommon } = ChromeUtils.importESModule('resource://gre/modules/ExtensionCommon.sys.mjs');
// Services is provided by the privileged Experiment global.
var { setInterval, clearInterval, setTimeout, clearTimeout } = ChromeUtils.importESModule('resource://gre/modules/Timer.sys.mjs');

const ROW = 'tr[is="thread-card"]';
const TABLE_ROW = 'tr[is="thread-row"]';
const OWN = ['data-y26-avatar','data-y26-label','data-y26-preview-slot','data-y26-sender-name','data-y26-account-mode','data-y26-relative-date','data-y26-card-content','data-y26-thread','data-y26-read-state','data-y26-two-lines','data-y26-reply-count','data-y26-layout-ready','data-y26-cross-thread','data-y26-junk-visual','data-y26-native-unjunk'];
const OWN_NODES = '.y26-avatar, .y26-excerpt, .y26-actions, .y26-account-label, .y26-cross-count, .y26-cross-unavailable, .y26-thread-toggle';
function assign(el, key, val) {
  if (!el) return;
  if (val && el.getAttribute(key) !== val) el.setAttribute(key, val);
  else if (!val && el.hasAttribute(key)) el.removeAttribute(key);
}
const MAX_INITIALS_INPUT=512;
function initials(s) {
  // Sender text is untrusted: bound it and keep the tag match linear.
  const clean = String(s||'').trimStart().slice(0,MAX_INITIALS_INPUT).replace(/<[^<>]*>/g, '').trim().replace(/^"|"$/g, '');
  const words = (clean.split('@')[0].match(/[\p{L}\p{N}]+/gu) || []);
  return words.slice(0,2).map(x=>Array.from(x)[0]).join('').toLocaleUpperCase().slice(0,4) || '?';
}
function senderName(s) {
  // Only shorten the unambiguous native "Name <address>" form. Keep address-only senders.
  // Index-based rather than one regex, so long untrusted input stays linear.
  const text=String(s||'').trimEnd(),open=text.indexOf('<');
  if(open<1||!text.endsWith('>'))return '';
  const name=text.slice(0,open),address=text.slice(open+1,-1),at=address.indexOf('@',1);
  if(name.includes('>')||/[<>\s]/.test(address)||at<1||at===address.length-1)return '';
  return name.trim();
}
function accountLabelMode(s) {return ['short','full','sender','color'].includes(s.accountLabelMode)?s.accountLabelMode:s.shortNames===false?'full':'short';}
function shorten(s) { return /^[^\s@]+@[^\s@]+$/.test(s) ? s.split('@')[0] : s; }
// The persisted 'sender' mode is retained for compatibility with 0.1.12.
// Resolve the account from the current message's real folder, not the unified folder or author.
function accountDisplayName(view,row,title,cache) {
  const fallback=shorten(title);
  try {
    if(!Number.isInteger(row.index)||row.index<0||row.index>=view?.rowCount)return fallback;
    const server=view.getMsgHdrAt(row.index)?.folder?.server;
    if(!server)return fallback;
    if(!cache.has(server)) {
      const {MailServices}=ChromeUtils.importESModule('resource:///modules/MailServices.sys.mjs');
      const identity=MailServices.accounts.findAccountForServer(server)?.defaultIdentity;
      cache.set(server,typeof identity?.fullName==='string'?identity.fullName.trim():'');
    }
    return cache.get(server)||fallback;
  }catch{return fallback;}
}
// Presentation only: derive relative dates from local calendar boundaries, not elapsed hours.
// Native text, tooltip, sorting and message header are left untouched.
let dateFormats=null;
function normalizeTimeMode(mode) {return ['today','all','none'].includes(mode)?mode:'today';}
function relativeDateContext(now=new Date(), locale=undefined, timeMode='today') {
  if(!dateFormats||dateFormats.locale!==locale){
    dateFormats={locale,relative:new Intl.RelativeTimeFormat(locale,{numeric:'auto'}),time:new Intl.DateTimeFormat(locale,{hour:'2-digit',minute:'2-digit'}),month:new Intl.DateTimeFormat(locale,{month:'short'}),number:new Intl.NumberFormat(locale,{useGrouping:false})};
  }
  const today=new Date(now.getFullYear(),now.getMonth(),now.getDate());
  const yesterday=new Date(today);yesterday.setDate(yesterday.getDate()-1);
  const tomorrow=new Date(today);tomorrow.setDate(tomorrow.getDate()+1);
  return {today:+today,yesterday:+yesterday,tomorrow:+tomorrow,year:now.getFullYear(),timeMode:normalizeTimeMode(timeMode),formats:dateFormats};
}
function relativeDateText(microseconds,context){
  if(!Number.isFinite(microseconds)||microseconds<=0)return '';
  const ms=microseconds/1000;
  const date=new Date(ms);
  if(!Number.isFinite(+date))return '';
  const isToday=ms>=context.today&&ms<context.tomorrow;
  const isYesterday=ms>=context.yesterday&&ms<context.today;
  const f=context.formats;
  let label;
  if(isToday||isYesterday){
    const word=f.relative.format(isToday?0:-1,'day');
    label=word.charAt(0).toLocaleUpperCase(f.locale)+word.slice(1);
  }else{
    label=`${f.month.format(date)} ${f.number.format(date.getDate())}`;
    if(date.getFullYear()!==context.year)label+=`, ${f.number.format(date.getFullYear())}`;
  }
  return context.timeMode==='all'||(context.timeMode==='today'&&isToday)?`${label} · ${f.time.format(date)}`:label;
}
function paintRelativeDate(view,row,table,eligible,context){
  const date=row.querySelector(table?'td[data-column-name="datecol"]':'.date');
  if(!date)return;
  let text='';
  try {
    // Format the current view header date, including a collapsed thread root.
    // Retain native presentation for unfamiliar date-cell structures.
    if(eligible&&date.textContent?.trim()&&date.childElementCount===0&&Number.isInteger(row.index)&&row.index>=0&&row.index<view?.rowCount){
      text=relativeDateText(view.getMsgHdrAt(row.index)?.date,context);
    }
  }catch{}
  assign(date,'data-y26-relative-date',text);
}
// Original implementation; native WebExtension MIME bridge, no raw message streams.
function cleanExcerpt(value) {
  if(typeof value!=='string'||value.length>512*1024)return '';
  // Bound all synchronous cleanup. Allow a larger, still bounded CSS
  // artifact prefix so long newsletter rules do not hide readable text.
  // The more expensive Markdown cleanup has its own smaller budget.
  const prefix=(text,max)=>{
    if(text.length<=max)return text;
    const last=text.charCodeAt(max-1);
    return text.slice(0,last>=0xd800&&last<=0xdbff?max-1:max);
  };
  value=prefix(value,16384);
  // Remove only presentation artifacts; no parsing, fetching or decoding URLs.
  let text=value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ');
  if(/<!doctype\b|<\/?(?:html|head|body|style|script|meta|div|table|p|br|img|a)(?:\s|>|\/)/i.test(text))return '';
  text=text
    .replace(/(?:\b(?:table|thead|tbody|tfoot|tr|td|th|body|html|div|span|img|p|a|h[1-6])\b|[.#][a-z_][\w-]{0,63})(?:[ \t]{0,8}[.#][a-z_][\w-]{0,63}|[ \t]{0,8},[ \t]{0,8}(?:\d{1,4}[ \t]{1,4})?(?:\b(?:table|thead|tbody|tfoot|tr|td|th|body|html|div|span|img|p|a|h[1-6])\b|[.#][a-z_][\w-]{0,63})){0,8}[ \t]{0,8}\{([^{}]*)(\}|$)/gi,(rule,body,close)=>{
      // The input is already capped at 16384 code units. Inspect only the first 512
      // characters for a strong CSS declaration; avoid allocating arrays of
      // all declarations. A clipped native snippet may end mid-declaration.
      const cssStart=/^\s*(?:border(?:-[a-z-]+)?|padding(?:-[a-z-]+)?|margin(?:-[a-z-]+)?|font(?:-[a-z-]+)?|background(?:-[a-z-]+)?|color|display|width|height|max-width|min-width|line-height|text-align|vertical-align|mso-[a-z-]+)\s*:/i;
      const prefix=body.slice(0,512);
      if(cssStart.test(prefix))return ' ';
      // Preserve the old conservative check for other short, complete rules.
      if(!close||body.length>512)return rule;
      const declarations=body.split(';').map(part=>part.trim()).filter(Boolean);
      return declarations.length&&declarations.every(part=>/^(?:--[\w-]+|[a-z][a-z-]*)\s*:\s*[^{}]+$/i.test(part))&&declarations.some(part=>cssStart.test(part))?' ':rule;
    });
  text=prefix(text,4096)
    .replace(/!?\[(?:image\s*:|cid\s*:)[^\]\r\n]{0,512}\](?:\(\s*(?:https?:\/\/|cid:)[^\s)]*\s*\))?/gi,' ')
    .replace(/!\[[^\]\r\n]{0,512}\]\(\s*(?:https?:\/\/|cid:)[^\s)]*\s*\)/gi,' ')
    .replace(/\[([^\]\r\n]{1,512})\]\(\s*(?:https?:\/\/|cid:)[^\s)]*\s*\)/gi,(_,label)=>/\b(?:logo|image|banner|icon|pixel)\b/i.test(label)?' ':label+' ')
    .replace(/!?\[([^\]\r\n]{1,512})\]\(\s*(?:https?:\/\/|cid:)[^\s)]*$/gi,(_,label)=>/\b(?:logo|image|banner|icon|pixel)\b/i.test(label)?' ':label+' ')
    .replace(/!?\[(?:image\s*:|cid\s*:)[^\]\r\n]{0,512}$/gi,' ')
    .replace(/(?:https?:\/\/|\bwww\.|\bcid:)[^\s<>\[\]"']+/gi,' ')
    .replace(/\s+/g,' ').trim();
  // Stop after 300 Unicode code points instead of allocating an array for the entire body.
  let end=0,points=0;
  for(const ch of text){end+=ch.length;if(++points===300)break;}
  const excerpt=text.slice(0,end);
  return /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cc}]/u.test(excerpt)?excerpt:'';
}
function snippet(value) {return cleanExcerpt(value);}
const LIMIT=4, CACHE_LIMIT=5000, MAX_DECLARED_SIZE=256*1024;
const EMPTY_RETRY_MS=120000, REPEATED_EMPTY_RETRY_MS=900000;
const MIME_STALL_GUARD_MS=120000;
function identity(hdr, extension) {
  const f=hdr?.folder;
  if(!f?.URI || !['imap','pop3','none'].includes(f.server?.type) || !Number.isInteger(hdr.messageKey) || hdr.messageKey<0 || hdr.messageKey>=0xffffffff || !hdr.messageId || !Number.isFinite(hdr.date) || !Number.isInteger(hdr.messageSize) || hdr.messageSize<=0 || hdr.messageSize>MAX_DECLARED_SIZE) return null;
  const id=extension.messageManager.convert(hdr)?.id;
  if(!Number.isInteger(id)||id<0) return null;
  return {id,key:JSON.stringify([id,f.URI,hdr.messageKey,hdr.messageId,hdr.date,hdr.messageSize])};
}
class MimeReader {
  constructor(extension, changed=()=>{}){this.extension=extension;this.changed=changed;this.entries=new Map();this.jobs=new Map();this.fire=null;this.enabled=false;this.generation=0;this.serial=0;this.started=0;this.completed=0;this.errors=0;this.empty=0;}
  configure(enabled){if(this.enabled!==enabled){this.enabled=enabled;this.generation++;this.entries.clear();}}
  bind(fire){this.fire=fire;return ()=>{if(this.fire===fire){this.fire=null;this.generation++;this.entries.clear();}};}
  stalledJobs(now=Date.now()){
    let count=0;
    for(const job of this.jobs.values())if(now-job.startedAt>=MIME_STALL_GUARD_MS)count++;
    return count;
  }
  get(hdr, counts, active){
    if(!this.enabled)return '';
    let item;try{item=identity(hdr,this.extension);}catch{}if(!item){counts.serverSkipped++;return '';}
    const entry=this.entries.get(item.key);
    if(entry&&entry.until>Date.now()){this.entries.delete(item.key);this.entries.set(item.key,entry);counts.serverHits++;if(!entry.text)counts.serverEmptyHits++;return entry.text;}
    if(hdr.folder.server.type==='imap'&&Services.io?.offline){
      let local=false;try{local=hdr.folder.hasMsgOffline(hdr.messageKey)===true;}catch{}
      if(!local){counts.serverSkipped++;return '';}
    }
    const pending=[...this.jobs.values()].some(j=>j.key===item.key);
    if(pending||!active||!this.fire||this.jobs.size>=LIMIT){counts.serverDeferred++;if(pending)counts.serverWaitPending++;else if(!active)counts.serverWaitInactive++;else if(!this.fire)counts.serverWaitUnbound++;else counts.serverWaitCapacity++;return '';}
    // Pause new retrievals if an outstanding native read stops responding.
    // A timeout is not cancellation: retain its slot until the API replies.
    // Re-evaluate on normal foreground work; do not start a timer or retry.
    if(this.stalledJobs()){counts.serverDeferred++;counts.serverWaitStalled++;return '';}
    // Retain only the bounded empty streak from the expired entry; no additional cache.
    const ticket=++this.serial, job={...item,emptyStreak:entry?.emptyStreak||0,generation:this.generation,startedAt:Date.now()};this.jobs.set(ticket,job);counts.serverStarted++;this.started++;
    const fire=this.fire;
    // No queued off-screen rows. Slots remain occupied until the actual API call replies.
    Promise.resolve().then(()=>{if(!this.enabled||job.generation!==this.generation||fire!==this.fire){this.finish(ticket,false,'');return;}return fire.async(item.id,ticket);}).catch(()=>this.finish(ticket,false,''));
    return '';
  }
  peekReady(hdr){
    if(!this.enabled||!this.entries.size)return '';
    try {
      const item=identity(hdr,this.extension);
      const entry=item&&this.entries.get(item.key);
      return entry&&entry.until>Date.now()?entry.text:'';
    } catch { return ''; }
  }
  finish(ticket,ok,value){
    const job=this.jobs.get(ticket);if(!job)return;this.jobs.delete(ticket);
    if(this.enabled&&job.generation===this.generation){
      const text=ok?snippet(value):'';if(ok){this.completed++;if(!text)this.empty++;}else this.errors++;
      // A confirmed empty result is not a transport failure. Back off repeated
      // successful empty reads, but keep the original retry interval for errors.
      const emptyStreak=ok&&!text?Math.min(2,job.emptyStreak+1):0;
      this.entries.delete(job.key);
      this.entries.set(job.key,{text,emptyStreak,until:text?Infinity:Date.now()+(emptyStreak>=2?REPEATED_EMPTY_RETRY_MS:EMPTY_RETRY_MS)});
      while(this.entries.size>CACHE_LIMIT)this.entries.delete(this.entries.keys().next().value);
    }
    this.changed();
  }
  clear(){this.configure(false);this.entries.clear();}
}
function blankCounts(){return {rows:0,checked:0,available:0,empty:0,skipped:0,lookupFailed:0,serverStarted:0,serverHits:0,serverSkipped:0,serverDeferred:0,serverEmptyHits:0,serverWaitPending:0,serverWaitInactive:0,serverWaitUnbound:0,serverWaitCapacity:0,serverWaitStalled:0,visibleRows:0,visibleMissing:0,inactiveMissing:0,bufferedMissing:0};}
// Only text nodes are used. No HTML parsing, URLs, images or external lookup.
function paintText(parent, className, value, enabled) {
  if(!parent)return;
  let node=parent.querySelector(`:scope > .${className}`);
  if(!enabled){node?.remove();return;}
  if(!node){
    node=parent.ownerDocument.createElementNS('http://www.w3.org/1999/xhtml','span');
    node.className=className;
    if(className==='y26-avatar')node.setAttribute('aria-hidden','true');
    node.textContent=value;
    parent.appendChild(node);
  }else if(node.textContent!==value)node.textContent=value;
}

// Local contact photos are opt-in. Do not initialize the address-book manager,
// invoke its global search, enumerate remote books, or read an arbitrary photoURL.
const LOCAL_PHOTO_LIMIT=16, LOCAL_PHOTO_BYTES=64*1024, LOCAL_PHOTO_CONTACTS=2048;
const PHOTO_LEAF=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$/i;
const PHOTO_TOPICS=['addrbook-contact-created','addrbook-contact-updated','addrbook-contact-deleted','addrbook-contacts-created','addrbook-directory-created','addrbook-directory-updated','addrbook-directory-deleted'];
function photoEmail(value){return typeof value==='string'&&value.length<=254&&/^[^\s<>@\x00-\x1f\x7f]+@[^\s<>@\x00-\x1f\x7f]+$/u.test(value)?value.toLowerCase():'';}
// Use the actual message folder, including messages classified on the server.
function isNativeJunkFolder(folder){return !!(folder?.flags & Ci.nsMsgFolderFlags.Junk);}
let localPhotoSenders=new WeakMap();
function rowAvatarIdentity(view,row){
  const none=(reason='unavailable',outgoing=false)=>({address:'',onlineAddress:'',reason,outgoing});
  try{
    if(!Number.isInteger(row.index)||row.index<0||row.index>=view?.rowCount)return none();
    const hdr=view.getMsgHdrAt(row.index);
    if(!hdr||hdr.getStringProperty('junkscore')==='100'||isNativeJunkFolder(hdr.folder))return none();
    const outgoing=!!(hdr.folder?.flags & (Ci.nsMsgFolderFlags.SentMail | Ci.nsMsgFolderFlags.Drafts));
    const raw=outgoing?hdr.recipients:hdr.author;
    if(typeof raw!=='string'||!raw.trim()||raw.length>2048)return none('missingHeader',outgoing);
    const old=localPhotoSenders.get(row);if(old?.raw===raw&&old.outgoing===outgoing)return old.result;
    const parser=ChromeUtils.importESModule('resource:///modules/MailServices.sys.mjs').MailServices.headerParser;
    const parsed=parser.parseEncodedHeaderW(raw);
    const addresses=Array.from(parsed||[],a=>photoEmail(a.email));
    let result=none('invalidAddress',outgoing);
    if(addresses.length&&addresses.every(Boolean)){
      const unique=[...new Set(addresses)];
      if(unique.length===1)result={address:unique[0],onlineAddress:unique[0],reason:'single',outgoing};
      else if(outgoing&&unique.every(a=>a.slice(a.lastIndexOf('@')+1)===unique[0].slice(unique[0].lastIndexOf('@')+1))){
        // Multiple To mailboxes at the same exact host can share a company icon,
        // but cannot identify a particular person for a local contact photo.
        result={address:'',onlineAddress:unique[0],reason:'sharedHost',outgoing};
      }else result=none('multipleAddresses',outgoing);
    }
    localPhotoSenders.set(row,{raw,outgoing,result});return result;
  }catch{return none('lookupError');}
}
function localPhotoSender(view,row){return rowAvatarIdentity(view,row).address;}
function localPhotoIndex(books){
  // Only existing materialized native maps, never the lazy cards getter.
  // If a book is too large, omit it rather than start a large cache or scan.
  const result=new Map(), seen=new Set();let count=0;
  for(const book of books){
    const cards=Object.getOwnPropertyDescriptor(book,'cards')?.value;
    if(!cards||!Number.isInteger(cards.size)||cards.size>LOCAL_PHOTO_CONTACTS-count||typeof cards.values!=='function')continue;
    for(const fields of cards.values()){
      if(++count>LOCAL_PHOTO_CONTACTS)break;
      const leaf=fields.get('PhotoName');
      const addresses=new Set([photoEmail(fields.get('PrimaryEmail')),photoEmail(fields.get('SecondEmail'))]);
      for(const address of addresses){
        if(!address)continue;
        if(seen.has(address)){result.delete(address);continue;}
        seen.add(address);
        if(typeof leaf==='string'&&PHOTO_LEAF.test(leaf)&&result.size<128)result.set(address,leaf);
      }
    }
  }
  return result;
}
function warmLocalPhotoBooks(){
  const {SQLiteDirectory}=ChromeUtils.importESModule('resource:///modules/SQLiteDirectory.sys.mjs');
  if(typeof SQLiteDirectory?.forFile!=='function')return [];
  const names=new Set(['abook.sqlite','history.sqlite']);
  const prefs=Services.prefs;
  for(const key of prefs.getChildList('ldap_2.servers.').slice(0,256)){
    if(names.size>=4)break;
    if(!key.endsWith('.dirType')||prefs.getIntPref(key,-1)!==Ci.nsIAbManager.JS_DIRECTORY_TYPE)continue;
    const name=prefs.getStringPref(key.slice(0,-8)+'.filename','');
    if(/^[a-zA-Z0-9_-]{1,64}\.sqlite$/.test(name))names.add(name);
  }
  const books=[];
  for(const name of names){
    const dir=SQLiteDirectory.forFile(name);
    if(dir&&dir.URI===`jsaddrbook://${name}`&&dir.dirType===Ci.nsIAbManager.JS_DIRECTORY_TYPE&&!dir.isRemote&&!dir.isMailList)books.push(dir);
  }
  return books;
}
function contactPhotoPath(leaf){
  // A native PhotoName is generated as UUID.jpg under ProfD/Photos.
  // Reject traversal, UNC/device paths and symbolic links; no caller-supplied URL.
  if(typeof leaf!=='string'||!PHOTO_LEAF.test(leaf))return '';
  try{
    const root=Services.dirsvc.get('ProfD',Ci.nsIFile);
    const path=root.path;
    if(typeof path!=='string'||/^(?:\\\\|\/\/)/.test(path)||!(/^[A-Za-z]:\\/.test(path)||path.startsWith('/')))return '';
    // Do not follow symlinks in the profile path or Photos path.
    const photos=root.clone();photos.append('Photos');
    const file=photos.clone();file.append(leaf);
    const chain=[];for(let cursor=file;cursor;cursor=cursor.parent){if(chain.length>=64)return '';chain.push(cursor);}
    for(const cursor of chain.reverse()){if(cursor.isSymlink())return '';}
    const normalized=file.clone();normalized.normalize();
    if(normalized.path!==file.path||!file.isFile()||file.fileSize<=0||file.fileSize>LOCAL_PHOTO_BYTES)return '';
    const uri=Services.io.newFileURI(file).spec;
    if(!uri.startsWith('file:///'))return '';
    return file.path;
  }catch{return '';}
}
function nativeContactJpeg(data){
  // Native address-book crop is 300 x 300 JPEG. Reject other types/sizes
  // before handing bytes to the native decoder. No SVG or external URL.
  if(!data||data.length<20||data.length>LOCAL_PHOTO_BYTES||data[0]!==255||data[1]!==216||data[data.length-2]!==255||data[data.length-1]!==217)return false;
  let i=2,frame=false;
  while(i<data.length-2){
    if(data[i++]!==255)return false;
    while(data[i]===255)i++;
    const marker=data[i++];
    if(marker===0xda)return frame;
    if(marker===0||marker===0xd8||marker===0xd9||marker>=0xd0&&marker<=0xd7||i+1>=data.length)return false;
    const length=data[i]*256+data[i+1];
    if(length<2||i+length>data.length)return false;
    if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)){
      if(frame||![0xc0,0xc2].includes(marker)||length<8||data[i+2]!==8||data[i+3]*256+data[i+4]!==300||data[i+5]*256+data[i+6]!==300)return false;
      frame=true;
    }
    i+=length;
  }
  return false;
}
function encodeLocalPhotoBytes(bytes) {
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let encoded='';
  for(let i=0;i<bytes.length;i+=3){
    const a=bytes[i], b=bytes[i+1]??0, c=bytes[i+2]??0;
    encoded+=alphabet[a>>>2]+alphabet[((a&3)<<4)|(b>>>4)]
      +(i+1<bytes.length?alphabet[((b&15)<<2)|(c>>>6)]:'=')
      +(i+2<bytes.length?alphabet[c&63]:'=');
  }
  return encoded;
}

class LocalContactPhotos {
  constructor(changed,clearImages=()=>{}){this.changed=changed;this.clearImages=clearImages;this.enabled=false;this.generation=0;this.index=null;this.cache=new Map();this.attempted=new Set();this.reads=0;this.pending=false;this.observer={observe:()=>this.invalidate()};this.topics=[];}
  invalidate(){this.generation++;this.index=null;this.cache.clear();this.attempted.clear();localPhotoSenders=new WeakMap();this.clearImages();this.changed();}
  configure(enabled){
    enabled=enabled===true;if(enabled===this.enabled)return;
    this.enabled=enabled;this.generation++;this.index=null;this.cache.clear();this.attempted.clear();this.reads=0;localPhotoSenders=new WeakMap();this.clearImages();
    if(enabled){for(const topic of PHOTO_TOPICS){try{Services.obs.addObserver(this.observer,topic);this.topics.push(topic);}catch{}}}
    else{for(const topic of this.topics){try{Services.obs.removeObserver(this.observer,topic);}catch{}}this.topics=[];}
  }
  get(address,active=true){
    if(!this.enabled||!address)return '';
    if(this.index===null&&!active)return '';
    if(this.index===null){try{this.index=localPhotoIndex(warmLocalPhotoBooks());}catch{this.index=new Map();}}
    const leaf=this.index.get(address);if(!leaf)return '';
    if(this.cache.has(leaf))return this.cache.get(leaf);
    if(!active||this.pending||this.attempted.has(leaf)||this.reads>=LOCAL_PHOTO_LIMIT)return '';
    this.attempted.add(leaf);this.reads++;this.pending=true;const generation=this.generation;
    this.read(leaf,generation).catch(()=>{}).finally(()=>{this.pending=false;if(this.enabled)this.changed();});
    return '';
  }
  waiting(address){const leaf=this.index?.get(address);return !!leaf&&!this.cache.has(leaf)&&(this.pending||(!this.attempted.has(leaf)&&this.reads<LOCAL_PHOTO_LIMIT));}
  async read(leaf,generation){
    const valid=()=>this.enabled&&generation===this.generation;
    try{
      const path=contactPhotoPath(leaf);if(!path||!valid()||typeof IOUtils==='undefined')return;
      const before=await IOUtils.stat(path);if(!valid()||before.type!=='regular'||before.size<=0||before.size>LOCAL_PHOTO_BYTES)return;
      const bytes=await IOUtils.read(path,{maxBytes:before.size+1});
      if(!valid()||bytes.length!==before.size||!nativeContactJpeg(bytes))return;
      const after=await IOUtils.stat(path);
      if(!valid()||after.type!=='regular'||before.size!==after.size||before.lastModified!==after.lastModified||contactPhotoPath(leaf)!==path)return;
      this.cache.set(leaf,'data:image/jpeg;base64,'+encodeLocalPhotoBytes(bytes));
    }catch{/* initials fallback; never log local contact information */}
  }
}
// Online icons are opt-in, domain only; no network operation in privileged UI code.
const PERSONAL_LOGO_DOMAINS=new Set(['gmail.com','googlemail.com','outlook.com','hotmail.com','live.com','msn.com','yahoo.com','yahoo.co.uk','icloud.com','me.com','mac.com','proton.me','protonmail.com','pm.me','aol.com','gmx.com','gmx.de','mail.com','fastmail.com','tuta.com','tutanota.com','btinternet.com','virginmedia.com','yandex.com','qq.com','163.com']);
// BEGIN Y26 ICANN logo boundary. ICANN section of the Public Suffix List.
// 2026-12-18; commit 12c041cdee5e0c1f58bbb79e9b5bb8866d556023.
// List source: https://publicsuffix.org/list/public_suffix_list.dat
// This list data is subject to the Mozilla Public License, v. 2.0:
// https://mozilla.org/MPL/2.0/
var logoIcannSuffix = (() => {
const Y26_LOGO_ROOTS = new Set("aaa aarp abb abbott abbvie abc able abogado abudhabi ac academy accenture accountant accountants aco actor ad ads adult ae aeg aero aetna af afl africa ag agakhan agency ai aig airbus airforce airtel akdn al alibaba alipay allfinanz allstate ally alsace alstom am amazon americanexpress americanfamily amex amfam amica amsterdam analytics android anquan anz ao aol apartments app apple aq aquarelle ar arab aramco archi army arpa art arte as asda asia associates at athleta attorney au auction audi audible audio auspost author auto autos aw aws ax axa az azure ba baby baidu banamex band bank bar barcelona barclaycard barclays barefoot bargains baseball basketball bauhaus bayern bb bbc bbt bbva bcg bcn bd be beats beauty beer berlin best bestbuy bet bf bg bh bharti bi bible bid bike bing bingo bio biz bj black blackfriday blockbuster blog bloomberg blue bm bms bmw bn bnpparibas bo boats boehringer bofa bom bond boo book booking bosch bostik boston bot boutique box br bradesco bridgestone broadway broker brother brussels bs bt build builders business buy buzz bv bw by bz bzh ca cab cafe cal call calvinklein cam camera camp canon capetown capital capitalone car caravan cards care career careers cars casa case cash casino cat catering catholic cba cbn cbre cc cd center ceo cern cf cfa cfd cg ch chanel channel charity chase chat cheap chintai christmas chrome church ci cipriani circle cisco citadel citi citic city cl claims cleaning click clinic clinique clothing cloud club clubmed cm cn co coach codes coffee college cologne com commbank community company compare computer comsec condos construction consulting contact contractors cooking cool coop corsica country coupon coupons courses cpa cr credit creditcard creditunion cricket crown crs cruise cruises cu cuisinella cv cw cx cy cymru cyou cz dad dance data date dating datsun day dclk dds de deal dealer deals degree delivery dell deloitte delta democrat dental dentist desi design dev dhl diamonds diet digital direct directory discount discover dish diy dj dk dm dnp do docs doctor dog domains dot download drive dtv dubai dupont durban dvag dvr dz earth eat ec eco edeka edu education ee eg email emerck energy engineer engineering enterprises epson equipment ericsson erni es esq estate et eu eurovision eus events exchange expert exposed express extraspace fage fail fairwinds faith family fan fans farm farmers fashion fast fedex feedback ferrari ferrero fi fidelity fido film final finance financial fire firestone firmdale fish fishing fit fitness fj flickr flights flir florist flowers fly fm fo foo food football ford forex forsale forum foundation fox fr free fresenius frl frogans frontier ftr fujitsu fun fund furniture futbol fyi ga gal gallery gallo gallup game games gap garden gay gb gbiz gd gdn ge gea gent genting george gf gg ggee gh gi gift gifts gives giving gl glass gle global globo gm gmail gmbh gmo gmx gn godaddy gold goldpoint golf goodyear goog google gop got gov gp gq gr grainger graphics gratis green gripe grocery group gs gt gu gucci guge guide guitars guru gw gy hair hamburg hangout haus hbo hdfc hdfcbank health healthcare help here hermes hiphop hisamitsu hitachi hiv hk hkt hm hn hockey holdings holiday homedepot homegoods homes homesense honda horse hospital host hosting hot hotel hotels hotmail house how hr hsbc ht hu hughes hyatt hyundai ibm icbc ice icu id ie ieee ifm ikano il im imamat imdb immo immobilien in inc industries infiniti info ing ink institute insurance insure int international intuit investments io ipiranga iq ir irish is ismaili ist istanbul it itau itv jaguar java jcb je jeep jetzt jewelry jio jll jmp jnj jo jobs joburg jot joy jp jpmorgan jprs juegos kaufen kddi ke kerryhotels kerryproperties kfh kg kh ki kia kids kim kindle kitchen kiwi km kn koeln komatsu kosher kp kpmg kpn kr krd kred kuokgroup kw ky kyoto kz la lacaixa lamborghini lamer land landrover lanxess lasalle lat latino latrobe law lawyer lb lc lds lease leclerc lefrak legal lego lexus lgbt li lidl life lifeinsurance lifestyle lighting like lilly limited limo lincoln link live living lk llc llp loan loans locker locus lol london lotte lotto love lpl lplfinancial lr ls lt ltd ltda lu lundbeck luxe luxury lv ly ma madrid maif maison makeup man management mango map market marketing markets marriott marshalls mattel mba mc mckinsey md me med media meet melbourne meme memorial men menu merck merckmsd mg mh miami microsoft mil mini mint mit mitsubishi mk ml mlb mls mma mn mo mobi mobile moda moe moi mom monash money monster mormon mortgage moscow moto motorcycles mov movie mp mq mr ms msd mt mtn mtr mu museum music mv mw mx my mz na nab nagoya name navy nba nc ne nec net netbank netflix network neustar new news next nextdirect nexus nf nfl ng ngo nhk ni nico nike nikon ninja nissan nissay nl no nokia norton now nowruz nowtv nr nra nrw ntt nu nyc nz obi observer office okinawa olayan olayangroup ollo om omega one ong onion onl online ooo open oracle orange org organic origins osaka otsuka ott ovh pa page panasonic paris pars partners parts party pay pccw pe pet pf pfizer ph pharmacy phd philips phone photo photography photos physio pics pictet pictures pid pin ping pink pioneer pizza pk pl place play playstation plumbing plus pm pn pnc pohl poker politie porn post pr praxi press prime pro prod productions prof progressive promo properties property protection pru prudential ps pt pub pw pwc py qa qpon quebec quest racing radio re read realestate realtor realty recipes red redumbrella rehab reise reisen reit reliance ren rent rentals repair report republican rest restaurant review reviews rexroth rich richardli ricoh ril rio rip ro rocks rodeo rogers room rs rsvp ru rugby ruhr run rw rwe ryukyu sa saarland safe safety sakura sale salon samsclub samsung sandvik sandvikcoromant sanofi sap sarl sas save saxo sb sbi sbs sc scb schaeffler schmidt scholarships school schule schwarz science scot sd se search seat secure security seek select sener services seven sew sex sexy sfr sg sh shangrila sharp shell shia shiksha shoes shop shopping shouji show si silk sina singles site sj sk ski skin sky skype sl sling sm smart smile sn sncf so soccer social softbank software sohu solar solutions song sony soy spa space sport spot sr srl ss st stada staples star statebank statefarm stc stcgroup stockholm storage store stream studio study style su sucks supplies supply support surf surgery suzuki sv swatch swiss sx sy sydney systems sz tab taipei talk taobao target tatamotors tatar tattoo tax taxi tc tci td tdk team tech technology tel temasek tennis teva tf tg th thd theater theatre tiaa tickets tienda tips tires tirol tj tjmaxx tjx tk tkmaxx tl tm tmall tn to today tokyo tools top toray toshiba total tours town toyota toys tr trade trading training travel travelers travelersinsurance trust trv tt tube tui tunes tushu tv tvs tw tz ua ubank ubs ug uk unicom university uno uol ups us uy uz va vacations vana vanguard vc ve vegas ventures verisign versicherung vet vg vi viajes video vig viking villas vin vip virgin visa vision viva vivo vlaanderen vn vodka volvo vote voting voto voyage vu wales walmart walter wang wanggou watch watches weather weatherchannel web webcam weber website wed wedding weibo weir wf whoswho wien wiki williamhill win windows wine winners wme woodside work works world wow ws wtc wtf xbox xerox xin xn--11b4c3d xn--1ck2e1b xn--1qqw23a xn--2scrj9c xn--30rr7y xn--3bst00m xn--3ds443g xn--3e0b707e xn--3hcrj9c xn--3pxu8k xn--42c2d9a xn--45br5cyl xn--45brj9c xn--45q11c xn--4dbrk0ce xn--4gbrim xn--54b7fta0cc xn--55qw42g xn--55qx5d xn--5su34j936bgsg xn--5tzm5g xn--6frz82g xn--6qq986b3xl xn--80adxhks xn--80ao21a xn--80aqecdr1a xn--80asehdb xn--80aswg xn--8y0a063a xn--90a3ac xn--90ae xn--90ais xn--9dbq2a xn--9et52u xn--9krt00a xn--b4w605ferd xn--bck1b9a5dre4c xn--c1avg xn--c2br7g xn--cck2b3b xn--cckwcxetd xn--cg4bki xn--clchc0ea0b2g2a9gcd xn--czr694b xn--czrs0t xn--czru2d xn--d1acj3b xn--d1alf xn--e1a4c xn--eckvdtc9d xn--efvy88h xn--fct429k xn--fhbei xn--fiq228c5hs xn--fiq64b xn--fiqs8s xn--fiqz9s xn--fjq720a xn--flw351e xn--fpcrj9c3d xn--fzc2c9e2c xn--fzys8d69uvgm xn--g2xx48c xn--gckr3f0f xn--gecrj9c xn--gk3at1e xn--h2breg3eve xn--h2brj9c xn--h2brj9c8c xn--hxt814e xn--i1b6b1a6a2e xn--imr513n xn--io0a7i xn--j1aef xn--j1amh xn--j6w193g xn--jlq480n2rg xn--jvr189m xn--kcrx77d1x4a xn--kprw13d xn--kpry57d xn--kput3i xn--l1acc xn--lgbbat1ad8j xn--mgb2ddes xn--mgb9awbf xn--mgba3a3ejt xn--mgba3a4f16a xn--mgba3a4fra xn--mgba7c0bbn0a xn--mgbaam7a8h xn--mgbab2bd xn--mgbah1a3hjkrd xn--mgbai9a5eva00b xn--mgbai9azgqp6j xn--mgbayh7gpa xn--mgbbh1a xn--mgbbh1a71e xn--mgbc0a9azcg xn--mgbca7dzdo xn--mgbcpq6gpa1a xn--mgberp4a5d4a87g xn--mgberp4a5d4ar xn--mgbgu82a xn--mgbi4ecexp xn--mgbpl2fh xn--mgbqly7c0a67fbc xn--mgbqly7cvafr xn--mgbt3dhd xn--mgbtf8fl xn--mgbtx2b xn--mgbx4cd0ab xn--mix082f xn--mix891f xn--mk1bu44c xn--mxtq1m xn--ngbc5azd xn--ngbe9e0a xn--ngbrx xn--nnx388a xn--node xn--nqv7f xn--nqv7fs00ema xn--nyqy26a xn--o3cw4h xn--ogbpf8fl xn--otu796d xn--p1acf xn--p1ai xn--pgbs0dh xn--pssy2u xn--q7ce6a xn--q9jyb4c xn--qcka1pmc xn--qxa6a xn--qxam xn--rhqv96g xn--rovu88b xn--rvc1e0am3e xn--s9brj9c xn--ses554g xn--t60b56a xn--tckwe xn--tiq49xqyj xn--unup4y xn--vermgensberater-ctb xn--vermgensberatung-pwb xn--vhquv xn--vuq861b xn--w4r85el8fhu5dnra xn--w4rs40l xn--wgbh1c xn--wgbl6a xn--xhq521b xn--xkc2al3hye2a xn--xkc2dl3a5ee0h xn--y9a3aq xn--yfro4i67o xn--ygbi2ammx xn--zfr164b xxx xyz yachts yahoo yamaxun yandex ye yodobashi yoga yokohama you youtube yt yun zappos zara zero zip zm zone zuerich zw".split(' '));
const Y26_LOGO_ICANN = new Set("!city.kawasaki.jp !city.kitakyushu.jp !city.kobe.jp !city.nagoya.jp !city.sapporo.jp !city.sendai.jp !city.yokohama.jp !www.ck *.ck *.er *.fk *.jm *.kawasaki.jp *.kitakyushu.jp *.kobe.jp *.mm *.nagoya.jp *.nom.br *.np *.pg *.sapporo.jp *.sch.uk *.sendai.jp *.yokohama.jp 0.bg 1.bg 2.bg 2000.hu 3.bg 4.bg 5.bg 5g.in 6.bg 6g.in 7.bg 8.bg 9.bg 9guacu.br a.bg a.se aa.no aaa.pro aarborte.no ab.ca abashiri.hokkaido.jp abc.br abeno.osaka.jp abg.ec abiko.chiba.jp abira.hokkaido.jp abo.pa abr.it abruzzo.it abu.yamaguchi.jp ac.ae ac.at ac.bd ac.be ac.bw ac.ci ac.cn ac.cr ac.cy ac.eg ac.fj ac.gn ac.gov.br ac.id ac.il ac.im ac.in ac.ir ac.jp ac.ke ac.kr ac.lk ac.ls ac.ma ac.me ac.ml ac.mu ac.mw ac.mz ac.ni ac.nz ac.pa ac.pk ac.pr ac.rs ac.rw ac.se ac.sz ac.th ac.tz ac.ug ac.uk ac.vn ac.za ac.zm ac.zw aca.pro academia.bo accident-investigation.aero accident-prevention.aero acct.pro achi.nagano.jp act.au act.edu.au ad.jp ad.vn adachi.tokyo.jp adm.br adm.ec adult.ht adv.br adv.mz aejrie.no aero.in aero.mv aerobatic.aero aeroclub.aero aerodrome.aero afjord.no africa.bj ag.it aga.niigata.jp agano.niigata.jp agdenes.no agematsu.nagano.jp agents.aero agr.br agrar.hu agri.jo agric.bw agric.za agrigento.it agro.bj agro.bo agro.pl agron.ec aguni.okinawa.jp ah.cn ah.no ai.bd ai.id ai.in ai.jo ai.kr ai.vn aibetsu.hokkaido.jp aichi.jp aid.pl aikawa.kanagawa.jp ainan.ehime.jp aioi.hyogo.jp aip.ee air-surveillance.aero air-traffic-control.aero aircraft.aero airline.aero airport.aero airtraffic.aero aisai.aichi.jp aisho.shiga.jp aizubange.fukushima.jp aizumi.tokushima.jp aizumisato.fukushima.jp aizuwakamatsu.fukushima.jp aju.br ak.us akabira.hokkaido.jp akagi.shimane.jp akaiwa.okayama.jp akashi.hyogo.jp aki.kochi.jp akiruno.tokyo.jp akishima.tokyo.jp akita.akita.jp akita.jp akkeshi.hokkaido.jp aknoluokta.no ako.hyogo.jp akrehamn.no akune.kagoshima.jp al.gov.br al.it al.no al.us alaheadju.no aland.fi alessandria.it alesund.no algard.no alstahaug.no alt.na alt.za alta.no alto-adige.it altoadige.it alumni.in alvdal.no am.br am.gov.br am.in ama.aichi.jp ama.shimane.jp amagasaki.hyogo.jp amakusa.kumamoto.jp amami.kagoshima.jp ambulance.aero ami.ibaraki.jp amli.no amot.no an.it anamizu.ishikawa.jp anan.nagano.jp anan.tokushima.jp anani.br ancona.it andasuolo.no andebu.no ando.nara.jp andoy.no andria-barletta-trani.it andria-trani-barletta.it andriabarlettatrani.it andriatranibarletta.it angiang.vn anjo.aichi.jp ann-arbor.mi.us annaka.gunma.jp anpachi.gifu.jp ao.it aogaki.hyogo.jp aogashima.tokyo.jp aoki.nagano.jp aomori.aomori.jp aomori.jp aosta-valley.it aosta.it aostavalley.it aoste.it ap.gov.br ap.gov.pl ap.it ap.vn aparecida.br api.br app.br aq.it ar.it ar.us arai.shizuoka.jp arakawa.saitama.jp arakawa.tokyo.jp arao.kumamoto.jp architectes.bj ardal.no aremark.no arendal.no arezzo.it ariake.saga.jp arida.wakayama.jp aridagawa.wakayama.jp arita.saga.jp arna.no arq.br arqt.ec art.br art.do art.dz art.ec art.ht art.ml art.sn arte.bo arts.nf arts.ro arts.ve as.us asago.hyogo.jp asahi.chiba.jp asahi.ibaraki.jp asahi.mie.jp asahi.nagano.jp asahi.toyama.jp asahi.yamagata.jp asahikawa.hokkaido.jp asaka.saitama.jp asakawa.fukushima.jp asakuchi.okayama.jp asaminami.hiroshima.jp ascoli-piceno.it ascolipiceno.it aseral.no ashibetsu.hokkaido.jp ashikaga.tochigi.jp ashiya.fukuoka.jp ashiya.hyogo.jp ashoro.hokkaido.jp asker.no askim.no askoy.no askvoll.no asn.au asn.lv asnes.no aso.kumamoto.jp ass.km assabu.hokkaido.jp assn.lk asso.ci asso.dz asso.fr asso.gp asso.ht asso.km asso.mc asso.ml asso.nc asso.re association.aero assur.bj asti.it asuke.aichi.jp at.it atami.shizuoka.jp atm.pl ato.br atsugi.kanagawa.jp atsuma.hokkaido.jp audnedal.no augustow.pl aukra.no aure.no aurland.no aurskog-holand.no austevoll.no austrheim.no author.aero auto.pl av.it av.tr avellino.it averoy.no avocat.pro avocats.bj avoues.fr awaji.hyogo.jp aya.miyazaki.jp ayabe.kyoto.jp ayagawa.kagawa.jp ayase.kanagawa.jp az.us azumino.nagano.jp b.bg b.br b.se ba.gov.br ba.it babia-gora.pl bacgiang.vn backan.vn baclieu.vn bacninh.vn badaddja.no bahcavuotna.no bahccavuotna.no baidar.no bajddar.no balat.no balestrand.no ballangen.no ballooning.aero balsan-sudtirol.it balsan-suedtirol.it balsan.it balsfjord.no bamble.no bandai.fukushima.jp bando.ibaraki.jp bank.in bar.ec bar.pro bardu.no bari.it baria-vungtau.vn barletta-trani-andria.it barlettatraniandria.it barueri.br barum.no bas.it basilicata.it bato.tochigi.jp batsfjord.no bbs.tr bc.ca bd.se bearalvahki.no beardu.no bedzin.pl beiarn.no bel.tr belem.br belluno.it benevento.it bentre.vn beppu.oita.jp berg.no bergamo.it bergen.no berlevag.no beskidy.pl bet.ar bet.br bg.it bhz.br bi.it bialowieza.pl bialystok.pl bib.br bib.ve bibai.hokkaido.jp biei.hokkaido.jp bielawa.pl biella.it bieszczady.pl bievat.no bifuka.hokkaido.jp bihar.in bihoro.hokkaido.jp bindal.no binhdinh.vn binhduong.vn binhphuoc.vn binhthuan.vn bio.br biratori.hokkaido.jp birkenes.no biz.az biz.bb biz.cy biz.et biz.fj biz.gh biz.id biz.in biz.ki biz.ls biz.mv biz.mw biz.my biz.ni biz.nr biz.pk biz.pl biz.pr biz.ss biz.tj biz.tr biz.tt biz.vn biz.zm bizen.okayama.jp bj.cn bjerkreim.no bjugn.no bl.it blog.bo blog.br bmd.br bn.it bo.it bo.nordland.no bo.telemark.no boavista.br bodo.no bokn.no boleslawiec.pl bolivia.bo bologna.it bolt.hu bolzano-altoadige.it bolzano.it bomlo.no bozen-sudtirol.it bozen-suedtirol.it bozen.it br.it brand.se bremanger.no brescia.it brindisi.it broker.aero bronnoy.no bronnoysund.no brumunddal.no bryne.no bs.it bsb.br bt.it bu.no budejju.no bulsan-sudtirol.it bulsan-suedtirol.it bulsan.it bungoono.oita.jp bungotakada.oita.jp bunkyo.tokyo.jp busan.kr business.in buzen.fukuoka.jp bydgoszcz.pl bygland.no bykle.no bytom.pl bz.it c.bg c.se ca.in ca.it ca.us caa.aero cagliari.it cahcesuolo.no cal.it calabria.it caltanissetta.it cam.it camau.vn campania.it campidano-medio.it campidanomedio.it campinagrande.br campinas.br campobasso.it cantho.vn caobang.vn carbonia-iglesias.it carboniaiglesias.it cargo.aero carrara-massa.it carraramassa.it caserta.it casino.hu catania.it catanzaro.it catering.aero catholic.edu.au caxias.br cb.it cc.ak.us cc.al.us cc.ar.us cc.as.us cc.az.us cc.ca.us cc.co.us cc.ct.us cc.dc.us cc.de.us cc.fl.us cc.ga.us cc.gu.us cc.hi.us cc.ia.us cc.id.us cc.il.us cc.in.us cc.ks.us cc.ky.us cc.la.us cc.ma.us cc.md.us cc.me.us cc.mi.us cc.mn.us cc.mo.us cc.ms.us cc.mt.us cc.nc.us cc.ne.us cc.nh.us cc.nj.us cc.nm.us cc.nv.us cc.ny.us cc.oh.us cc.ok.us cc.or.us cc.pa.us cc.pr.us cc.ri.us cc.sc.us cc.sd.us cc.tn.us cc.tx.us cc.ut.us cc.va.us cc.vi.us cc.vt.us cc.wa.us cc.wi.us cc.wv.us cc.wy.us cci.fr ce.gov.br ce.it certification.aero cesena-forli.it cesenaforli.it ch.it championship.aero charter.aero chef.ec cherkassy.ua cherkasy.ua chernigov.ua chernihiv.ua chernivtsi.ua chernovtsy.ua chiba.jp chichibu.saitama.jp chieti.it chigasaki.kanagawa.jp chihayaakasaka.osaka.jp chijiwa.nagasaki.jp chikugo.fukuoka.jp chikuho.fukuoka.jp chikuhoku.nagano.jp chikujo.fukuoka.jp chikuma.nagano.jp chikusei.ibaraki.jp chikushino.fukuoka.jp chikuzen.fukuoka.jp chino.nagano.jp chippubetsu.hokkaido.jp chiryu.aichi.jp chita.aichi.jp chitose.hokkaido.jp chiyoda.gunma.jp chiyoda.tokyo.jp chizu.tottori.jp chofu.tokyo.jp chonan.chiba.jp chosei.chiba.jp choshi.chiba.jp choyo.kumamoto.jp chtr.k12.ma.us chungbuk.kr chungnam.kr chuo.chiba.jp chuo.fukuoka.jp chuo.osaka.jp chuo.tokyo.jp chuo.yamanashi.jp ci.it ciencia.bo cieszyn.pl cim.br city.hu civilaviation.aero ck.ua cl.it club.aero club.tw cn.in cn.it cn.ua cng.br cnt.br co.ae co.ag co.am co.ao co.at co.az co.bb co.bd co.bi co.bj co.bw co.bz co.ci co.cl co.cm co.cr co.dm co.gg co.gl co.gy co.hu co.id co.il co.im co.in co.io co.ir co.it co.je co.jp co.ke co.kr co.lc co.ls co.ma co.me co.mg co.mu co.mw co.mz co.na co.ni co.nz co.om co.pn co.rs co.rw co.ss co.st co.sz co.th co.tj co.tm co.tt co.tz co.ug co.uk co.us co.uz co.ve co.vi co.za co.zm co.zw cog.mi.us com.ac com.af com.ag com.ai com.al com.am com.ar com.au com.aw com.az com.ba com.bb com.bd com.bh com.bi com.bj com.bm com.bn com.bo com.br com.bs com.bt com.by com.bz com.ci com.cm com.cn com.co com.cu com.cv com.cw com.cy com.dm com.do com.dz com.ec com.ee com.eg com.es com.et com.fj com.fm com.fr com.ge com.gh com.gi com.gl com.gn com.gp com.gr com.gt com.gu com.gy com.hk com.hn com.hr com.ht com.im com.in com.io com.iq com.jo com.kg com.kh com.ki com.km com.kp com.kw com.ky com.kz com.la com.lb com.lc com.lk com.lr com.lv com.ly com.mg com.mk com.ml com.mo com.ms com.mt com.mu com.mv com.mw com.mx com.my com.na com.nf com.ng com.ni com.nr com.om com.pa com.pe com.pf com.ph com.pk com.pl com.pr com.ps com.pt com.py com.qa com.re com.ro com.sa com.sb com.sc com.sd com.sg com.sh com.sl com.sn com.so com.ss com.st com.sv com.sy com.tj com.tm com.tn com.to com.tr com.tt com.tw com.ua com.ug com.uy com.uz com.vc com.ve com.vi com.vn com.vu com.ws com.ye com.zm commune.am como.it conf.au conf.lv conference.aero consulado.st consultant.aero consulting.aero cont.ec contagem.br control.aero coop.ar coop.br coop.ht coop.in coop.km coop.mv coop.mw coop.py coop.rw cooperativa.bo cosenza.it council.aero coz.br cpa.ec cpa.pro cq.cn cr.it cr.ua cremona.it crew.aero cri.br cri.nz crimea.ua crotone.it cs.in cs.it ct.it ct.us cue.ec cuiaba.br cuneo.it curitiba.br cv.ua cyb.ge cz.it czeladz.pl czest.pl d.bg d.se daegu.kr daejeon.kr daigo.ibaraki.jp daisen.akita.jp daito.osaka.jp daiwa.hiroshima.jp daklak.vn daknong.vn danang.vn date.fukushima.jp date.hokkaido.jp davvenjarga.no davvesiida.no dazaifu.fukuoka.jp dc.us de.us deatnu.no def.br delhi.in dell-ogliastra.it dellogliastra.it democracia.bo dent.ec dep.no deporte.bo des.br desa.id design.aero det.br dev.br df.gov.br dgca.aero dgn.ec dielddanuorri.no dienbien.vn disco.ec divtasvuodna.no divttasvuotna.no dlugoleka.pl dn.ua dnepropetrovsk.ua dni.us dnipropetrovsk.ua doc.ec donetsk.ua dongnai.vn dongthap.vn donna.no doshi.yamanashi.jp dovre.no dp.ua dr.in dr.tr drammen.no drangedal.no drobak.no dst.mi.us dyroy.no e.bg e.se e12.ve e164.arpa eaton.mi.us ebetsu.hokkaido.jp ebina.kanagawa.jp ebino.miyazaki.jp ebiz.tw echizen.fukui.jp ecn.br eco.bj eco.br ecologia.bo econo.bj economia.bo ed.ao ed.ci ed.cr ed.jp edogawa.tokyo.jp edu.ac edu.af edu.al edu.ao edu.ar edu.au edu.az edu.ba edu.bb edu.bd edu.bh edu.bi edu.bj edu.bm edu.bn edu.bo edu.br edu.bs edu.bt edu.bz edu.ci edu.cn edu.co edu.cu edu.cv edu.cw edu.dm edu.do edu.dz edu.ec edu.ee edu.eg edu.es edu.et edu.fj edu.fm edu.gd edu.ge edu.gh edu.gi edu.gl edu.gn edu.gp edu.gr edu.gt edu.gu edu.gy edu.hk edu.hn edu.ht edu.in edu.io edu.iq edu.it edu.jo edu.kg edu.kh edu.ki edu.km edu.kn edu.kp edu.kw edu.ky edu.kz edu.la edu.lb edu.lc edu.lk edu.lr edu.ls edu.lv edu.ly edu.me edu.mg edu.mk edu.ml edu.mn edu.mo edu.ms edu.mt edu.mv edu.mw edu.mx edu.my edu.mz edu.ng edu.ni edu.nr edu.om edu.pa edu.pe edu.pf edu.ph edu.pk edu.pl edu.pn edu.pr edu.ps edu.pt edu.py edu.qa edu.rs edu.sa edu.sb edu.sc edu.sd edu.sg edu.sl edu.sn edu.so edu.ss edu.st edu.sv edu.sy edu.tj edu.tm edu.to edu.tr edu.tt edu.tw edu.ua edu.ug edu.uy edu.vc edu.ve edu.vg edu.vn edu.vu edu.ws edu.ye edu.za edu.zm educator.aero egersund.no ehime.jp eid.no eidfjord.no eidsberg.no eidskog.no eidsvoll.no eigersund.no eiheiji.fukui.jp ekloges.cy elblag.pl elk.pl elverum.no emb.kw embaixada.st embetsu.hokkaido.jp emergency.aero emilia-romagna.it emiliaromagna.it emp.br emprende.ve empresa.bo emr.it en.it ena.gifu.jp enebakk.no enf.br eng.br eng.ec eng.jo eng.pro engerdal.no engine.aero engineer.aero eniwa.hokkaido.jp enna.it ens.tn entertainment.aero equipment.aero er.in erimo.hokkaido.jp erotica.hu erotika.hu es.gov.br es.kr esan.hokkaido.jp esashi.hokkaido.jp esm.ec esp.br est.pr etajima.hiroshima.jp etc.br eti.br etne.no etnedal.no eu.int eun.eg evenassi.no evenes.no evje-og-hornnes.no exchange.aero express.aero f.bg f.se fam.pk far.br farsund.no fauske.no fc.it fe.it federation.aero fedje.no feira.br fermo.it ferrara.it fet.no fetsund.no fg.it fh.se fhs.no fhsk.se fhv.se fi.cr fi.it fie.ee film.hu fin.ec fin.in fin.tn finnoy.no firenze.it firm.ht firm.in firm.nf firm.ro firm.ve fitjar.no fj.cn fjaler.no fjell.no fl.us fla.no flakstad.no flatanger.no flekkefjord.no flesberg.no flight.aero flog.br flora.no florence.it floripa.br floro.no fm.br fm.it fm.jo fm.no fnd.br foggia.it folkebibl.no folldal.no forde.no forli-cesena.it forlicesena.it forsand.no fortal.br forum.hu fosnes.no fot.br fot.ec foz.br fr.it frana.no fredrikstad.no freight.aero friuli-v-giulia.it friuli-ve-giulia.it friuli-vegiulia.it friuli-venezia-giulia.it friuli-veneziagiulia.it friuli-vgiulia.it friuliv-giulia.it friulive-giulia.it friulivegiulia.it friulivenezia-giulia.it friuliveneziagiulia.it friulivgiulia.it frogn.no froland.no from.hr frosinone.it frosta.no froya.no fst.br fuchu.hiroshima.jp fuchu.tokyo.jp fuchu.toyama.jp fudai.iwate.jp fuefuki.yamanashi.jp fuel.aero fuji.shizuoka.jp fujieda.shizuoka.jp fujiidera.osaka.jp fujikawa.shizuoka.jp fujikawa.yamanashi.jp fujikawaguchiko.yamanashi.jp fujimi.nagano.jp fujimi.saitama.jp fujimino.saitama.jp fujinomiya.shizuoka.jp fujioka.gunma.jp fujisato.akita.jp fujisawa.iwate.jp fujisawa.kanagawa.jp fujishiro.ibaraki.jp fujiyoshida.yamanashi.jp fukagawa.hokkaido.jp fukaya.saitama.jp fukuchi.fukuoka.jp fukuchiyama.kyoto.jp fukudomi.saga.jp fukui.fukui.jp fukui.jp fukumitsu.toyama.jp fukuoka.jp fukuroi.shizuoka.jp fukusaki.hyogo.jp fukushima.fukushima.jp fukushima.hokkaido.jp fukushima.jp fukuyama.hiroshima.jp funabashi.chiba.jp funagata.yamagata.jp funahashi.toyama.jp fuoisku.no fuossko.no furano.hokkaido.jp furubira.hokkaido.jp furudono.fukushima.jp furukawa.miyagi.jp fusa.no fuso.aichi.jp fussa.tokyo.jp futaba.fukushima.jp futsu.nagasaki.jp futtsu.chiba.jp fvg.it fylkesbibl.no fyresdal.no g.bg g.se g12.br ga.us gaivuotna.no gal.ec galsa.no gamagori.aichi.jp game.tw games.hu gamo.shiga.jp gamvik.no gangaviika.no gangwon.kr gaular.no gausdal.no gc.ca gd.cn ge.it geek.nz geisei.kochi.jp gen.in gen.mi.us gen.nz gen.tr genkai.saga.jp genoa.it genova.it geo.br ggf.br gialai.vn giehtavuoatna.no gielda.no gifu.gifu.jp gifu.jp gildeskal.no ginan.gifu.jp ginowan.okinawa.jp ginoza.okinawa.jp giske.no gjemnes.no gjerdrum.no gjerstad.no gjesdal.no gjovik.no gkp.pk gliding.aero glogow.pl gloppen.no gmina.pl gniezno.pl go.ci go.cr go.gov.br go.id go.it go.jp go.ke go.kr go.th go.tj go.tz go.ug gob.ar gob.bo gob.cl gob.cu gob.do gob.ec gob.es gob.gt gob.hn gob.mx gob.ni gob.pa gob.pe gob.pk gob.sv gob.ve gobo.wakayama.jp godo.gifu.jp gog.pk goiania.br gojome.akita.jp gok.pk gokase.miyazaki.jp gol.no gonohe.aomori.jp gop.pk gorizia.it gorlice.pl gos.pk gose.nara.jp gosen.niigata.jp goshiki.hyogo.jp gotemba.shizuoka.jp goto.nagasaki.jp gotsu.shimane.jp gouv.ci gouv.fr gouv.ht gouv.km gouv.ml gouv.sn gov.ac gov.ae gov.af gov.al gov.ao gov.ar gov.as gov.au gov.az gov.ba gov.bb gov.bd gov.bf gov.bh gov.bm gov.bn gov.br gov.bs gov.bt gov.bw gov.by gov.bz gov.cd gov.cl gov.cm gov.cn gov.co gov.cx gov.cy gov.cz gov.dm gov.do gov.dz gov.ec gov.ee gov.eg gov.et gov.fj gov.gd gov.ge gov.gh gov.gi gov.gn gov.gr gov.gu gov.gy gov.hk gov.ie gov.il gov.in gov.io gov.iq gov.ir gov.it gov.jo gov.kg gov.kh gov.ki gov.km gov.kn gov.kp gov.kw gov.kz gov.la gov.lb gov.lc gov.lk gov.lr gov.ls gov.lt gov.lv gov.ly gov.ma gov.me gov.mg gov.mk gov.ml gov.mn gov.mo gov.mr gov.ms gov.mu gov.mv gov.mw gov.my gov.mz gov.na gov.nc.tr gov.ng gov.nr gov.om gov.ph gov.pk gov.pl gov.pn gov.pr gov.ps gov.pt gov.pw gov.py gov.qa gov.rs gov.rw gov.sa gov.sb gov.sc gov.sd gov.sg gov.sh gov.sl gov.so gov.ss gov.sx gov.sy gov.tj gov.tl gov.tm gov.tn gov.to gov.tr gov.tt gov.tw gov.ua gov.ug gov.uk gov.vc gov.ve gov.vn gov.ws gov.ye gov.za gov.zm gov.zw government.aero govt.nz gr.it gr.jp grajewo.pl gran.no grane.no granvin.no gratangen.no greta.fr grimstad.no griw.gov.pl grondar.za grong.no grosseto.it groundhandling.aero group.aero grp.lk gru.br grue.no gs.aa.no gs.ah.no gs.bu.no gs.cn gs.fm.no gs.hl.no gs.hm.no gs.jan-mayen.no gs.mr.no gs.nl.no gs.nt.no gs.of.no gs.ol.no gs.oslo.no gs.rl.no gs.sf.no gs.st.no gs.svalbard.no gs.tm.no gs.tr.no gs.va.no gs.vf.no gsm.pl gu.us guam.gu gub.uy gujarat.in gujo.gifu.jp gulen.no gunma.jp guovdageaidnu.no gushikami.okinawa.jp gv.ao gv.at gwangju.kr gx.cn gye.ec gyeongbuk.kr gyeonggi.kr gyeongnam.kr gyokuto.kumamoto.jp gz.cn h.bg h.se ha.cn ha.no habikino.osaka.jp habmer.no haboro.hokkaido.jp hachijo.tokyo.jp hachinohe.aomori.jp hachioji.tokyo.jp hachirogata.akita.jp hadano.kanagawa.jp hadsel.no haebaru.okinawa.jp haga.tochigi.jp hagebostad.no hagi.yamaguchi.jp hagiang.vn haibara.shizuoka.jp haiduong.vn haiphong.vn hakata.fukuoka.jp hakodate.hokkaido.jp hakone.kanagawa.jp hakuba.nagano.jp hakui.ishikawa.jp hakusan.ishikawa.jp halden.no halsa.no hamada.shimane.jp hamamatsu.shizuoka.jp hamar.no hamaroy.no hamatama.saga.jp hamatonbetsu.hokkaido.jp hammarfeasta.no hammerfest.no hamura.tokyo.jp hanam.vn hanamaki.iwate.jp hanamigawa.chiba.jp hanawa.fukushima.jp handa.aichi.jp hanggliding.aero hannan.osaka.jp hanno.saitama.jp hanoi.vn hanyu.saitama.jp hapmir.no happou.akita.jp hara.nagano.jp haram.no hareid.no harima.hyogo.jp harstad.no hasama.oita.jp hasami.nagasaki.jp hashikami.aomori.jp hashima.gifu.jp hashimoto.wakayama.jp hasuda.saitama.jp hasvik.no hatinh.vn hatogaya.saitama.jp hatoyama.saitama.jp hatsukaichi.hiroshima.jp hattfjelldal.no haugesund.no haugiang.vn hayakawa.yamanashi.jp hayashima.okayama.jp hazu.aichi.jp hb.cn he.cn health.nz health.vn heguri.nara.jp hekinan.aichi.jp hemne.no hemnes.no hemsedal.no herad.no heroy.more-og-romsdal.no heroy.nordland.no hi.cn hi.us hichiso.gifu.jp hida.gifu.jp hidaka.hokkaido.jp hidaka.kochi.jp hidaka.saitama.jp hidaka.wakayama.jp higashi.fukuoka.jp higashi.fukushima.jp higashi.okinawa.jp higashiagatsuma.gunma.jp higashichichibu.saitama.jp higashihiroshima.hiroshima.jp higashiizu.shizuoka.jp higashiizumo.shimane.jp higashikagawa.kagawa.jp higashikagura.hokkaido.jp higashikawa.hokkaido.jp higashikurume.tokyo.jp higashimatsushima.miyagi.jp higashimatsuyama.saitama.jp higashimurayama.tokyo.jp higashinaruse.akita.jp higashine.yamagata.jp higashiomi.shiga.jp higashiosaka.osaka.jp higashishirakawa.gifu.jp higashisumiyoshi.osaka.jp higashitsuno.kochi.jp higashiura.aichi.jp higashiyama.kyoto.jp higashiyamato.tokyo.jp higashiyodogawa.osaka.jp higashiyoshino.nara.jp hiji.oita.jp hikari.yamaguchi.jp hikawa.shimane.jp hikimi.shimane.jp hikone.shiga.jp himeji.hyogo.jp himeshima.oita.jp himi.toyama.jp hino.tokyo.jp hino.tottori.jp hinode.tokyo.jp hinohara.tokyo.jp hioki.kagoshima.jp hirado.nagasaki.jp hiraizumi.iwate.jp hirakata.osaka.jp hiranai.aomori.jp hirara.okinawa.jp hirata.fukushima.jp hiratsuka.kanagawa.jp hiraya.nagano.jp hirogawa.wakayama.jp hirokawa.fukuoka.jp hirono.fukushima.jp hirono.iwate.jp hiroo.hokkaido.jp hirosaki.aomori.jp hiroshima.jp hisayama.fukuoka.jp hita.oita.jp hitachi.ibaraki.jp hitachinaka.ibaraki.jp hitachiomiya.ibaraki.jp hitachiota.ibaraki.jp hitra.no hizen.saga.jp hjartdal.no hjelmeland.no hk.cn hl.cn hl.no hm.no hn.cn hoabinh.vn hobol.no hof.no hofu.yamaguchi.jp hokkaido.jp hokksund.no hokuryu.hokkaido.jp hokuto.hokkaido.jp hokuto.yamanashi.jp hol.no hole.no holmestrand.no holtalen.no home.arpa homebuilt.aero honai.ehime.jp honbetsu.hokkaido.jp honefoss.no hongo.hiroshima.jp honjo.akita.jp honjo.saitama.jp honjyo.akita.jp hornindal.no horokanai.hokkaido.jp horonobe.hokkaido.jp horten.no hotel.hu hotel.lk hotel.tz hoyanger.no hoylandet.no hs.kr hue.vn huissier-justice.fr hungyen.vn hurdal.no hurum.no hvaler.no hyllestad.no hyogo.jp hyuga.miyazaki.jp i.bg i.ng i.ph i.se ia.bo ia.br ia.us ia.ve ibara.okayama.jp ibaraki.ibaraki.jp ibaraki.jp ibaraki.osaka.jp ibestad.no ibigawa.gifu.jp ibr.ec ic.gov.pl ichiba.tokushima.jp ichihara.chiba.jp ichikai.tochigi.jp ichikawa.chiba.jp ichikawa.hyogo.jp ichikawamisato.yamanashi.jp ichinohe.iwate.jp ichinomiya.aichi.jp ichinomiya.chiba.jp ichinoseki.iwate.jp id.au id.bd id.cv id.fj id.ir id.lv id.ly id.us id.vn ide.kyoto.jp idf.il idrett.no idv.hk idv.tw if.ua iglesias-carbonia.it iglesiascarbonia.it iheya.okinawa.jp iida.nagano.jp iide.yamagata.jp iijima.nagano.jp iitate.fukushima.jp iiyama.nagano.jp iizuka.fukuoka.jp iizuna.nagano.jp ikaruga.nara.jp ikata.ehime.jp ikawa.akita.jp ikeda.fukui.jp ikeda.gifu.jp ikeda.hokkaido.jp ikeda.nagano.jp ikeda.osaka.jp iki.nagasaki.jp ikoma.nara.jp ikusaka.nagano.jp il.us ilawa.pl im.it imabari.ehime.jp imakane.hokkaido.jp imari.saga.jp imb.br imizu.toyama.jp imperia.it in-addr.arpa in.ni in.rs in.th in.ua in.us ina.ibaraki.jp ina.nagano.jp ina.saitama.jp inabe.mie.jp inagawa.hyogo.jp inagi.tokyo.jp inami.toyama.jp inami.wakayama.jp inashiki.ibaraki.jp inatsuki.fukuoka.jp inawashiro.fukushima.jp inazawa.aichi.jp incheon.kr ind.br ind.gt ind.in ind.kw ind.tn inderoy.no indigena.bo industria.bo ine.kyoto.jp inf.br inf.cu inf.mk info.az info.bb info.bd info.bj info.bo info.ec info.eg info.et info.fj info.gu info.ht info.hu info.in info.ke info.ki info.la info.ls info.ml info.mv info.nf info.ni info.nr info.pl info.pr info.ro info.sd info.tn info.tr info.tt info.tz info.ve info.vn info.zm ing.pa ingatlan.hu ino.kochi.jp inst.ml insurance.aero int.ar int.az int.bo int.ci int.cv int.in int.la int.lk int.mv int.mw int.ni int.pt int.tj int.ve int.vn internet.in intl.tn inuyama.aichi.jp inzai.chiba.jp io.in io.kr io.vn ip6.arpa iris.arpa iruma.saitama.jp is.gov.pl is.it isa.kagoshima.jp isa.us isahaya.nagasaki.jp ise.mie.jp isehara.kanagawa.jp isen.kagoshima.jp isernia.it isesaki.gunma.jp ishigaki.okinawa.jp ishikari.hokkaido.jp ishikawa.fukushima.jp ishikawa.jp ishikawa.okinawa.jp ishinomaki.miyagi.jp isla.pr isshiki.aichi.jp isumi.chiba.jp it.ao it.bd it.kr itabashi.tokyo.jp itako.ibaraki.jp itakura.gunma.jp itami.hyogo.jp itano.tokushima.jp itayanagi.aomori.jp ito.shizuoka.jp itoigawa.niigata.jp itoman.okinawa.jp its.me ivano-frankivsk.ua iveland.no ivgu.no iwade.wakayama.jp iwafune.tochigi.jp iwaizumi.iwate.jp iwaki.fukushima.jp iwakuni.yamaguchi.jp iwakura.aichi.jp iwama.ibaraki.jp iwamizawa.hokkaido.jp iwanai.hokkaido.jp iwanuma.miyagi.jp iwata.shizuoka.jp iwate.iwate.jp iwate.jp iwatsuki.saitama.jp iwi.nz iyo.ehime.jp iz.hr izena.okinawa.jp izu.shizuoka.jp izumi.kagoshima.jp izumi.osaka.jp izumiotsu.osaka.jp izumisano.osaka.jp izumizaki.fukushima.jp izumo.shimane.jp izumozaki.niigata.jp izunokuni.shizuoka.jp j.bg jab.br jampa.br jan-mayen.no jaworzno.pl jdf.br jeju.kr jelenia-gora.pl jeonbuk.kr jeonnam.kr jessheim.no jevnaker.no jgora.pl jinsekikogen.hiroshima.jp jl.cn joboji.iwate.jp joetsu.niigata.jp jogasz.hu johana.toyama.jp joinville.br jolster.no jondal.no jor.br jorpeland.no joso.ibaraki.jp journal.aero journalist.aero joyo.kyoto.jp js.cn jur.pro jus.br jx.cn k.bg k.se k12.ak.us k12.al.us k12.ar.us k12.as.us k12.az.us k12.ca.us k12.co.us k12.ct.us k12.dc.us k12.ec k12.fl.us k12.ga.us k12.gu.us k12.ia.us k12.id.us k12.il k12.il.us k12.in.us k12.ks.us k12.ky.us k12.la.us k12.ma.us k12.md.us k12.me.us k12.mi.us k12.mn.us k12.mo.us k12.ms.us k12.mt.us k12.nc.us k12.ne.us k12.nh.us k12.nj.us k12.nm.us k12.nv.us k12.ny.us k12.oh.us k12.ok.us k12.or.us k12.pa.us k12.pr.us k12.sc.us k12.tn.us k12.tr k12.tx.us k12.ut.us k12.va.us k12.vi k12.vi.us k12.vt.us k12.wa.us k12.wi.us k12.wy.us kadena.okinawa.jp kadogawa.miyazaki.jp kadoma.osaka.jp kafjord.no kaga.ishikawa.jp kagami.kochi.jp kagamiishi.fukushima.jp kagamino.okayama.jp kagawa.jp kagoshima.jp kagoshima.kagoshima.jp kaho.fukuoka.jp kahoku.ishikawa.jp kahoku.yamagata.jp kai.yamanashi.jp kainan.tokushima.jp kainan.wakayama.jp kaisei.kanagawa.jp kaita.hiroshima.jp kaizuka.osaka.jp kakamigahara.gifu.jp kakegawa.shizuoka.jp kakinoki.shimane.jp kakogawa.hyogo.jp kakuda.miyagi.jp kalisz.pl kamagaya.chiba.jp kamaishi.iwate.jp kamakura.kanagawa.jp kameoka.kyoto.jp kameyama.mie.jp kami.kochi.jp kami.miyagi.jp kamiamakusa.kumamoto.jp kamifurano.hokkaido.jp kamigori.hyogo.jp kamiichi.toyama.jp kamiizumi.saitama.jp kamijima.ehime.jp kamikawa.hokkaido.jp kamikawa.hyogo.jp kamikawa.saitama.jp kamikitayama.nara.jp kamikoani.akita.jp kamimine.saga.jp kaminokawa.tochigi.jp kaminoyama.yamagata.jp kamioka.akita.jp kamisato.saitama.jp kamishihoro.hokkaido.jp kamisu.ibaraki.jp kamisunagawa.hokkaido.jp kamitonda.wakayama.jp kamitsue.oita.jp kamo.kyoto.jp kamo.niigata.jp kamoenai.hokkaido.jp kamogawa.chiba.jp kanagawa.jp kanan.osaka.jp kanazawa.ishikawa.jp kanegasaki.iwate.jp kaneyama.fukushima.jp kaneyama.yamagata.jp kani.gifu.jp kanie.aichi.jp kanmaki.nara.jp kanna.gunma.jp kannami.shizuoka.jp kanonji.kagawa.jp kanoya.kagoshima.jp kanra.gunma.jp kanuma.tochigi.jp kanzaki.saga.jp karasjohka.no karasjok.no karasuyama.tochigi.jp karatsu.saga.jp kariwa.niigata.jp kariya.aichi.jp karlsoy.no karmoy.no karpacz.pl kartuzy.pl karuizawa.nagano.jp karumai.iwate.jp kasahara.gifu.jp kasai.hyogo.jp kasama.ibaraki.jp kasamatsu.gifu.jp kasaoka.okayama.jp kashiba.nara.jp kashihara.nara.jp kashima.ibaraki.jp kashima.saga.jp kashiwa.chiba.jp kashiwara.osaka.jp kashiwazaki.niigata.jp kasuga.fukuoka.jp kasuga.hyogo.jp kasugai.aichi.jp kasukabe.saitama.jp kasumigaura.ibaraki.jp kasuya.fukuoka.jp kaszuby.pl katagami.akita.jp katano.osaka.jp katashina.gunma.jp katori.chiba.jp katowice.pl katsuragi.nara.jp katsuragi.wakayama.jp katsushika.tokyo.jp katsuura.chiba.jp katsuyama.fukui.jp kautokeino.no kawaba.gunma.jp kawachinagano.osaka.jp kawagoe.mie.jp kawagoe.saitama.jp kawaguchi.saitama.jp kawahara.tottori.jp kawai.iwate.jp kawai.nara.jp kawajima.saitama.jp kawakami.nagano.jp kawakami.nara.jp kawakita.ishikawa.jp kawamata.fukushima.jp kawaminami.miyazaki.jp kawanabe.kagoshima.jp kawanehon.shizuoka.jp kawanishi.hyogo.jp kawanishi.nara.jp kawanishi.yamagata.jp kawara.fukuoka.jp kawasaki.miyagi.jp kawatana.nagasaki.jp kawaue.gifu.jp kawazu.shizuoka.jp kayabe.hokkaido.jp kazimierz-dolny.pl kazo.saitama.jp kazuno.akita.jp keisen.fukuoka.jp kembuchi.hokkaido.jp kep.tr kepno.pl ketrzyn.pl kg.kr kh.ua khanhhoa.vn kharkiv.ua kharkov.ua kherson.ua khmelnitskiy.ua khmelnytskyi.ua kibichuo.okayama.jp kiengiang.vn kiev.ua kiho.mie.jp kihoku.ehime.jp kijo.miyazaki.jp kikonai.hokkaido.jp kikuchi.kumamoto.jp kikugawa.shizuoka.jp kimino.wakayama.jp kimitsu.chiba.jp kimobetsu.hokkaido.jp kin.okinawa.jp kinko.kagoshima.jp kinokawa.wakayama.jp kira.aichi.jp kirkenes.no kirovograd.ua kiryu.gunma.jp kisarazu.chiba.jp kishiwada.osaka.jp kiso.nagano.jp kisofukushima.nagano.jp kisosaki.mie.jp kita.kyoto.jp kita.osaka.jp kita.tokyo.jp kitaaiki.nagano.jp kitaakita.akita.jp kitadaito.okinawa.jp kitagata.gifu.jp kitagata.saga.jp kitagawa.kochi.jp kitagawa.miyazaki.jp kitahata.saga.jp kitahiroshima.hokkaido.jp kitakami.iwate.jp kitakata.fukushima.jp kitakata.miyazaki.jp kitami.hokkaido.jp kitamoto.saitama.jp kitanakagusuku.okinawa.jp kitashiobara.fukushima.jp kitaura.miyazaki.jp kitayama.wakayama.jp kiwa.mie.jp kiwi.nz kiyama.saga.jp kiyokawa.kanagawa.jp kiyosato.hokkaido.jp kiyose.tokyo.jp kiyosu.aichi.jp kizu.kyoto.jp klabu.no klepp.no klodzko.pl km.ua kmpsp.gov.pl kobayashi.miyazaki.jp kobierzyce.pl kochi.jp kochi.kochi.jp kodaira.tokyo.jp kofu.yamanashi.jp koga.fukuoka.jp koga.ibaraki.jp koganei.tokyo.jp koge.tottori.jp koka.shiga.jp kokonoe.oita.jp kokubunji.tokyo.jp kolobrzeg.pl komae.tokyo.jp komagane.nagano.jp komaki.aichi.jp komatsu.ishikawa.jp komatsushima.tokushima.jp komforb.se kommunalforbund.se kommune.no komono.mie.jp komoro.nagano.jp komvux.se konan.aichi.jp konan.shiga.jp kongsberg.no kongsvinger.no konin.pl konskowola.pl konsulat.gov.pl kontum.vn konyvelo.hu koori.fukushima.jp kop.id kopervik.no koriyama.fukushima.jp koryo.nara.jp kosai.shizuoka.jp kosaka.akita.jp kosei.shiga.jp koshigaya.saitama.jp koshimizu.hokkaido.jp koshu.yamanashi.jp kosuge.yamanashi.jp kota.aichi.jp koto.shiga.jp koto.tokyo.jp kotohira.kagawa.jp kotoura.tottori.jp kouhoku.saga.jp kounosu.saitama.jp kouyama.kagoshima.jp kouzushima.tokyo.jp koya.wakayama.jp koza.wakayama.jp kozagawa.wakayama.jp kozaki.chiba.jp kppsp.gov.pl kr.it kr.ua kraanghke.no kragero.no kristiansand.no kristiansund.no krodsherad.no krokstadelva.no kropyvnytskyi.ua krym.ua ks.ua ks.us kuchinotsu.nagasaki.jp kudamatsu.yamaguchi.jp kudoyama.wakayama.jp kui.hiroshima.jp kuji.iwate.jp kuju.oita.jp kujukuri.chiba.jp kuki.saitama.jp kumagaya.saitama.jp kumakogen.ehime.jp kumamoto.jp kumamoto.kumamoto.jp kumano.hiroshima.jp kumano.mie.jp kumatori.osaka.jp kumejima.okinawa.jp kumenan.okayama.jp kumiyama.kyoto.jp kunigami.okinawa.jp kunimi.fukushima.jp kunisaki.oita.jp kunitachi.tokyo.jp kunitomi.miyazaki.jp kunneppu.hokkaido.jp kunohe.iwate.jp kurashiki.okayama.jp kurate.fukuoka.jp kure.hiroshima.jp kuriyama.hokkaido.jp kurobe.toyama.jp kurogi.fukuoka.jp kuroishi.aomori.jp kuroiso.tochigi.jp kuromatsunai.hokkaido.jp kurotaki.nara.jp kurume.fukuoka.jp kusatsu.gunma.jp kusatsu.shiga.jp kushima.miyazaki.jp kushimoto.wakayama.jp kushiro.hokkaido.jp kusu.oita.jp kutchan.hokkaido.jp kutno.pl kuwana.mie.jp kuzumaki.iwate.jp kv.ua kvafjord.no kvalsund.no kvam.no kvanangen.no kvinesdal.no kvinnherad.no kviteseid.no kvitsoy.no kwp.gov.pl kwpsp.gov.pl ky.us kyiv.ua kyonan.chiba.jp kyotamba.kyoto.jp kyotanabe.kyoto.jp kyotango.kyoto.jp kyoto.jp kyowa.akita.jp kyowa.hokkaido.jp kyuragi.saga.jp l.bg l.se la-spezia.it la.us laakesvuemie.no lahppi.no laichau.vn lakas.hu lamdong.vn lanbib.se langevag.no langson.vn laocai.vn lapy.pl laquila.it lardal.no larvik.no laspezia.it lat.ec latina.it lavagis.no lavangen.no law.pro law.za laz.it lazio.it lc.it le.it leangaviika.no leasing.aero lebesby.no lebork.pl lecce.it lecco.it leg.br legnica.pl leikanger.no leilao.br leirfjord.no leirvik.no leka.no leksvik.no lel.br lenvik.no lerdal.no lesja.no levanger.no lezajsk.pl lg.jp lg.ua li.it lib.ak.us lib.al.us lib.ar.us lib.as.us lib.az.us lib.ca.us lib.co.us lib.ct.us lib.dc.us lib.ee lib.fl.us lib.ga.us lib.gu.us lib.hi.us lib.ia.us lib.id.us lib.il.us lib.in.us lib.ks.us lib.ky.us lib.la.us lib.ma.us lib.md.us lib.me.us lib.mi.us lib.mn.us lib.mo.us lib.mt.us lib.nc.us lib.ne.us lib.nh.us lib.nj.us lib.nm.us lib.nv.us lib.ny.us lib.oh.us lib.ok.us lib.or.us lib.pa.us lib.pr.us lib.ri.us lib.sc.us lib.sd.us lib.tn.us lib.tx.us lib.ut.us lib.va.us lib.vi.us lib.vt.us lib.wa.us lib.wi.us lib.wy.us lier.no lierne.no lig.it liguria.it lillehammer.no lillesand.no limanowa.pl lindas.no lindesnes.no livorno.it llc.ge ln.cn lo.it loabat.no lodi.it lodingen.no log.br logistics.aero loisirs.bj loj.ec lom.it lom.no lombardia.it lombardy.it lomza.pl londrina.br longan.vn loppa.no lorenskog.no loten.no lowicz.pl lt.it lt.ua ltd.co.im ltd.cy ltd.gi ltd.lk ltd.uk lu.it lubin.pl lucania.it lucca.it lugansk.ua luhansk.ua lukow.pl lund.no lunner.no luroy.no luster.no lutsk.ua lv.ua lviv.ua lyngdal.no lyngen.no m.bg m.se ma.gov.br ma.us macapa.br maceio.br macerata.it machida.tokyo.jp maebashi.gunma.jp magazine.aero maibara.shiga.jp mail.pl maintenance.aero maizuru.kyoto.jp makinohara.shizuoka.jp makurazaki.kagoshima.jp malatvuopmi.no malbork.pl malopolska.pl malselv.no malvik.no mamurogawa.yamagata.jp manaus.br mandal.no maniwa.okayama.jp manno.kagawa.jp mantova.it maori.nz mar.it marche.it maringa.br marker.no marketplace.aero marnardal.no marugame.kagawa.jp marumori.miyagi.jp masaki.ehime.jp masfjorden.no mashike.hokkaido.jp mashiki.kumamoto.jp mashiko.tochigi.jp masoy.no massa-carrara.it massacarrara.it masuda.shimane.jp mat.br matera.it matsubara.osaka.jp matsubushi.saitama.jp matsuda.kanagawa.jp matsudo.chiba.jp matsue.shimane.jp matsukawa.nagano.jp matsumae.hokkaido.jp matsumoto.kagoshima.jp matsumoto.nagano.jp matsuno.ehime.jp matsusaka.mie.jp matsushige.tokushima.jp matsushima.miyagi.jp matsuura.nagasaki.jp matsuyama.ehime.jp matsuzaki.shizuoka.jp matta-varjjat.no mazowsze.pl mazury.pl mb.ca mb.it mc.it md.us me.bw me.eg me.in me.it me.ke me.kr me.so me.ss me.tz me.uk me.us med.br med.ec med.ee med.ht med.ly med.om med.pa med.pro med.sa med.sd medecin.km media.aero media.hu media.pl medicina.bo medio-campidano.it mediocampidano.it meguro.tokyo.jp meiwa.gunma.jp meiwa.mie.jp meland.no meldal.no melhus.no meloy.no meraker.no messina.it mg.gov.br mi.it mi.th mi.us miasa.nagano.jp miasta.pl mibu.tochigi.jp microlight.aero midori.chiba.jp midori.gunma.jp midsund.no midtre-gauldal.no mie.jp mielec.pl mielno.pl mifune.kumamoto.jp mihama.aichi.jp mihama.chiba.jp mihama.fukui.jp mihama.mie.jp mihama.wakayama.jp mihara.hiroshima.jp mihara.kochi.jp miharu.fukushima.jp miho.ibaraki.jp mikasa.hokkaido.jp mikawa.yamagata.jp miki.hyogo.jp mil.ac mil.ae mil.al mil.ar mil.az mil.ba mil.bd mil.bo mil.br mil.by mil.cl mil.cn mil.co mil.cy mil.do mil.ec mil.eg mil.fj mil.gh mil.gt mil.hn mil.id mil.in mil.io mil.iq mil.jo mil.kg mil.km mil.kr mil.kz mil.lv mil.mg mil.mv mil.my mil.mz mil.ng mil.ni mil.no mil.nz mil.pe mil.ph mil.pl mil.py mil.qa mil.rw mil.sh mil.st mil.sy mil.tj mil.tm mil.to mil.tr mil.tt mil.tw mil.tz mil.ug mil.uy mil.vc mil.ve mil.ye mil.za mil.zm mil.zw milan.it milano.it mima.tokushima.jp mimata.miyazaki.jp minakami.gunma.jp minamata.kumamoto.jp minami-alps.yamanashi.jp minami.fukuoka.jp minami.kyoto.jp minami.tokushima.jp minamiaiki.nagano.jp minamiashigara.kanagawa.jp minamiawaji.hyogo.jp minamiboso.chiba.jp minamidaito.okinawa.jp minamiechizen.fukui.jp minamifurano.hokkaido.jp minamiise.mie.jp minamiizu.shizuoka.jp minamimaki.nagano.jp minamiminowa.nagano.jp minamioguni.kumamoto.jp minamisanriku.miyagi.jp minamitane.kagoshima.jp minamiuonuma.niigata.jp minamiyamashiro.kyoto.jp minano.saitama.jp minato.osaka.jp minato.tokyo.jp mincom.tn mino.gifu.jp minobu.yamanashi.jp minoh.osaka.jp minokamo.gifu.jp minowa.nagano.jp misaki.okayama.jp misaki.osaka.jp misasa.tottori.jp misato.akita.jp misato.miyagi.jp misato.saitama.jp misato.shimane.jp misato.wakayama.jp misawa.aomori.jp mishima.fukushima.jp mishima.shizuoka.jp misugi.mie.jp mitaka.tokyo.jp mitake.gifu.jp mitane.akita.jp mito.ibaraki.jp mitou.yamaguchi.jp mitoyo.kagawa.jp mitsue.nara.jp mitsuke.niigata.jp miura.kanagawa.jp miyada.nagano.jp miyagi.jp miyake.nara.jp miyako.fukuoka.jp miyako.iwate.jp miyakonojo.miyazaki.jp miyama.fukuoka.jp miyama.mie.jp miyashiro.saitama.jp miyawaka.fukuoka.jp miyazaki.jp miyazaki.miyazaki.jp miyazu.kyoto.jp miyoshi.aichi.jp miyoshi.hiroshima.jp miyoshi.saitama.jp miyoshi.tokushima.jp miyota.nagano.jp mizuho.tokyo.jp mizumaki.fukuoka.jp mizunami.gifu.jp mizusawa.iwate.jp mjondalen.no mk.ua mktg.ec mn.it mn.us mo-i-rana.no mo.cn mo.it mo.us moareke.no mobara.chiba.jp mobi.gp mobi.ke mobi.ng mobi.tz mochizuki.nagano.jp mod.gi modalen.no modelling.aero modena.it modum.no moka.tochigi.jp mol.it molde.no molise.it mombetsu.hokkaido.jp mon.ec money.bj monza-brianza.it monza-e-della-brianza.it monza.it monzabrianza.it monzaebrianza.it monzaedellabrianza.it morena.br moriguchi.osaka.jp morimachi.shizuoka.jp morioka.iwate.jp moriya.ibaraki.jp moriyama.shiga.jp moriyoshi.akita.jp morotsuka.miyazaki.jp moroyama.saitama.jp moseushi.hokkaido.jp mosjoen.no moskenes.no moss.no motegi.tochigi.jp motobu.okinawa.jp motosu.gifu.jp motoyama.kochi.jp movimiento.bo mp.br mr.no mragowo.pl ms.gov.br ms.it ms.kr ms.us mt.gov.br mt.it mt.us mugi.tokushima.jp muika.niigata.jp mukawa.hokkaido.jp muko.kyoto.jp munakata.fukuoka.jp muni.il muosat.no mup.gov.pl murakami.niigata.jp murata.miyagi.jp murayama.yamagata.jp muroran.hokkaido.jp muroto.kochi.jp mus.br mus.mi.us musashimurayama.tokyo.jp musashino.tokyo.jp museum.mv museum.no museum.om musica.ar musica.bo mutsu.aomori.jp mutsuzawa.chiba.jp mutual.ar mw.gov.pl my.id mykolaiv.ua myoko.niigata.jp n.bg n.se na.it naamesjevuemie.no nabari.mie.jp nachikatsuura.wakayama.jp nagahama.shiga.jp nagai.yamagata.jp nagano.jp nagano.nagano.jp naganohara.gunma.jp nagaoka.niigata.jp nagaokakyo.kyoto.jp nagara.chiba.jp nagareyama.chiba.jp nagasaki.jp nagasaki.nagasaki.jp nagasu.kumamoto.jp nagato.yamaguchi.jp nagatoro.saitama.jp nagawa.nagano.jp nagi.okayama.jp nagiso.nagano.jp nago.okinawa.jp naha.okinawa.jp nahari.kochi.jp naie.hokkaido.jp naka.hiroshima.jp naka.ibaraki.jp nakadomari.aomori.jp nakagawa.fukuoka.jp nakagawa.hokkaido.jp nakagawa.nagano.jp nakagawa.tokushima.jp nakagusuku.okinawa.jp nakagyo.kyoto.jp nakai.kanagawa.jp nakama.fukuoka.jp nakamichi.yamanashi.jp nakamura.kochi.jp nakaniikawa.toyama.jp nakano.nagano.jp nakano.tokyo.jp nakanojo.gunma.jp nakanoto.ishikawa.jp nakasatsunai.hokkaido.jp nakatane.kagoshima.jp nakatombetsu.hokkaido.jp nakatsugawa.gifu.jp nakayama.yamagata.jp nakijin.okinawa.jp naklo.pl namdalseid.no namdinh.vn name.az name.eg name.et name.fj name.hr name.mk name.mv name.my name.ng name.pr name.qa name.tj name.tr name.tt name.vn namegata.ibaraki.jp namegawa.saitama.jp namerikawa.toyama.jp namie.fukushima.jp namikata.ehime.jp namsos.no namsskogan.no nanae.hokkaido.jp nanao.ishikawa.jp nanbu.tottori.jp nanbu.yamanashi.jp nango.fukushima.jp nanjo.okinawa.jp nankoku.kochi.jp nanmoku.gunma.jp nannestad.no nanporo.hokkaido.jp nantan.kyoto.jp nanto.toyama.jp nanyo.yamagata.jp naoshima.kagawa.jp naples.it napoli.it nara.jp nara.nara.jp narashino.chiba.jp narita.chiba.jp naroy.no narusawa.yamanashi.jp naruto.tokushima.jp narviika.no narvik.no nasu.tochigi.jp nasushiobara.tochigi.jp nat.cu nat.tn natal.br natori.miyagi.jp natural.bo naturbruksgymn.se naustdal.no navigation.aero navuotna.no nayoro.hokkaido.jp nb.ca nc.tr nc.us nd.us ne.jp ne.ke ne.kr ne.tz ne.ug ne.us nedre-eiker.no nemuro.hokkaido.jp nerima.tokyo.jp nes.akershus.no nes.buskerud.no nesna.no nesodden.no nesoddtangen.no nesseby.no nesset.no net.ac net.ae net.af net.ag net.ai net.al net.am net.ar net.au net.az net.ba net.bb net.bd net.bh net.bj net.bm net.bn net.bo net.br net.bs net.bt net.bw net.bz net.ci net.cm net.cn net.co net.cu net.cv net.cw net.cy net.dm net.do net.dz net.ec net.eg net.et net.fj net.fm net.ge net.gg net.gh net.gl net.gn net.gp net.gr net.gt net.gu net.gy net.hk net.hn net.ht net.id net.il net.im net.in net.io net.iq net.ir net.je net.jo net.kg net.kh net.ki net.kn net.kw net.ky net.kz net.la net.lb net.lc net.lk net.lr net.ls net.lv net.ly net.ma net.me net.mk net.ml net.mo net.ms net.mt net.mu net.mv net.mw net.mx net.my net.mz net.na net.nf net.ng net.ni net.nr net.nz net.om net.pa net.pe net.ph net.pk net.pl net.pn net.pr net.ps net.pt net.py net.qa net.rw net.sa net.sb net.sc net.sd net.sg net.sh net.sl net.so net.ss net.st net.sy net.th net.tj net.tm net.tn net.to net.tr net.tt net.tw net.ua net.uk net.uy net.uz net.vc net.ve net.vi net.vn net.vu net.ws net.ye net.za net.zm news.hu neyagawa.osaka.jp nf.ca nghean.vn ngo.lk ngo.ph ngo.za nh.us nhs.uk nic.in nic.tj nic.za nichinan.miyazaki.jp nichinan.tottori.jp nieruchomosci.pl niigata.jp niigata.niigata.jp niihama.ehime.jp niikappu.hokkaido.jp niimi.okayama.jp niiza.saitama.jp nikaho.akita.jp niki.hokkaido.jp nikko.tochigi.jp nikolaev.ua ninhbinh.vn ninhthuan.vn ninohe.iwate.jp ninomiya.kanagawa.jp nirasaki.yamanashi.jp nis.za nishi.fukuoka.jp nishi.osaka.jp nishiaizu.fukushima.jp nishiarita.saga.jp nishiawakura.okayama.jp nishiazai.shiga.jp nishigo.fukushima.jp nishihara.kumamoto.jp nishihara.okinawa.jp nishiizu.shizuoka.jp nishikata.tochigi.jp nishikatsura.yamanashi.jp nishikawa.yamagata.jp nishimera.miyazaki.jp nishinomiya.hyogo.jp nishinoomote.kagoshima.jp nishinoshima.shimane.jp nishio.aichi.jp nishiokoppe.hokkaido.jp nishitosa.kochi.jp nishiwaki.hyogo.jp nissedal.no nisshin.aichi.jp niteroi.br nittedal.no niyodogawa.kochi.jp nj.us nl.ca nl.no nm.cn nm.us no.it nobeoka.miyazaki.jp noboribetsu.hokkaido.jp noda.chiba.jp noda.iwate.jp nogata.fukuoka.jp nogi.tochigi.jp noheji.aomori.jp nom.ag nom.co nom.es nom.fr nom.io nom.km nom.mg nom.nc nom.ni nom.pa nom.pe nom.pl nom.ro nom.tm nom.ve nom.za nombre.bo nome.cv nome.pt nomi.ishikawa.jp nonoichi.ishikawa.jp nord-aurdal.no nord-fron.no nord-odal.no norddal.no nordkapp.no nordre-land.no nordreisa.no nore-og-uvdal.no nose.osaka.jp nosegawa.nara.jp noshiro.akita.jp not.br notaires.km noticias.bo noto.ishikawa.jp notodden.no notogawa.shiga.jp notteroy.no novara.it nowaruda.pl nozawaonsen.nagano.jp ns.ca nsn.us nsw.au nsw.edu.au nt.au nt.ca nt.edu.au nt.no nt.ro ntr.br ntr.ec nu.ca nu.it numata.gunma.jp numata.hokkaido.jp numazu.shizuoka.jp nuoro.it nv.us nx.cn ny.us nysa.pl nyuzen.toyama.jp o.bg o.se oamishirasato.chiba.jp oarai.ibaraki.jp obama.fukui.jp obama.nagasaki.jp obanazawa.yamagata.jp obihiro.hokkaido.jp obira.hokkaido.jp obu.aichi.jp obuse.nagano.jp ochi.kochi.jp od.ua odate.akita.jp odawara.kanagawa.jp odda.no odesa.ua odessa.ua odo.br odont.ec oe.yamagata.jp of.by of.no off.ai ofunato.iwate.jp og.ao og.it oga.akita.jp ogaki.gifu.jp ogano.saitama.jp ogasawara.tokyo.jp ogata.akita.jp ogawa.ibaraki.jp ogawa.nagano.jp ogawa.saitama.jp ogawara.miyagi.jp ogi.saga.jp ogimi.okinawa.jp ogliastra.it ogori.fukuoka.jp ogose.saitama.jp oguchi.aichi.jp oguni.kumamoto.jp oguni.yamagata.jp oh.us oharu.aichi.jp ohda.shimane.jp ohi.fukui.jp ohira.miyagi.jp ohira.tochigi.jp ohkura.yamagata.jp ohtawara.tochigi.jp oi.kanagawa.jp oia.gov.pl oirase.aomori.jp oirm.gov.pl oishida.yamagata.jp oiso.kanagawa.jp oita.jp oita.oita.jp oizumi.gunma.jp oji.nara.jp ojiya.niigata.jp ok.us okagaki.fukuoka.jp okawa.fukuoka.jp okawa.kochi.jp okaya.nagano.jp okayama.jp okayama.okayama.jp okazaki.aichi.jp oke.gov.pl okegawa.saitama.jp oketo.hokkaido.jp oki.fukuoka.jp okinawa.jp okinawa.okinawa.jp okinoshima.shimane.jp okoppe.hokkaido.jp oksnes.no okuizumo.shimane.jp okuma.fukushima.jp okutama.tokyo.jp ol.no olawa.pl olbia-tempio.it olbiatempio.it olecko.pl olkusz.pl olsztyn.pl omachi.nagano.jp omachi.saga.jp omaezaki.shizuoka.jp omasvuotna.no ome.tokyo.jp omi.nagano.jp omi.niigata.jp omigawa.chiba.jp omihachiman.shiga.jp omitama.ibaraki.jp omiya.saitama.jp omotego.fukushima.jp omura.nagasaki.jp omuta.fukuoka.jp on.ca on.vn onagawa.miyagi.jp ong.br onga.fukuoka.jp onjuku.chiba.jp online.ge onna.okinawa.jp ono.fukui.jp ono.fukushima.jp ono.hyogo.jp onojo.fukuoka.jp onomichi.hiroshima.jp ookuwa.nagano.jp ooshika.nagano.jp oow.gov.pl opoczno.pl opole.pl oppdal.no oppegard.no or.at or.bi or.ci or.cr or.id or.it or.jp or.ke or.kr or.mu or.th or.tz or.ug or.us ora.gunma.jp org.ac org.ae org.af org.ag org.ai org.al org.am org.ao org.ar org.au org.az org.ba org.bb org.bd org.bh org.bi org.bj org.bm org.bn org.bo org.br org.bs org.bt org.bw org.bz org.ci org.cn org.co org.cu org.cv org.cw org.cy org.dm org.do org.dz org.ec org.ee org.eg org.es org.et org.fj org.fm org.ge org.gg org.gh org.gi org.gl org.gn org.gp org.gr org.gt org.gu org.gy org.hk org.hn org.ht org.hu org.il org.im org.in org.io org.iq org.ir org.je org.jo org.kg org.kh org.ki org.km org.kn org.kp org.kw org.ky org.kz org.la org.lb org.lc org.lk org.lr org.ls org.lv org.ly org.ma org.me org.mg org.mk org.ml org.mn org.mo org.ms org.mt org.mu org.mv org.mw org.mx org.my org.mz org.na org.ng org.ni org.nr org.nz org.om org.pa org.pe org.pf org.ph org.pk org.pl org.pn org.pr org.ps org.pt org.py org.qa org.ro org.rs org.rw org.sa org.sb org.sc org.sd org.se org.sg org.sh org.sk org.sl org.sn org.so org.ss org.st org.sv org.sy org.sz org.tj org.tm org.tn org.to org.tr org.tt org.tw org.ua org.ug org.uk org.uy org.uz org.vc org.ve org.vi org.vn org.vu org.ws org.ye org.za org.zm org.zw oristano.it orkanger.no orkdal.no orland.no orskog.no orsta.no os.hedmark.no os.hordaland.no osaka.jp osakasayama.osaka.jp osaki.miyagi.jp osakikamijima.hiroshima.jp osasco.br oschr.gov.pl osen.no oseto.nagasaki.jp oshima.tokyo.jp oshima.yamaguchi.jp oshino.yamanashi.jp oshu.iwate.jp oslo.no osoyro.no osteroy.no ostre-toten.no ostroda.pl ostroleka.pl ostrowiec.pl ostrowwlkp.pl ot.it ota.gunma.jp ota.tokyo.jp otake.hiroshima.jp otaki.chiba.jp otaki.nagano.jp otaki.saitama.jp otama.fukushima.jp otari.nagano.jp otaru.hokkaido.jp ote.bj other.nf oto.fukuoka.jp otobe.hokkaido.jp otofuke.hokkaido.jp otoineppu.hokkaido.jp otoyo.kochi.jp otsu.shiga.jp otsuchi.iwate.jp otsuki.kochi.jp otsuki.yamanashi.jp ouchi.saga.jp ouda.nara.jp oum.gov.pl oumu.hokkaido.jp overhalla.no ovre-eiker.no owani.aomori.jp owariasahi.aichi.jp oyabe.toyama.jp oyama.tochigi.jp oyamazaki.kyoto.jp oyer.no oygarden.no oyodo.nara.jp oystre-slidre.no oz.au ozora.hokkaido.jp ozu.ehime.jp ozu.kumamoto.jp p.bg p.se pa.gov.br pa.gov.pl pa.it pa.us padova.it padua.it palermo.it palmas.br parachuting.aero paragliding.aero parliament.nz parma.it paroch.k12.ma.us parti.se passenger-association.aero patria.bo pavia.it pb.ao pb.gov.br pc.it pc.pl pd.it pe.ca pe.gov.br pe.it pe.kr per.jo per.la per.nf perso.ht perso.tn perugia.it pesaro-urbino.it pesarourbino.it pescara.it pg.in pg.it pharmaciens.km phd.jo phutho.vn phuyen.vn pi.gov.br pi.it piacenza.it piedmont.it piemonte.it pila.pl pilot.aero pinb.gov.pl pippu.hokkaido.jp pisa.it pistoia.it pisz.pl piw.gov.pl pl.ua plc.co.im plc.ly plc.uk plo.ps plurinacional.bo pmn.it pn.it po.gov.pl po.it poa.br podhale.pl podlasie.pl pol.dz pol.ht pol.tr police.uk politica.bo polkowice.pl poltava.ua pomorskie.pl pomorze.pl ponpes.id pordenone.it porsanger.no porsangu.no porsgrunn.no post.in potenza.it powiat.pl pp.az pp.se ppg.br pr.gov.br pr.gov.pl pr.it pr.ml pr.us prato.it prd.fr prd.km prd.mg press.aero press.cy press.ma press.se presse.km presse.ml pri.ee principe.st priv.hu priv.me priv.no priv.pl pro.az pro.br pro.cy pro.ec pro.fj pro.ht pro.in pro.mv pro.om pro.pr pro.tt pro.vn prochowice.pl production.aero prof.ec prof.pr profesional.bo pruszkow.pl przeworsk.pl psc.br psi.br psic.ec psiq.ec psp.gov.pl psse.gov.pl pt.it pu.it pub.ec pub.sa publ.cv publ.pt pueblo.bo pug.it puglia.it pulawy.pl pup.gov.pl pv.it pvh.br pvt.ge pvt.k12.ma.us pz.it q.bg qc.ca qh.cn qld.au qld.edu.au qld.gov.au qsl.br quangbinh.vn quangnam.vn quangngai.vn quangninh.vn quangtri.vn r.bg r.se ra.it rade.no radio.br radom.pl radoy.no ragusa.it rahkkeravju.no raholt.no raisa.no rakkestad.no ralingen.no rana.no randaberg.no rankoshi.hokkaido.jp ranzan.saitama.jp rar.ve rauma.no ravenna.it rawa-maz.pl rc.it re.it re.kr re.no realestate.pl rebun.hokkaido.jp rec.br rec.nf rec.ro rec.ve recht.pro recife.br recreation.aero red.sv reggio-calabria.it reggio-emilia.it reggiocalabria.it reggioemilia.it reklam.hu rel.ht rel.pl rendalen.no rennebu.no rennesoy.no rep.br rep.kp repbody.aero res.aero res.in research.aero restaurant.bj resto.bj revista.bo rg.it ri.it ri.us ribeirao.br rieti.it rifu.miyagi.jp riik.ee rikubetsu.hokkaido.jp rikuzentakata.iwate.jp rimini.it rindal.no ringebu.no ringerike.no ringsaker.no rio.br rio.ec riobranco.br riopreto.br rishiri.hokkaido.jp rishirifuji.hokkaido.jp risor.no rissa.no ritto.shiga.jp rivne.ua rj.gov.br rl.no rm.it rn.gov.br rn.it ro.gov.br ro.it roan.no rodoy.no rokunohe.aomori.jp rollag.no roma.it rome.it romsa.no romskog.no roros.no rost.no rotorcraft.aero rovigo.it rovno.ua royken.no royrvik.no rr.gov.br rrpp.ec rs.gov.br ruovat.no rv.ua rybnik.pl rygge.no ryokami.saitama.jp ryugasaki.ibaraki.jp ryuoh.shiga.jp rzeszow.pl rzgw.gov.pl s.bg s.se sa.au sa.cr sa.edu.au sa.gov.au sa.gov.pl sa.it sabae.fukui.jp sado.niigata.jp safety.aero saga.jp saga.saga.jp sagae.yamagata.jp sagamihara.kanagawa.jp saigawa.fukuoka.jp saijo.ehime.jp saikai.nagasaki.jp saiki.oita.jp saitama.jp saitama.saitama.jp saito.miyazaki.jp saka.hiroshima.jp sakado.saitama.jp sakae.chiba.jp sakae.nagano.jp sakahogi.gifu.jp sakai.fukui.jp sakai.ibaraki.jp sakai.osaka.jp sakaiminato.tottori.jp sakaki.nagano.jp sakata.yamagata.jp sakawa.kochi.jp sakegawa.yamagata.jp saku.nagano.jp sakuho.nagano.jp sakura.chiba.jp sakura.tochigi.jp sakuragawa.ibaraki.jp sakurai.nara.jp sakyo.kyoto.jp sal.ec salangen.no salat.no salerno.it saltdal.no salud.bo salvador.br samegawa.fukushima.jp samnanger.no sampa.br samukawa.kanagawa.jp sanagochi.tokushima.jp sanda.hyogo.jp sande.more-og-romsdal.no sande.vestfold.no sande.xn--mre-og-romsdal-qqb.no sandefjord.no sandnes.no sandnessjoen.no sandoy.no sango.nara.jp sanjo.niigata.jp sannan.hyogo.jp sannohe.aomori.jp sano.tochigi.jp sanok.pl santamaria.br santoandre.br sanuki.kagawa.jp saobernardo.br saogonca.br saotome.st sar.it sardegna.it sardinia.it saroma.hokkaido.jp sarpsborg.no sarufutsu.hokkaido.jp sasaguri.fukuoka.jp sasayama.hyogo.jp sasebo.nagasaki.jp sassari.it satosho.okayama.jp satsumasendai.kagoshima.jp satte.saitama.jp sauda.no sauherad.no savona.it sayama.osaka.jp sayama.saitama.jp sayo.hyogo.jp sb.ua sc.cn sc.gov.br sc.ke sc.kr sc.ls sc.tz sc.ug sc.us sch.ae sch.bd sch.id sch.ir sch.jo sch.lk sch.ly sch.ng sch.qa sch.sa sch.ss sch.zm school.ge school.in school.nz school.za sci.eg scientist.aero sd.cn sd.us sdn.gov.pl se.gov.br sebastopol.ua sec.ps seg.ar seg.br seihi.nagasaki.jp seika.kyoto.jp seiro.niigata.jp seirou.niigata.jp seiyo.ehime.jp sejny.pl seki.gifu.jp sekigahara.gifu.jp sekikawa.niigata.jp sel.no selbu.no selje.no seljord.no semboku.akita.jp semine.miyagi.jp senasa.ar sennan.osaka.jp seoul.kr sera.hiroshima.jp seranishi.hiroshima.jp services.aero setagaya.tokyo.jp seto.aichi.jp setouchi.okayama.jp settsu.osaka.jp sevastopol.ua sex.hu sex.pl sf.no sh.cn shakotan.hokkaido.jp shari.hokkaido.jp shibata.miyagi.jp shibata.niigata.jp shibecha.hokkaido.jp shibetsu.hokkaido.jp shibukawa.gunma.jp shibuya.tokyo.jp shichikashuku.miyagi.jp shichinohe.aomori.jp shiga.jp shiiba.miyazaki.jp shijonawate.osaka.jp shika.ishikawa.jp shikabe.hokkaido.jp shikama.miyagi.jp shikaoi.hokkaido.jp shikatsu.aichi.jp shiki.saitama.jp shikokuchuo.ehime.jp shima.mie.jp shimabara.nagasaki.jp shimada.shizuoka.jp shimamaki.hokkaido.jp shimamoto.osaka.jp shimane.jp shimane.shimane.jp shimizu.hokkaido.jp shimizu.shizuoka.jp shimoda.shizuoka.jp shimodate.ibaraki.jp shimofusa.chiba.jp shimogo.fukushima.jp shimoichi.nara.jp shimoji.okinawa.jp shimokawa.hokkaido.jp shimokitayama.nara.jp shimonita.gunma.jp shimonoseki.yamaguchi.jp shimosuwa.nagano.jp shimotsuke.tochigi.jp shimotsuma.ibaraki.jp shinagawa.tokyo.jp shinanomachi.nagano.jp shingo.aomori.jp shingu.fukuoka.jp shingu.hyogo.jp shingu.wakayama.jp shinichi.hiroshima.jp shinjo.nara.jp shinjo.okayama.jp shinjo.yamagata.jp shinjuku.tokyo.jp shinkamigoto.nagasaki.jp shinonsen.hyogo.jp shinshinotsu.hokkaido.jp shinshiro.aichi.jp shinto.gunma.jp shintoku.hokkaido.jp shintomi.miyazaki.jp shinyoshitomi.fukuoka.jp shiogama.miyagi.jp shiojiri.nagano.jp shioya.tochigi.jp shirahama.wakayama.jp shirakawa.fukushima.jp shirakawa.gifu.jp shirako.chiba.jp shiranuka.hokkaido.jp shiraoi.hokkaido.jp shiraoka.saitama.jp shirataka.yamagata.jp shiriuchi.hokkaido.jp shiroi.chiba.jp shiroishi.miyagi.jp shiroishi.saga.jp shirosato.ibaraki.jp shishikui.tokushima.jp shiso.hyogo.jp shisui.chiba.jp shitara.aichi.jp shiwa.iwate.jp shizukuishi.iwate.jp shizuoka.jp shizuoka.shizuoka.jp shobara.hiroshima.jp shonai.fukuoka.jp shonai.yamagata.jp shoo.okayama.jp shop.bw shop.ht shop.hu shop.pl show.aero showa.fukushima.jp showa.gunma.jp showa.yamanashi.jp shunan.yamaguchi.jp si.it sic.it sicilia.it sicily.it siellak.no siena.it sigdal.no siljan.no siracusa.it sirdal.no sjc.br sk.ca skanit.no skanland.no skaun.no skedsmo.no skedsmokorset.no ski.no skien.no skierva.no skiptvet.no skjak.no skjervoy.no sklep.pl sko.gov.pl skoczow.pl skodje.no skydiving.aero slask.pl slattum.no sld.do sld.pa slg.br slupsk.pl slz.br sm.ua smola.no sn.cn snaase.no snasa.no snillfjord.no snoasa.no so.gov.pl so.it sobetsu.hokkaido.jp soc.dz soc.lk social.br soctrang.vn sodegaura.chiba.jp soeda.fukuoka.jp software.aero sogndal.no sogne.no soja.okayama.jp soka.saitama.jp sokndal.no sola.no solund.no soma.fukushima.jp somna.no sondre-land.no sondrio.it songdalen.no soni.nara.jp sonla.vn soo.kagoshima.jp sor-aurdal.no sor-fron.no sor-odal.no sor-varanger.no sorfold.no sorocaba.br sorreisa.no sortland.no sorum.no sos.pl sosa.chiba.jp sosnowiec.pl sowa.ibaraki.jp sp.gov.br sp.it spjelkavik.no sport.eg sport.hu spydeberg.no sr.gov.pl sr.it srv.br ss.it st.no stalowa-wola.pl stange.no starachowice.pl stargard.pl starostwo.gov.pl stat.no stathelle.no stavanger.no stavern.no steigen.no steinkjer.no sth.ac.at stjordal.no stjordalshalsen.no stokke.no stor-elvdal.no stord.no stordal.no store.bb store.nf store.ro store.st store.ve storfjord.no strand.no stranda.no stryn.no student.aero su.it sud-sardegna.it sudsardegna.it sue.fukuoka.jp suedtirol.it suginami.tokyo.jp sugito.saitama.jp suifu.ibaraki.jp suita.osaka.jp sukagawa.fukushima.jp sukumo.kochi.jp sula.no suldal.no suli.hu sumida.tokyo.jp sumita.iwate.jp sumoto.hyogo.jp sumoto.kumamoto.jp sumy.ua sunagawa.hokkaido.jp sund.no sunndal.no suohkan.no surnadal.no susaki.kochi.jp susono.shizuoka.jp suwa.nagano.jp suwalki.pl suzaka.nagano.jp suzu.ishikawa.jp suzuka.mie.jp sv.it svalbard.no sveio.no svelvik.no swidnica.pl swiebodzin.pl swinoujscie.pl sx.cn sykkylven.no szczecin.pl szczytno.pl szex.hu szkola.pl t.bg t.se ta.it taa.it tabayama.yamanashi.jp tabuse.yamaguchi.jp tachiarai.fukuoka.jp tachikawa.tokyo.jp tadaoka.osaka.jp tado.mie.jp tadotsu.kagawa.jp tagajo.miyagi.jp tagami.niigata.jp tagawa.fukuoka.jp tahara.aichi.jp taiji.wakayama.jp taiki.hokkaido.jp taiki.mie.jp tainai.niigata.jp taira.toyama.jp taishi.hyogo.jp taishi.osaka.jp taishin.fukushima.jp taito.tokyo.jp taiwa.miyagi.jp tajimi.gifu.jp tajiri.osaka.jp taka.hyogo.jp takagi.nagano.jp takahagi.ibaraki.jp takahama.aichi.jp takahama.fukui.jp takaharu.miyazaki.jp takahashi.okayama.jp takahata.yamagata.jp takaishi.osaka.jp takamatsu.kagawa.jp takamori.kumamoto.jp takamori.nagano.jp takanabe.miyazaki.jp takanezawa.tochigi.jp takaoka.toyama.jp takarazuka.hyogo.jp takasago.hyogo.jp takasaki.gunma.jp takashima.shiga.jp takasu.hokkaido.jp takata.fukuoka.jp takatori.nara.jp takatsuki.osaka.jp takatsuki.shiga.jp takayama.gifu.jp takayama.gunma.jp takayama.nagano.jp takazaki.miyazaki.jp takehara.hiroshima.jp taketa.oita.jp taketomi.okinawa.jp taki.mie.jp takikawa.hokkaido.jp takino.hyogo.jp takinoue.hokkaido.jp takko.aomori.jp tako.chiba.jp taku.saga.jp tama.tokyo.jp tamakawa.fukushima.jp tamaki.mie.jp tamamura.gunma.jp tamano.okayama.jp tamatsukuri.ibaraki.jp tamayu.shimane.jp tamba.hyogo.jp tana.no tanabe.kyoto.jp tanabe.wakayama.jp tanagura.fukushima.jp tananger.no tanohata.iwate.jp tara.saga.jp tarama.okinawa.jp taranto.it targi.pl tarnobrzeg.pl tarui.gifu.jp tarumizu.kagoshima.jp tas.au tas.edu.au tas.gov.au tatebayashi.gunma.jp tateshina.nagano.jp tateyama.chiba.jp tateyama.toyama.jp tatsuno.hyogo.jp tatsuno.nagano.jp tawaramoto.nara.jp taxi.aero taxi.br tayninh.vn tc.br te.it te.ua tec.br tec.mi.us tec.ve tech.ec tecnologia.bo tel.tr tempio-olbia.it tempioolbia.it tendo.yamagata.jp tenei.fukushima.jp tenkawa.nara.jp tenri.nara.jp teo.br teramo.it terni.it ternopil.ua teshikaga.hokkaido.jp test.tj tgory.pl thaibinh.vn thainguyen.vn thanhhoa.vn thanhphohochiminh.vn the.br thuathienhue.vn tiengiang.vn time.no tingvoll.no tinn.no tj.cn tjeldsund.no tjielte.no tjome.no tksat.bo tm.cy tm.dz tm.fr tm.hu tm.km tm.mc tm.no tm.pl tm.ro tm.se tm.za tmp.br tn.it tn.us tnx.ge to.gov.br to.it toba.mie.jp tobe.ehime.jp tobetsu.hokkaido.jp tobishima.aichi.jp tochigi.jp tochigi.tochigi.jp tochio.niigata.jp toda.saitama.jp toei.aichi.jp toga.toyama.jp togakushi.nagano.jp togane.chiba.jp togitsu.nagasaki.jp togo.aichi.jp togura.nagano.jp tohma.hokkaido.jp tohnosho.chiba.jp toho.fukuoka.jp tokai.aichi.jp tokai.ibaraki.jp tokamachi.niigata.jp tokashiki.okinawa.jp toki.gifu.jp tokigawa.saitama.jp tokke.no tokoname.aichi.jp tokorozawa.saitama.jp tokushima.jp tokushima.tokushima.jp tokuyama.yamaguchi.jp tokyo.jp tolga.no tomakomai.hokkaido.jp tomari.hokkaido.jp tome.miyagi.jp tomi.nagano.jp tomigusuku.okinawa.jp tomika.gifu.jp tomioka.gunma.jp tomisato.chiba.jp tomiya.miyagi.jp tomobe.ibaraki.jp tonaki.okinawa.jp tonami.toyama.jp tondabayashi.osaka.jp tone.ibaraki.jp tono.iwate.jp tonosho.kagawa.jp tonsberg.no toon.ehime.jp torahime.shiga.jp toride.ibaraki.jp torino.it torsken.no tos.it tosa.kochi.jp tosashimizu.kochi.jp toscana.it toshima.tokyo.jp tosu.saga.jp tottori.jp tottori.tottori.jp tourism.bj tourism.pl tourism.tn towada.aomori.jp toya.hokkaido.jp toyako.hokkaido.jp toyama.jp toyama.toyama.jp toyo.kochi.jp toyoake.aichi.jp toyohashi.aichi.jp toyokawa.aichi.jp toyonaka.osaka.jp toyone.aichi.jp toyono.osaka.jp toyooka.hyogo.jp toyosato.shiga.jp toyota.aichi.jp toyota.yamaguchi.jp toyotomi.hokkaido.jp toyotsu.fukuoka.jp toyoura.hokkaido.jp tozawa.yamagata.jp tozsde.hu tp.it tr.it tr.no tra.kp trader.aero trading.aero trainer.aero trana.no tranby.no trani-andria-barletta.it trani-barletta-andria.it traniandriabarletta.it tranibarlettaandria.it tranoy.no transporte.bo trapani.it travel.in travel.pl travinh.vn trd.br trentin-sud-tirol.it trentin-sudtirol.it trentin-sued-tirol.it trentin-suedtirol.it trentino-a-adige.it trentino-aadige.it trentino-alto-adige.it trentino-altoadige.it trentino-s-tirol.it trentino-stirol.it trentino-sud-tirol.it trentino-sudtirol.it trentino-sued-tirol.it trentino-suedtirol.it trentino.it trentinoa-adige.it trentinoaadige.it trentinoalto-adige.it trentinoaltoadige.it trentinos-tirol.it trentinostirol.it trentinosud-tirol.it trentinosued-tirol.it trentinosuedtirol.it trentinsud-tirol.it trentinsudtirol.it trentinsued-tirol.it trentinsuedtirol.it trento.it treviso.it trieste.it troandin.no trogstad.no tromsa.no tromso.no trondheim.no trysil.no ts.it tsk.tr tsu.mie.jp tsubame.niigata.jp tsubata.ishikawa.jp tsubetsu.hokkaido.jp tsuchiura.ibaraki.jp tsuga.tochigi.jp tsugaru.aomori.jp tsuiki.fukuoka.jp tsukigata.hokkaido.jp tsukiyono.gunma.jp tsukuba.ibaraki.jp tsukui.kanagawa.jp tsukumi.oita.jp tsumagoi.gunma.jp tsunan.niigata.jp tsuno.kochi.jp tsuno.miyazaki.jp tsuru.yamanashi.jp tsuruga.fukui.jp tsurugashima.saitama.jp tsurugi.ishikawa.jp tsuruoka.yamagata.jp tsuruta.aomori.jp tsushima.aichi.jp tsushima.nagasaki.jp tsuwano.shimane.jp tsuyama.okayama.jp tt.im tul.ec tur.ar tur.br tur.ec turek.pl turin.it turystyka.pl tuscany.it tuyenquang.vn tv.bb tv.bd tv.bo tv.br tv.eg tv.im tv.in tv.it tv.jo tv.sd tv.tr tv.tz tvedestrand.no tw.cn tx.us tychy.pl tydal.no tynset.no tysfjord.no tysnes.no tysvar.no u.bg u.se ub.in ube.yamaguchi.jp uchihara.ibaraki.jp uchiko.ehime.jp uchinada.ishikawa.jp uchinomi.kagawa.jp ud.it uda.nara.jp udi.br udine.it udono.mie.jp ueda.nagano.jp ueno.gunma.jp uenohara.yamanashi.jp uenorge.no ug.gov.pl ugim.gov.pl uio.ec uji.kyoto.jp ujiie.tochigi.jp ujitawara.kyoto.jp uk.in uki.kumamoto.jp ukiha.fukuoka.jp ullensaker.no ullensvang.no ulsan.kr ulstein.no ulvik.no um.gov.pl umaji.kochi.jp umb.it umbria.it umi.fukuoka.jp umig.gov.pl unazuki.toyama.jp union.aero univ.bj univ.sn unjarga.no unnan.shimane.jp unzen.nagasaki.jp uonuma.niigata.jp uozu.toyama.jp up.in upow.gov.pl uppo.gov.pl urakawa.hokkaido.jp urasoe.okinawa.jp urausu.hokkaido.jp urawa.saitama.jp urayasu.chiba.jp urbino-pesaro.it urbinopesaro.it ureshino.mie.jp uri.arpa urn.arpa uruma.okinawa.jp uryu.hokkaido.jp us.gov.pl us.in us.ug usa.oita.jp ushiku.ibaraki.jp ustka.pl usui.fukuoka.jp usuki.oita.jp ut.us utashinai.hokkaido.jp utazas.hu utazu.kagawa.jp uto.kumamoto.jp utsira.no utsunomiya.tochigi.jp uw.gov.pl uwajima.ehime.jp uz.ua uzhgorod.ua uzhhorod.ua uzs.gov.pl v.bg va.it va.no va.us vaapste.no vadso.no vaga.no vagan.no vagsoy.no vaksdal.no val-d-aosta.it val-daosta.it vald-aosta.it valer.hedmark.no valer.ostfold.no valle-aosta.it valle-d-aosta.it valle-daosta.it valle.no valleaosta.it valled-aosta.it valledaosta.it vallee-aoste.it vallee-d-aoste.it valleeaoste.it valleedaoste.it vang.no vanylven.no vao.it vardo.no varese.it varggat.no varoy.no vb.it vc.it vda.it ve.it vefsn.no vega.no vegarshei.no ven.it veneto.it venezia.it venice.it vennesla.no verbania.it verbano-cusio-ossola.it vercelli.it verdal.no verona.it verran.no vestby.no vestnes.no vestre-slidre.no vestre-toten.no vestvagoy.no vet.br vet.ec veterinaire.km vevelstad.no vf.no vgs.no vi.it vi.us vibo-valentia.it vibovalentia.it vic.au vic.edu.au vic.gov.au vicenza.it video.hu vik.no vikna.no vindafjord.no vinhlong.vn vinhphuc.vn vinnica.ua vinnytsia.ua viterbo.it vix.br vlog.br vn.ua voagat.no volda.no volyn.ua voss.no vossevangen.no vr.it vs.it vt.it vt.us vv.it w.bg w.se wa.au wa.edu.au wa.gov.au wa.us wada.nagano.jp wajiki.tokushima.jp wajima.ishikawa.jp wakasa.fukui.jp wakasa.tottori.jp wakayama.jp wakayama.wakayama.jp wake.okayama.jp wakkanai.hokkaido.jp wakuya.miyagi.jp walbrzych.pl wanouchi.gifu.jp warabi.saitama.jp warmia.pl warszawa.pl washtenaw.mi.us wassamu.hokkaido.jp watarai.mie.jp watari.miyagi.jp waw.pl wazuka.kyoto.jp web.bo web.do web.gu web.id web.lk web.nf web.ni web.pk web.tj web.tr web.ve web.za wegrow.pl wi.us wielun.pl wif.gov.pl wiih.gov.pl wiki.bo wiki.br winb.gov.pl wios.gov.pl witd.gov.pl wiw.gov.pl wkz.gov.pl wlocl.pl wloclawek.pl wodzislaw.pl wolomin.pl workinggroup.aero works.aero wroclaw.pl wsa.gov.pl wskr.gov.pl wsse.gov.pl wuoz.gov.pl wv.us www.ro wy.us wzmiuw.gov.pl x.bg x.se xj.cn xn--0trq7p7nn.jp xn--12c1fe0br.xn--o3cw4h xn--12cfi8ixb8l.xn--o3cw4h xn--12co0c3b4eva.xn--o3cw4h xn--1ctwo.jp xn--1lqs03n.jp xn--1lqs71d.jp xn--2m4a15e.jp xn--32vp30h.jp xn--4dbgdty6c.xn--4dbrk0ce xn--4it168d.jp xn--4it797k.jp xn--4pvxs.jp xn--55qx5d.cn xn--55qx5d.hk xn--55qx5d.xn--j6w193g xn--5dbhl8d.xn--4dbrk0ce xn--5js045d.jp xn--5rtp49c.jp xn--5rtq34k.jp xn--6btw5a.jp xn--6orx2r.jp xn--7t0a264c.jp xn--80au.xn--90a3ac xn--8dbq2a.xn--4dbrk0ce xn--8ltr62k.jp xn--8pvr4u.jp xn--90azh.xn--90a3ac xn--9tfky.id xn--andy-ira.no xn--aroport-bya.ci xn--asky-ira.no xn--aurskog-hland-jnb.no xn--avery-yua.no xn--b-5ga.nordland.no xn--b-5ga.telemark.no xn--balsan-sdtirol-nsb.it xn--bdddj-mrabd.no xn--bearalvhki-y4a.no xn--berlevg-jxa.no xn--bhcavuotna-s4a.no xn--bhccavuotna-k7a.no xn--bidr-5nac.no xn--bievt-0qa.no xn--bjddar-pta.no xn--blt-elab.no xn--bmlo-gra.no xn--bod-2na.no xn--bozen-sdtirol-2ob.it xn--brnny-wuac.no xn--brnnysund-m8ac.no xn--brum-voa.no xn--btsfjord-9za.no xn--bulsan-sdtirol-nsb.it xn--c1avg.xn--90a3ac xn--c3s14m.jp xn--cesena-forl-mcb.it xn--cesenaforl-i8a.it xn--ciqpn.hk xn--d1at.xn--90a3ac xn--d5qv7z876c.jp xn--davvenjrga-y4a.no xn--djrs72d6uy.jp xn--djty4k.jp xn--dnna-gra.no xn--drbak-wua.no xn--dyry-ira.no xn--efvn9s.jp xn--ehqz56n.jp xn--elqq16h.jp xn--eveni-0qa01ga.no xn--f6qx53a.jp xn--finny-yua.no xn--fjord-lra.no xn--fl-zia.no xn--flor-jra.no xn--forl-cesena-fcb.it xn--forlcesena-c8a.it xn--frde-gra.no xn--frna-woa.no xn--frya-hra.no xn--ggaviika-8ya47h.no xn--gildeskl-g0a.no xn--givuotna-8ya.no xn--gjvik-wua.no xn--gls-elac.no xn--gmq050i.hk xn--gmqw5a.hk xn--gmqw5a.xn--j6w193g xn--h-2fa.no xn--h3cuzk1di.xn--o3cw4h xn--hamary-fya.no xn--hbmer-xqa.no xn--hcesuolo-7ya35b.no xn--hebda8b.xn--4dbrk0ce xn--hery-ira.nordland.no xn--hery-ira.xn--mre-og-romsdal-qqb.no xn--hgebostad-g3a.no xn--hmmrfeasta-s4ac.no xn--hnefoss-q1a.no xn--hobl-ira.no xn--holtlen-hxa.no xn--hpmir-xqa.no xn--hyanger-q1a.no xn--hylandet-54a.no xn--indery-fya.no xn--io0a7i.cn xn--io0a7i.hk xn--jlster-bya.no xn--jrpeland-54a.no xn--k7yn95e.jp xn--karlsy-fya.no xn--karmy-yua.no xn--kbrq7o.jp xn--kfjord-iua.no xn--klbu-woa.no xn--klt787d.jp xn--kltp7d.jp xn--kltx9a.jp xn--klty5x.jp xn--koluokta-7ya57h.no xn--krager-gya.no xn--kranghke-b0a.no xn--krdsherad-m8a.no xn--krehamn-dxa.no xn--krjohka-hwab49j.no xn--ksnes-uua.no xn--kvfjord-nxa.no xn--kvitsy-fya.no xn--kvnangen-k0a.no xn--l-1fa.no xn--laheadju-7ya.no xn--langevg-jxa.no xn--lcvr32d.hk xn--ldingen-q1a.no xn--leagaviika-52b.no xn--lesund-hua.no xn--lgrd-poac.no xn--lhppi-xqa.no xn--linds-pra.no xn--loabt-0qa.no xn--lrdal-sra.no xn--lrenskog-54a.no xn--lt-liac.no xn--lten-gra.no xn--lury-ira.no xn--m3ch0j3a.xn--o3cw4h xn--mely-ira.no xn--merker-kua.no xn--mgba3a4f16a.ir xn--mgba3a4fra.ir xn--mjndalen-64a.no xn--mk0axi.hk xn--mkru45i.jp xn--mlatvuopmi-s4a.no xn--mli-tla.no xn--mlselv-iua.no xn--moreke-jua.no xn--mori-qsa.nz xn--mosjen-eya.no xn--mot-tla.no xn--msy-ula0h.no xn--mtta-vrjjat-k7af.no xn--muost-0qa.no xn--mxtq1m.hk xn--mxtq1m.xn--j6w193g xn--nit225k.jp xn--nmesjevuemie-tcba.no xn--nry-yla5g.no xn--ntso0iqx3a.jp xn--ntsq17g.jp xn--nttery-byae.no xn--nvuotna-hwa.no xn--o1ac.xn--90a3ac xn--o1ach.xn--90a3ac xn--o3cyx2a.xn--o3cw4h xn--od0alg.cn xn--od0alg.hk xn--od0alg.xn--j6w193g xn--od0aq3b.hk xn--oppegrd-ixa.no xn--ostery-fya.no xn--osyro-wua.no xn--porsgu-sta26f.no xn--pssu33l.jp xn--qqqt11m.jp xn--rady-ira.no xn--rdal-poa.no xn--rde-ula.no xn--rdy-0nab.no xn--rennesy-v1a.no xn--rhkkervju-01af.no xn--rholt-mra.no xn--rht27z.jp xn--rht3d.jp xn--rht61e.jp xn--risa-5na.no xn--risr-ira.no xn--rland-uua.no xn--rlingen-mxa.no xn--rmskog-bya.no xn--rny31h.jp xn--rros-gra.no xn--rskog-uua.no xn--rst-0na.no xn--rsta-fra.no xn--ryken-vua.no xn--ryrvik-bya.no xn--s-1fa.no xn--sandnessjen-ogb.no xn--sandy-yua.no xn--sdtirol-n2a.it xn--seral-lra.no xn--sgne-gra.no xn--skierv-uta.no xn--skjervy-v1a.no xn--skjk-soa.no xn--sknit-yqa.no xn--sknland-fxa.no xn--slat-5na.no xn--slt-elab.no xn--smla-hra.no xn--smna-gra.no xn--snase-nra.no xn--sndre-land-0cb.no xn--snes-poa.no xn--snsa-roa.no xn--sr-aurdal-l8a.no xn--sr-fron-q1a.no xn--sr-odal-q1a.no xn--sr-varanger-ggb.no xn--srfold-bya.no xn--srreisa-q1a.no xn--srum-gra.no xn--stjrdal-s1a.no xn--stjrdalshalsen-sqb.no xn--stre-toten-zcb.no xn--tjme-hra.no xn--tn0ag.hk xn--tnsberg-q1a.no xn--tor131o.jp xn--trany-yua.no xn--trentin-sd-tirol-rzb.it xn--trentin-sdtirol-7vb.it xn--trentino-sd-tirol-c3b.it xn--trentino-sdtirol-szb.it xn--trentinosd-tirol-rzb.it xn--trentinosdtirol-7vb.it xn--trentinsd-tirol-6vb.it xn--trentinsdtirol-nsb.it xn--trgstad-r1a.no xn--trna-woa.no xn--troms-zua.no xn--tysvr-vra.no xn--uc0atv.hk xn--uc0atv.xn--j6w193g xn--uc0ay4a.hk xn--uist22h.jp xn--uisz3g.jp xn--unjrga-rta.no xn--uuwu58a.jp xn--vads-jra.no xn--valle-aoste-ebb.it xn--valle-d-aoste-ehb.it xn--valleaoste-e7a.it xn--valledaoste-ebb.it xn--vard-jra.no xn--vegrshei-c0a.no xn--vestvgy-ixa6o.no xn--vg-yiab.no xn--vgan-qoa.no xn--vgsy-qoa0j.no xn--vgu402c.jp xn--vler-qoa.hedmark.no xn--vler-qoa.xn--stfold-9xa.no xn--vre-eiker-k8a.no xn--vrggt-xqad.no xn--vry-yla5g.no xn--wcvs22d.hk xn--wcvs22d.xn--j6w193g xn--yer-zna.no xn--ygarden-p1a.no xn--ystre-slidre-ujb.no xn--zbx025d.jp xn--zf0avx.hk xxx.ec xyz.br xz.cn y.bg y.se yabu.hyogo.jp yabuki.fukushima.jp yachimata.chiba.jp yachiyo.chiba.jp yachiyo.ibaraki.jp yaese.okinawa.jp yahaba.iwate.jp yahiko.niigata.jp yaita.tochigi.jp yaizu.shizuoka.jp yakage.okayama.jp yakumo.hokkaido.jp yakumo.shimane.jp yalta.ua yamada.fukuoka.jp yamada.iwate.jp yamada.toyama.jp yamaga.kumamoto.jp yamagata.gifu.jp yamagata.ibaraki.jp yamagata.jp yamagata.nagano.jp yamagata.yamagata.jp yamaguchi.jp yamakita.kanagawa.jp yamamoto.miyagi.jp yamanakako.yamanashi.jp yamanashi.jp yamanashi.yamanashi.jp yamanobe.yamagata.jp yamanouchi.nagano.jp yamashina.kyoto.jp yamato.fukushima.jp yamato.kanagawa.jp yamato.kumamoto.jp yamatokoriyama.nara.jp yamatotakada.nara.jp yamatsuri.fukushima.jp yamazoe.nara.jp yame.fukuoka.jp yanagawa.fukuoka.jp yanaizu.fukushima.jp yao.osaka.jp yaotsu.gifu.jp yasaka.nagano.jp yashio.saitama.jp yashiro.hyogo.jp yasu.shiga.jp yasuda.kochi.jp yasugi.shimane.jp yasuoka.nagano.jp yatomi.aichi.jp yatsuka.shimane.jp yatsushiro.kumamoto.jp yawara.ibaraki.jp yawata.kyoto.jp yawatahama.ehime.jp yazu.tottori.jp yenbai.vn yk.ca yn.cn yoichi.hokkaido.jp yoita.niigata.jp yoka.hyogo.jp yokaichiba.chiba.jp yokawa.hyogo.jp yokkaichi.mie.jp yokoshibahikari.chiba.jp yokosuka.kanagawa.jp yokote.akita.jp yokoze.saitama.jp yomitan.okinawa.jp yonabaru.okinawa.jp yonago.tottori.jp yonaguni.okinawa.jp yonezawa.yamagata.jp yono.saitama.jp yorii.saitama.jp yoro.gifu.jp yoshida.saitama.jp yoshida.shizuoka.jp yoshikawa.saitama.jp yoshimi.saitama.jp yoshino.nara.jp yoshinogari.saga.jp yoshioka.gunma.jp yotsukaido.chiba.jp yuasa.wakayama.jp yufu.oita.jp yugawa.fukushima.jp yugawara.kanagawa.jp yuki.ibaraki.jp yukuhashi.fukuoka.jp yura.wakayama.jp yurihonjo.akita.jp yusuhara.kochi.jp yusui.kagoshima.jp yuu.yamaguchi.jp yuza.yamagata.jp yuzawa.niigata.jp z.bg z.se zachpomor.pl zagan.pl zakarpattia.ua zama.kanagawa.jp zamami.okinawa.jp zao.miyagi.jp zaporizhzhe.ua zaporizhzhia.ua zarow.pl zentsuji.kagawa.jp zgora.pl zgorzelec.pl zhitomir.ua zhytomyr.ua zj.cn zlg.br zp.gov.pl zp.ua zpisdn.gov.pl zt.ua zushi.kanagawa.jp".split(' '));
return function(host) {
  const labels=host.split('.');
  const root=labels.at(-1);
  if(!Y26_LOGO_ROOTS.has(root)&&!Y26_LOGO_ICANN.has('*.'+root))return '';
  let matched=root;
  for(let i=labels.length-2;i>=0;i--){
    const suffix=labels.slice(i).join('.');
    const parent=labels.slice(i+1).join('.');
    if(Y26_LOGO_ICANN.has('!'+suffix))return parent;
    if(Y26_LOGO_ICANN.has(suffix)||Y26_LOGO_ICANN.has('*.'+parent))matched=suffix;
  }
  return matched;
}
})();
function logoDomainLabelCount(host){return host.split('.').length;}
function logoNeedsSubdomainPermission(host,suffix){return logoDomainLabelCount(host)>logoDomainLabelCount(suffix)+1;}
// END Y26 ICANN logo boundary
function senderLogoDomains(address,includeSubdomains=false){try{
  if(!address||!address.includes('@'))return [];
  const raw=address.slice(address.lastIndexOf('@')+1).toLowerCase();
  if(!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/.test(raw)||raw.length>253)return [];
  const suffix=Services.eTLD.getKnownPublicSuffixFromHost(raw);if(!suffix)return [];
  const icannSuffix=logoIcannSuffix(raw);
  if(!icannSuffix||(suffix!==icannSuffix&&includeSubdomains!==true))return [];
  const domain=Services.eTLD.getBaseDomainFromHost(raw);
  if(!domain||PERSONAL_LOGO_DOMAINS.has(domain))return [];
  return includeSubdomains===true&&raw!==domain&&raw.endsWith('.'+domain)?[domain,raw]:[domain];
}catch{return [];}}
function senderLogoDomain(address){return senderLogoDomains(address)[0]||'';}
function onlineLogoProviders(mode){switch(mode){case 'google':return ['google'];case 'ddg':return ['ddg'];case 'google-ddg':return ['google','ddg'];case 'ddg-google':return ['ddg','google'];default:return [];}}
class OnlineLogos {
  constructor(changed,clearImages){this.changed=changed;this.clearImages=clearImages;this.provider='none';this.subdomainFallback=false;this.cache=new Map();this.jobs=new Map();this.generation=0;this.serial=0;this.fire=null;this.pausedUntil=new Map();}
  configure(provider,subdomainFallback=false){
    provider=onlineLogoProviders(provider).length?provider:'none';
    const providerChanged=provider!==this.provider;
    subdomainFallback=provider!=='none'&&subdomainFallback===true;
    if(!providerChanged&&subdomainFallback===this.subdomainFallback)return;
    this.provider=provider;this.subdomainFallback=subdomainFallback;this.generation++;
    this.cache.clear();if(providerChanged)this.pausedUntil.clear();this.clearImages();
  }
  bind(fire){this.fire=fire;return ()=>{if(this.fire===fire){this.fire=null;this.generation++;this.cache.clear();this.jobs.clear();this.pausedUntil.clear();this.clearImages();}};}
  key(provider,domain){return provider+':'+domain;}
  get(domain,active,provider=onlineLogoProviders(this.provider)[0],subdomain=false){
    if(!onlineLogoProviders(this.provider).includes(provider)||!domain||(subdomain&&!this.subdomainFallback))return '';
    const now=Date.now(),key=this.key(provider,domain),entry=this.cache.get(key);
    if(entry?.until>now)return entry.image;
    if(!active||!this.fire||(this.pausedUntil.get(provider)||0)>now||this.jobs.size>=4||[...this.jobs.values()].some(j=>j.domain===domain&&j.generation===this.generation)||Services.io?.offline)return '';
    const ticket=++this.serial,job={domain,generation:this.generation,provider,attempts:entry?.status==='transient'||entry?.status==='rate'?entry.attempts:0};
    this.jobs.set(ticket,job);const fire=this.fire;
    Promise.resolve().then(()=>{if(job.generation!==this.generation||fire!==this.fire){this.finish(ticket,'','transient');return;}return fire.async(job.provider,domain,ticket,subdomain);}).catch(()=>this.finish(ticket,'','transient'));
    return '';
  }
  getForAddress(address,active){
    const domains=senderLogoDomains(address,this.subdomainFallback);if(!domains.length)return '';
    // Exhaust confirmed misses in provider order. Network/rate/permission failures
    // are not misses and do not disclose the domain to the secondary provider.
    for(const provider of onlineLogoProviders(this.provider))for(const [index,domain] of domains.entries()){
      const suffix=logoIcannSuffix(domain);if(!suffix)return "";
      const image=this.get(domain,active,provider,index===1||logoNeedsSubdomainPermission(domain,suffix));if(image)return image;
      const entry=this.cache.get(this.key(provider,domain));
      if(entry?.status!=='miss'||entry.until<=Date.now())return '';
    }
    return '';
  }
  finish(ticket,image,status='miss'){
    const job=this.jobs.get(ticket);if(!job)return;this.jobs.delete(ticket);
    if(job.generation===this.generation&&onlineLogoProviders(this.provider).includes(job.provider)){
      image=typeof image==='string'&&image.length<=40000&&/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(image)?image:'';
      status=image?'success':['miss','transient','rate'].includes(status)?status:'transient';
      const now=Date.now(),attempts=status==='transient'||status==='rate'?job.attempts+1:0;
      if(status==='rate')this.pausedUntil.set(job.provider,Math.max(this.pausedUntil.get(job.provider)||0,now+900000));
      const ttl=status==='success'?14*86400000:status==='miss'||attempts>=2?7*86400000:status==='rate'?900000:60000;
      this.cache.set(this.key(job.provider,job.domain),{image,status,attempts,until:now+ttl});
      while(this.cache.size>128)this.cache.delete(this.cache.keys().next().value);
    }this.changed();
  }
}
// Read cached images independently of the permission to start new work.
// Resolve the current row's address on every render, including recycled rows.
function avatarPhotoSource(state,settings,address,active,onlineAddress=address){
  if(!address&&!onlineAddress)return '';
  const local=settings.localContactPhotos===true&&!!address;
  const photo=local?state?.photoProvider?.get(address,active)||'':'';
  if(photo)return photo;
  if(!onlineLogoProviders(settings.logoProvider).length)return '';
  return state?.logoProvider?.getForAddress(onlineAddress,active&&(!local||!state.photoProvider?.waiting(address)))||'';
}
function paintAvatarImage(avatar,source){
  if(!avatar)return;
  let image=avatar.querySelector(':scope > .y26-contact-photo');
  if(!source){image?.remove();return;}
  if(image?.getAttribute('src')===source)return;
  image?.remove();image=avatar.ownerDocument.createElementNS('http://www.w3.org/1999/xhtml','img');
  image.className='y26-contact-photo';image.setAttribute('alt','');image.setAttribute('aria-hidden','true');
  image.addEventListener('load',()=>{if(image.isConnected&&((source.startsWith('data:image/jpeg;')&&image.naturalWidth===300&&image.naturalHeight===300)||(source.startsWith('data:image/png;')&&image.naturalWidth===64&&image.naturalHeight===64)))image.setAttribute('data-y26-photo-ready','true');},{once:true});
  image.setAttribute('src',source);avatar.appendChild(image);
}

function avatarLogoDiagnostics(state,settings){
  const counts={visible:0,outgoing:0,images:0,single:0,sharedHost:0,multipleAddresses:0,missingHeader:0,invalidAddress:0,lookupError:0,unavailable:0,excludedDomain:0,ready:0,miss:0,transient:0,rate:0,pending:0,notRequested:0,offline:0};
  const tree=state?.tree;if(!tree?.isConnected||!settings?.avatars)return counts;
  const q=state.logoProvider,providers=onlineLogoProviders(settings.logoProvider),now=Date.now();
  const bounds=tree.getBoundingClientRect();
  for(const row of tree.querySelectorAll(ROW)){
    const r=row.getBoundingClientRect();if(r.bottom<=r.top||r.bottom<=bounds.top||r.top>=bounds.bottom)continue;
    const avatar=row.querySelector('.y26-avatar');if(!avatar||(row.getAttribute('data-properties')||'').split(/\s+/).includes('junk'))continue;
    counts.visible++;if(avatar.querySelector('.y26-contact-photo[data-y26-photo-ready="true"]'))counts.images++;
    const identity=rowAvatarIdentity(tree.view,row);if(identity.outgoing)counts.outgoing++;
    counts[identity.reason]++;
    if(!providers.length){counts.offline++;continue;}
    if(!identity.onlineAddress)continue;
    const domains=senderLogoDomains(identity.onlineAddress,q?.subdomainFallback);if(!domains.length){counts.excludedDomain++;continue;}
    let status='miss';
    outer:for(const provider of providers)for(const domain of domains){
      const entry=q?.cache.get(q.key(provider,domain));
      if(entry?.until>now){if(entry.image){status='ready';break outer;}if(entry.status==='miss')continue;status=entry.status==='rate'?'rate':'transient';break outer;}
      if([...(q?.jobs.values()||[])].some(j=>j.provider===provider&&j.domain===domain&&j.generation===q.generation))status='pending';
      else status=(q?.pausedUntil.get(provider)||0)>now?'rate':'notRequested';
      break outer;
    }
    counts[status]++;
  }
  return counts;
}
function paintLocalContactPhoto(card,source){paintAvatarImage(card?.querySelector(':scope > .y26-avatar'),source);}

// Reuse the native From avatar slot only; never touch To/Cc/Bcc widgets,
// existing native contact photos, message bodies, or sender authentication UI.
function paintReaderAvatar(w,settings,providers,active){
  const doc=w.document;
  const header=doc.getElementById('messageHeader');
  if(!header)return;
  const slots=header.querySelectorAll('.header-recipient[data-header-name="from"] > .recipient-avatar');
  let address='';
  try{
    const hdr=w.gMessage;
    const raw=hdr&&!isNativeJunkFolder(hdr.folder)?hdr.author:'';
    if(typeof raw==='string'&&raw.length<=2048){
      const parsed=ChromeUtils.importESModule('resource:///modules/MailServices.sys.mjs').MailServices.headerParser.parseEncodedHeaderW(raw);
      if(parsed?.length===1)address=photoEmail(parsed[0].email);
    }
  }catch{}
  for(const slot of slots){
    let source='';
    if(settings.avatars===true&&address&&slots.length===1&&photoEmail(slot.parentElement?.emailAddress)===address&&!slot.classList.contains('has-avatar')&&!slot.querySelector('img:not(.y26-contact-photo)')){
      const r=slot.getBoundingClientRect();
      source=avatarPhotoSource(providers,settings,address,active&&r.width>0&&r.height>0);
    }
    paintAvatarImage(slot,source);
  }
}

const ACTIONS = [
  ['actionRead','Mark as Read / Unread','M4.5 6H19.5Q21 6 21 7.5V17Q21 18.5 19.5 18.5H4.5Q3 18.5 3 17V7.5Q3 6 4.5 6ZM4 8L10.8 13Q12 13.9 13.2 13L20 8'],
  ['actionReply','Reply','M9.5 4.5L3.5 10.5L9.5 16.5M4 10.5H14Q20.5 10.5 20.5 18.5'],
  ['actionReplyAll','Reply All','M7 5L1.5 10.5L7 16M12.5 4.5L6.5 10.5L12.5 16.5M7 10.5H15Q21 10.5 21 18.5'],
  ['actionForward','Forward','M14.5 4.5L20.5 10.5L14.5 16.5M20 10.5H10Q3.5 10.5 3.5 18.5'],
  ['actionArchive','Archive','M3.5 4.5H20.5V8.5H3.5ZM5.5 8.5V18.5Q5.5 20 7 20H17Q18.5 20 18.5 18.5V8.5M9.5 12H14.5'],
  ['actionSpam','Spam','M11 4.5Q12 2.8 13 4.5L20.7 18Q21.5 19.5 19.7 19.5H4.3Q2.5 19.5 3.3 18ZM12 9V13M11.65 16.2H12.35'],
  ['actionDelete','Delete','M4 6.5H20M9 6.5V4H15V6.5M6.5 6.5L7.2 18.5Q7.3 20 8.8 20H15.2Q16.7 20 16.8 18.5L17.5 6.5M10 10V16.5M14 10V16.5']
];
function actionHeader(tree,row){
  try {
    if(!row.isConnected||!tree.contains(row)||!Number.isInteger(row.index)||row.index<0||row.index>=tree.view.rowCount)return null;
    const props=(row.getAttribute('data-properties')||'').split(/\s+/);
    const replies=row.querySelector?.('.thread-replies')?.textContent?.trim()||'';
    if(props.includes('dummy')||props.includes('junk')||row.classList.contains('collapsed')&&(row.classList.contains('children')||(replies!==''&&replies!=='0'&&replies!=='1')))return null;
    const hdr=tree.view.getMsgHdrAt(row.index);
    if(!hdr?.folder?.URI||!Number.isInteger(hdr.messageKey)||hdr.messageKey<0||!hdr.messageId)return null;
    return {hdr,key:JSON.stringify([hdr.folder.URI,hdr.messageKey,hdr.messageId])};
  }catch{return null;}
}
function performAction(tree,row,action,expected){
  const current=actionHeader(tree,row);if(!current||current.key!==expected)return false;
  const w=tree.ownerDocument.defaultView, menu=w?.mailContextMenu, cmd=w?.commandController;
  if(!menu||!cmd||menu.selectionIsOverridden||typeof menu.setOverrideSelection!=='function'||typeof menu.clearOverrideSelection!=='function'||typeof cmd.isCommandEnabled!=='function'||typeof cmd.doCommand!=='function')return false;
  const commands={actionRead:current.hdr.isRead?'cmd_markAsUnread':'cmd_markAsRead',actionReply:'cmd_replySender',actionReplyAll:'cmd_replyall',actionForward:'cmd_forward',actionArchive:'cmd_archive',actionSpam:'cmd_markAsJunk',actionDelete:'cmd_deleteMessage'};
  const command=commands[action];if(!command)return false;
  let overridden=false;
  const matches=()=>{const selected=tree.view.getSelectedMsgHdrs();return selected.length===1&&JSON.stringify([selected[0].folder.URI,selected[0].messageKey,selected[0].messageId])===expected;};
  try{
    if(!matches()){overridden=true;menu.setOverrideSelection(row.index);}
    if(!matches()||!cmd.isCommandEnabled(command))return false;
    cmd.doCommand(command);return true;
  }catch{return false;}finally{if(overridden)try{menu.clearOverrideSelection();}catch{}}
}

function paintActions(tree,row,settings,eligible){
  const star=row.querySelector('.thread-card-icon-info > .button-star');
  if(!star)return;
  const parent=star.parentElement, old=parent.querySelector(':scope > .y26-actions');
  const enabled=eligible?ACTIONS.filter(a=>settings[a[0]]===true):[];
  const header=enabled.length?actionHeader(tree,row):null;
  if(!header){old?.remove();return;}
  const signature=enabled.map(a=>a[0]).join(',');
  let group=old;
  if(!group||group.dataset.actions!==signature){
    old?.remove();group=parent.ownerDocument.createElementNS('http://www.w3.org/1999/xhtml','span');group.className='y26-actions';group.dataset.actions=signature;
    for(const [action,label,path] of enabled){
      const doc=parent.ownerDocument,button=doc.createElementNS('http://www.w3.org/1999/xhtml','button');button.type='button';button.className='y26-action';button.dataset.action=action;button.title=label;button.setAttribute('aria-label',label);
      const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');const line=doc.createElementNS('http://www.w3.org/2000/svg','path');line.setAttribute('d',path);svg.appendChild(line);button.appendChild(svg);
      let down=null;
      button.addEventListener('pointerdown',e=>{e.stopPropagation();down=e.isTrusted&&e.button===0?actionHeader(tree,row)?.key:null;});
      button.addEventListener('mousedown',e=>{e.stopPropagation();e.preventDefault();});
      button.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' ')e.stopPropagation();});
      button.addEventListener('dblclick',e=>{e.preventDefault();e.stopPropagation();});
      button.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();const expected=e.detail===0?group._y26Key:down;down=null;if(e.isTrusted&&e.button===0&&expected&&expected===group._y26Key&&group.isConnected)performAction(tree,row,action,expected);});
      group.appendChild(button);
    }
    parent.insertBefore(group,star);
  }
  group._y26Key=header.key;
  const read=group.querySelector('[data-action="actionRead"]');
  if(read){const label=header.hdr.isRead?'Mark as Unread':'Mark as Read';if(read.title!==label){read.title=label;read.setAttribute('aria-label',label);read.dataset.read=String(header.hdr.isRead===true);}}
}

// UI-only read-state reconciliation; native DB state is authoritative when present.
function messageReadState(hdr){
  try{
    if(!hdr)return null;
    try{
      const db=localDbService().cachedDBForFolder(hdr.folder);
      if(db?.summaryValid===true&&typeof db.isRead==='function'&&db.containsKey(hdr.messageKey)){
        const live=db.getMsgHdrForKey(hdr.messageKey);
        if(conversationKey(live)===conversationKey(hdr)&&conversationKey(hdr)){
          const read=db.isRead(hdr.messageKey);if(typeof read==='boolean')return read;
        }
      }
    }catch{}
    return typeof hdr.isRead==='boolean'?hdr.isRead:null;
  }catch{return null;}
}
function rowReadState(view,row,multi){
  try{
    if(!Number.isInteger(row.index)||row.index<0||row.index>=view.rowCount)return null;
    const hdr=view.getMsgHdrAt(row.index), own=messageReadState(hdr);
    if(!multi||own===false)return own;
    const thread=view.getThreadContainingMsgHdr(hdr), count=thread?.numChildren;
    if(!Number.isInteger(count)||count<2||count>CONVERSATION_LIMIT)return null;
    let unknown=own===null;
    for(let i=0;i<count;i++){
      const read=messageReadState(thread.getChildHdrAt(i));
      if(read===false)return false;if(read===null)unknown=true;
    }
    return unknown?null:true;
  }catch{return null;}
}
// Real native text geometry, including the text baseline rather than a reserved grid box.
function cardTextBounds(node){
  if(!node)return null;
  const box=node.getBoundingClientRect();
  try{
    if(node.hasAttribute('data-y26-sender-name'))return box;
    const range=node.ownerDocument.createRange();range.selectNodeContents(node);
    const r=range.getBoundingClientRect();
    if(r.height>0&&r.height<=box.height+3&&Number.isFinite(r.top))return r;
  }catch{}
  return box;
}
function emptyCardCenter(card){
  const sender=cardTextBounds(card.querySelector('.sender')),subject=cardTextBounds(card.querySelector('.subject'));
  const anchor=(card.querySelector('.y26-avatar')||card).getBoundingClientRect();
  if(!sender||!subject||!sender.height||!subject.height||!anchor.height)return null;
  const top=Math.min(sender.top,subject.top),bottom=Math.max(sender.bottom,subject.bottom);
  return {error:(anchor.top+anchor.bottom-top-bottom)/2,top,bottom};
}
function alignEmptyCards(tree,rendered){
  // Separate geometry reads from writes. Only already rendered, visible, ordinary
  // 3-row cards without an excerpt need the residual correction.
  if(!tree?.classList)return;
  const changes=[];
  for(const {row,visible} of rendered){
    const card=row.querySelector('.card-container');if(!card?.style)continue;
    const old=parseFloat(card.style.getPropertyValue('--y26-empty-center-shift'))||0;
    if(tree.classList.contains('cards-row-compact')||!card.hasAttribute('data-y26-two-lines')||card.hasAttribute('data-y26-thread')||card.querySelector('.y26-excerpt')?.textContent?.trim()){
      if(old)changes.push([card,0]);continue;
    }
    if(!visible)continue;
    try{
      const m=emptyCardCenter(card),bounds=card.getBoundingClientRect();if(!m||!Number.isFinite(m.error))continue;
      // Never translate outside the card. A normal missing third line is at most
      // half a line plus its gap away from the centered position.
      const min=Math.max(-16,old+bounds.top+1-m.top),max=Math.min(16,old+bounds.bottom-1-m.bottom);
      if(min>max)continue;
      let correction=Math.max(min,Math.min(max,old+m.error));
      correction=Math.round(correction*10)/10;
      if(Math.abs(correction-old)>.5)changes.push([card,correction]);
    }catch{}
  }
  for(const [card,v] of changes){if(Math.abs(v)>.5)card.style.setProperty('--y26-empty-center-shift',v+'px');else card.style.removeProperty('--y26-empty-center-shift');}
}
// Apply the primary grid metrics locally rather than moving or replacing the
// native column. The variables are consumed by the existing shared card CSS.
function applyEmptyCardMetrics(card,tree,twoLines){
  if(!card?.style)return;
  const enabled=twoLines&&!tree.classList.contains('cards-row-compact')&&!tree.classList.contains('is-unified');
  const metrics={'--y26-dynamic':'var(--y26-line)','--y26-content':'calc(2 * var(--y26-line) + var(--y26-gap))','--y26-dynamic-rows':'var(--y26-line)'};
  for(const [key,value] of Object.entries(metrics)){
    const old=card.style.getPropertyValue(key);
    if(enabled){if(old!==value)card.style.setProperty(key,value);}
    else if(old)card.style.removeProperty(key);
  }
}
// Only the original native spam button in a real Junk folder receives this
// route. Retain native applyCommandToIndices/unjunk; never implement movement
// or classification here. Native rows may be recycled before fillRow runs.
function nativeUnjunkTarget(state,row){
  try{
    const {tree,w}=state,view=tree.view,index=row.index;
    if(!tree.isConnected||!row.isConnected||!tree.contains(row)||
       tree.getAttribute('rows')!=='thread-card'||!tree.classList.contains('y26-roomy-cards')||
       w.matchMedia('(forced-colors: active)').matches||view!==w.gDBView||row.view!==view||row.list!==tree||
       row._animationFrame!=null||row.id!==tree.id+'-row'+index||
       !Number.isInteger(index)||index<0||index>=view.rowCount||
       (row.getAttribute('data-properties')||'').split(/\s+/).includes('dummy')||
       (view.getFlagsAt(index)&0x20000000)||typeof view.applyCommandToIndices!=='function')return null;
    const hdr=view.getMsgHdrAt(index),key=conversationKey(hdr);
    return key&&isNativeJunkFolder(hdr.folder)?{view,index,key}:null;
  }catch{return null;}
}
function sameNativeUnjunkTarget(a,b){return !!a&&!!b&&a.view===b.view&&a.index===b.index&&a.key===b.key;}
function paintNativeUnjunk(state,row){
  if(!state)return;
  const target=nativeUnjunkTarget(state,row);
  const targets=state.nativeUnjunkTargets??=new WeakMap();
  if(target)targets.set(row,target);else targets.delete(row);
  assign(row,'data-y26-native-unjunk',target?'true':'');
}
function nativeUnjunkButton(state,event){
  const button=event.target?.closest?.('button.button-spam.tree-button-spam'),row=button?.closest(ROW);
  return row&&state.tree.contains(row)&&row.querySelector('.thread-card-icon-info > .button-spam')===button?{button,row}:null;
}
function rememberNativeUnjunk(state,event){
  state.nativeUnjunkDown=null;
  const hit=nativeUnjunkButton(state,event);
  if(!hit||!event.isTrusted||event.button!==0||!hit.row.hasAttribute('data-y26-native-unjunk'))return;
  const current=nativeUnjunkTarget(state,hit.row);
  if(sameNativeUnjunkTarget(current,state.nativeUnjunkTargets?.get(hit.row)))state.nativeUnjunkDown={...hit,target:current};
}
function routeNativeUnjunk(state,event,active){
  const hit=nativeUnjunkButton(state,event),down=state.nativeUnjunkDown;
  state.nativeUnjunkDown=null;
  if(!hit||(!hit.row.hasAttribute('data-y26-native-unjunk')&&down?.button!==hit.button))return;
  // Never fall through to the native score-based toggle for a stale or
  // newly exposed control. It would mark an already-Spam message as Junk.
  event.preventDefault();event.stopImmediatePropagation();
  if(!active||!event.isTrusted||event.button!==0||event.detail!==1||
     down?.button!==hit.button||down.row!==hit.row||state.w.mailContextMenu?.selectionIsOverridden)return;
  const current=nativeUnjunkTarget(state,hit.row);
  if(!sameNativeUnjunkTarget(current,down.target)||!sameNativeUnjunkTarget(current,state.nativeUnjunkTargets?.get(hit.row)))return;
  try{current.view.applyCommandToIndices(Ci.nsMsgViewCommandType.unjunk,[current.index]);state.tree.ensureCorrectFocus?.();}catch{}
}
function renderRows(tree, settings, reader=null, active=false, state=null) {
  const table=tree.classList.contains('y26-table-excerpts');
  if (!table && !tree.classList.contains('y26-roomy-cards')) return;
  const view=tree.view, counts=blankCounts(), displayNames=new Map();
  let locale;
  try{locale=Services.locale.regionalPrefsLocales?.[0]||Services.locale.appLocaleAsBCP47;}catch{}
  const dateContext=relativeDateContext(new Date(),locale,settings.timeMode);
  const bounds=tree.getBoundingClientRect?.();
  const viewport=bounds&&Number.isFinite(bounds.top)&&Number.isFinite(bounds.bottom)?{top:bounds.top+(tree.clientTop||0),bottom:Number.isFinite(tree.clientHeight)&&tree.clientHeight>0?Math.min(bounds.bottom,bounds.top+(tree.clientTop||0)+tree.clientHeight):bounds.bottom}:null;
  counts.visibleRows=0;counts.visibleMissing=0;counts.inactiveMissing=0;counts.bufferedMissing=0;
  // Read viewport geometry first; avoid alternating layout reads and DOM writes.
  const rendered=Array.from(tree.querySelectorAll(table?TABLE_ROW:ROW),row=>{
    const bounds=row.getBoundingClientRect();
    return {row,visible:!!viewport&&bounds.bottom>bounds.top&&bounds.bottom>viewport.top&&bounds.top<viewport.bottom};
  });
  // Visible rows get read slots first. Buffered rows can only reuse local metadata/cache.
  rendered.sort((a,b)=>Number(b.visible)-Number(a.visible));
  const leftIndex=state&&!table?leftConversationIndex(state):null;
  if(state?.leftPopup&&(state.leftPopup.view!==view||!state.leftPopup.button.isConnected||!rendered.some(r=>r.row===state.leftPopup.row&&r.visible)))closeLeftConversation(state);
  for(const {row,visible} of rendered){
    if(visible)counts.visibleRows++;
    const card=row.querySelector('.card-container'), account=row.querySelector('.account-indicator');
    if(!card&&!table)continue;counts.rows++;
    const dynamic=row.querySelector('.thread-card-dynamic-row');
    const props=(row.getAttribute('data-properties')||'').split(/\s+/);
    const ordinary=!props.includes('dummy')&&!props.includes('junk');
    let eligible=ordinary, spamFolder=false;
    // Resolve the actual current header, not the recycled row or the displayed
    // folder name. Keep Spam image/preview eligibility separate from native
    // command and conversation eligibility.
    if(eligible){
      try{
        const hdr=view.getMsgHdrAt(row.index);
        spamFolder=isNativeJunkFolder(hdr?.folder);
        if(!table)eligible=!!hdr&&hdr.getStringProperty('junkscore')!=='100';
      }catch{eligible=false;}
    }
    // Native junk cards may use visual-only local display text and geometry.
    // Do not expand functional eligibility (images, previews, actions, conversations).
    const junkVisual=!table&&!props.includes('dummy')&&props.includes('junk');
    const visualEligible=ordinary||junkVisual;
    assign(row,'data-y26-junk-visual',junkVisual?'true':'');
    if(!table)paintNativeUnjunk(state,row);
    const senderNode=row.querySelector('.sender');
    const sender=senderNode?.textContent||'';
    if(senderNode?.getAttribute)assign(senderNode,'data-y26-sender-name',eligible&&settings.senderNameOnly===true?senderName(sender):'');
    const avatar=visualEligible&&settings.avatars&&sender?initials(sender):'';
    assign(card,'data-y26-avatar',avatar?'true':'');
    paintText(card,'y26-avatar',avatar,!!avatar);
    if((!eligible||spamFolder)&&!table)paintLocalContactPhoto(card,'');
    if(eligible&&!spamFolder&&card&&avatar&&(settings.localContactPhotos===true||onlineLogoProviders(settings.logoProvider).length>0)){
      const identity=!table?rowAvatarIdentity(view,row):null;
      const source=identity?avatarPhotoSource(state,settings,identity.address,active&&visible,identity.onlineAddress):'';
      paintLocalContactPhoto(card,source);
    }
    const title=account?.getAttribute('title')||'';
    const showAccount=eligible&&!!title&&tree.classList.contains('is-unified');
    const mode=accountLabelMode(settings);
    const label=showAccount?(mode==='sender'?accountDisplayName(view,row,title,displayNames):mode==='short'?shorten(title):mode==='full'?title:''):'';
    assign(account,'data-y26-label',showAccount&&mode==='short'?label:'');
    assign(account,'data-y26-account-mode',showAccount?mode:'');
    paintText(account,'y26-account-label',label,showAccount&&mode!=='color');
    const replyNode=row.querySelector('.thread-replies');
    const replies=row.classList.contains('children')?(replyNode?.textContent?.trim()||''):'';
    if(!table){const count=eligible&&replies?replies.match(/\p{Nd}+/u)?.[0]||'':'';if(replyNode?.getAttribute)assign(replyNode,'data-y26-reply-count',count);}
    const cross=leftIndex&&eligible?leftRowConversation(state,row,leftIndex):null;
    if(state&&!table){paintLeftCount(state,row,card,dynamic,cross,settings);paintInlineConversationToggle(state,row,card,cross);}
    const multi=row.classList.contains('collapsed')&&(row.classList.contains('children')||(replies!==''&&replies!=='0'&&replies!=='1'));
    if(!table){const read=eligible?rowReadState(view,row,multi):junkVisual?(props.includes('unread')||multi&&props.includes('hasUnread')?false:props.includes('read')?true:null):null;assign(row,'data-y26-read-state',read===null?'':read?'read':'unread');}
    paintRelativeDate(view,row,table,eligible,dateContext);
    if(!table)paintActions(tree,row,settings,eligible&&!multi);
    const subject=table?row.querySelector('.subject-line'):dynamic?.querySelector('.thread-card-subject-container');
    const slot=!!(settings.previews&&eligible&&!spamFolder&&!multi&&!cross&&subject);
    let preview='';
    if(settings.previews){
      if(!slot)counts.skipped++;
      else if(Number.isInteger(row.index)&&row.index>=0&&row.index<(view?.rowCount??0)&&typeof view.getMsgHdrAt==='function'){
        try{
          const hdr=view.getMsgHdrAt(row.index);
          if(!hdr)counts.lookupFailed++;
          else if(isNativeJunkFolder(hdr.folder)||!table&&hdr.getStringProperty('junkscore')==='100'){counts.skipped++;}
          else{
            counts.checked++;
            // Missing or unreadable native metadata must not suppress the opted-in MIME fallback.
            try{preview=snippet(hdr.getStringProperty('preview'));}catch{counts.lookupFailed++;}
            if(!preview&&settings.mimePreviews&&reader)preview=reader.get(hdr,counts,active&&visible);
            if(preview)counts.available++;else {counts.empty++;if(visible){counts.visibleMissing++;if(!active)counts.inactiveMissing++;}else counts.bufferedMissing++;}
          }
        }catch{counts.lookupFailed++;}
      }else counts.lookupFailed++;
    }
    // Revalidate the current header every pass. Never paint a captured row from an async callback.
    assign(subject,'data-y26-preview-slot',slot?'true':'');
    paintText(subject,'y26-excerpt',preview,slot&&!!preview);
    if(!table){
      const subjectText=subject?.querySelector('.subject')?.textContent;
      assign(card,'data-y26-thread',eligible&&(cross||row.classList.contains('children')&&replies)?'true':'');
      assign(card,'data-y26-two-lines',visualEligible&&!!subject&&!preview&&!replies&&!cross&&!(typeof subjectText==='string'&&!subjectText.trim()&&!dynamic?.querySelector('.sort-header-details')?.textContent?.trim())?'true':'');
      assign(card,'data-y26-card-content',visualEligible&&typeof subjectText==='string'&&!subjectText.trim()&&!preview&&!replies&&!cross&&!dynamic?.querySelector('.sort-header-details')?.textContent?.trim()?'sender-only':'');
      assign(card,'data-y26-layout-ready',visualEligible?'true':'');
      applyEmptyCardMetrics(card,tree,!!card?.hasAttribute('data-y26-two-lines'));
    }
  }
  if(!table){
    // A recycled/offscreen root must not retain a deferred focus request.
    if(state)state.inlineToggleFocus=null;
    alignEmptyCards(tree,rendered);
  }
  if(state&&active&&settings.previews){
    state.lastForegroundPreview={...counts,sessionPending:reader?.jobs?.size??0,sessionStarted:reader?.started??0,sessionCompleted:reader?.completed??0,sessionErrors:reader?.errors??0,sessionEmpty:reader?.empty??0,observedAt:Date.now()};
  }
  return counts;
}

function clearRows(tree) {
  for(const card of tree.querySelectorAll('.card-container')){card.style?.removeProperty('--y26-empty-center-shift');applyEmptyCardMetrics(card,tree,false);}
  for (const el of tree.querySelectorAll(OWN_NODES)) el.remove();
  for (const attr of OWN) for (const el of tree.querySelectorAll(`[${attr}]`)) el.removeAttribute(attr);
}

// Thread navigation uses native view rows only, including the native indexed
// conversation tab. No extension-driven index scan, body fetch or preference change.
const CONVERSATION_LIMIT=100;
function conversationKey(hdr){
  try {return hdr?.folder?.URI&&Number.isInteger(hdr.messageKey)&&hdr.messageKey>=0&&hdr.messageKey<0xffffffff&&hdr.messageId?JSON.stringify([hdr.folder.URI,hdr.messageKey,hdr.messageId]):'';}catch{return '';}
}
function isIndexedConversationView(wrapper){
  try{return wrapper?.isSynthetic===true&&wrapper._syntheticView?.viewType==='conversation';}catch{return false;}
}
function indexedViewEntries(view,wrapper,key){
  // Only a completed, explicitly native conversation view, never an arbitrary search.
  if(!isIndexedConversationView(wrapper)||wrapper._syntheticView.completed!==true)return null;
  const count=view.rowCount;
  if(!Number.isInteger(count)||count<2||count>CONVERSATION_LIMIT||view.numMsgsInView!==count)return null;
  const entries=[],seen=new Set();
  for(let i=0;i<count;i++){
    if((view.getFlagsAt(i)&0x20000000)||(view.isContainer(i)&&!view.isContainerOpen(i)))return null;
    const hdr=view.getMsgHdrAt(i), k=conversationKey(hdr);
    if(!k||seen.has(k)||!Number.isFinite(hdr.date)||hdr.isKilled)return null;
    seen.add(k);entries.push({hdr,key:k});
  }
  return seen.has(key)?entries:null;
}
function conversationSnapshot(tree,w){
  try {
    const pane=w.document.getElementById('messagePane'), view=tree.view, wrapper=w.gViewWrapper;
    if(w.mailContextMenu?.selectionIsOverridden||!pane||pane.classList.contains('collapsed-by-splitter')||pane.isConversationView||!pane.messageBrowser||pane.messageBrowser.parentNode!==pane||(!wrapper?.showThreaded&&!isIndexedConversationView(wrapper))||wrapper.showGroupedBySort||tree.selectedIndices?.length!==1)return null;
    const index=tree.selectedIndex;
    if(!Number.isInteger(index)||index<0||index>=view.rowCount||(view.getFlagsAt(index)&0x20000000))return null;
    const selected=view.getMsgHdrAt(index), key=conversationKey(selected);
    if(!key)return null;
    const indexed=indexedViewEntries(view,wrapper,key);
    if(indexed&&view.numSelected===1){
      indexed.sort((a,b)=>a.hdr.date-b.hdr.date||(a.key<b.key?-1:a.key>b.key?1:0));
      return {pane,view,index,key,entries:indexed,collapsed:false,unified:tree.classList.contains('is-unified')};
    }
    if(!wrapper.showThreaded)return null;
    const thread=view.getThreadContainingMsgHdr(selected), count=thread?.numChildren;
    if(!Number.isInteger(count)||count<2||count>CONVERSATION_LIMIT)return null;
    const entries=[], seen=new Set();
    for(let i=0;i<count;i++){
      const hdr=thread.getChildHdrAt(i), k=conversationKey(hdr);
      if(!k||seen.has(k)||!Number.isFinite(hdr.date)||hdr.isKilled||hdr.folder?.server?.key!==selected.folder?.server?.key)return null;
      seen.add(k);entries.push({hdr,key:k});
    }
    if(!seen.has(key))return null;
    entries.sort((a,b)=>a.hdr.date-b.hdr.date||(a.key<b.key?-1:a.key>b.key?1:0));
    const collapsed=view.isContainer(index)&&!view.isContainerOpen(index);
    // Guard against multi-select, unrelated grouped rows and an active native conversation.
    if(!collapsed&&view.numSelected!==1)return null;
    if(collapsed){
      const selectedHeaders=view.getSelectedMsgHdrs();
      if(selectedHeaders.length!==entries.length||selectedHeaders.some(h=>!seen.has(conversationKey(h))))return null;
    }
    return {pane,view,index,key,entries,collapsed,unified:tree.classList.contains('is-unified')};
  }catch{return null;}
}
function fullConversationTarget(tree,w){
  try{
    const pane=w.document.getElementById('messagePane'),view=tree.view,index=tree.selectedIndex;
    if(!pane||pane.classList.contains('collapsed-by-splitter')||pane.isConversationView||!pane.messageBrowser||pane.messageBrowser.hidden||pane.messageBrowser.parentNode!==pane||isIndexedConversationView(w.gViewWrapper)||w.mailContextMenu?.selectionIsOverridden||tree.selectedIndices?.length!==1||!Number.isInteger(index)||index<0||index>=view.rowCount||(view.getFlagsAt(index)&0x20000000))return null;
    if(view.numSelected!==1||w.matchMedia('(forced-colors: active)').matches)return null;
    const hdr=view.getMsgHdrAt(index),key=conversationKey(hdr);
    if(!key||key!==conversationKey(pane.messageBrowser.contentWindow?.gMessage)||hdr.isKilled)return null;
    const selected=view.getSelectedMsgHdrs();
    if(selected.length!==1||conversationKey(selected[0])!==key)return null;
    if(!Services.prefs.getBoolPref('mailnews.database.global.indexer.enabled',false)||!w.commandController?.isCommandEnabled('cmd_openConversation'))return null;
    return {pane,view,key};
  }catch{return null;}
}
function invokeFullConversation(tree,w,expected,event){
  if(!event?.isTrusted||event.button!==0)return false;
  const current=fullConversationTarget(tree,w);
  if(!current||current.pane!==expected.pane||current.view!==expected.view||current.key!==expected.key)return false;
  try{w.commandController.doCommand('cmd_openConversation');return true;}catch{return false;}
}
function removeFullConversationButton(state){
  state.fullConversationButton?.node.remove();state.fullConversationButton=null;
}
function paintFullConversationButton(state){
  const {tree,w}=state,target=fullConversationTarget(tree,w),old=state.fullConversationButton;
  if(!target){removeFullConversationButton(state);return;}
  if(old?.node.isConnected&&old.target.pane===target.pane&&old.target.view===target.view&&old.target.key===target.key)return;
  removeFullConversationButton(state);
  const doc=w.document,node=doc.createElementNS('http://www.w3.org/1999/xhtml','button');
  node.type='button';node.className='y26-full-conversation';node.textContent='Open full conversation';
  node.title='Open indexed messages from other folders in a native conversation tab';
  node.addEventListener('click',event=>{if(node.isConnected)invokeFullConversation(tree,w,target,event);});
  target.pane.insertBefore(node,target.pane.messageBrowser);
  state.fullConversationButton={node,target};
}
function conversationDiagnostics(tree,w){
  const d={threaded:null,grouped:null,unified:null,indexEnabled:null,selectedRows:null,nativeThreadMessages:null,nativeConversationAvailable:null,indexedConversationView:null,viewRows:null};
  try{d.indexEnabled=Services.prefs.getBoolPref('mailnews.database.global.indexer.enabled',false);}catch{}
  try{
    const wrapper=w.gViewWrapper,view=tree.view,index=tree.selectedIndex;
    d.threaded=!!wrapper?.showThreaded;d.grouped=!!wrapper?.showGroupedBySort;d.unified=tree.classList.contains('is-unified');d.indexedConversationView=isIndexedConversationView(wrapper);
    d.selectedRows=tree.selectedIndices?.length??null;d.viewRows=Number.isInteger(view?.rowCount)?view.rowCount:null;
    if(d.selectedRows===1&&Number.isInteger(index)&&index>=0&&index<view.rowCount&&!(view.getFlagsAt(index)&0x20000000)){
      const hdr=view.getMsgHdrAt(index);
      try{const count=view.getThreadContainingMsgHdr(hdr)?.numChildren;d.nativeThreadMessages=Number.isInteger(count)?count:null;}catch{}
      try{d.selectedReferenceCount=Number.isInteger(hdr.numReferences)?hdr.numReferences:null;}catch{}
      try{d.nativeConversationAvailable=!!w.commandController?.isCommandEnabled('cmd_openConversation');}catch{}
    }
  }catch{}
  return d;
}
function conversationAccount(hdr,settings,w,cache){
  try {
    const server=hdr.folder.server;
    if(!server)return null;
    if(!cache.has(server)){
      const {MailServices}=ChromeUtils.importESModule('resource:///modules/MailServices.sys.mjs');
      const id=MailServices.accounts.findAccountForServer(server)?.defaultIdentity;
      const address=id?.email||server.prettyName||'';
      const name=id?.fullName?.trim()||shorten(address);
      const color=w.document.documentElement.style.getPropertyValue(`--server-${w.CSS.escape(server.key)}-color`).trim();
      cache.set(server,{address,name,color});
    }
    const data=cache.get(server), mode=accountLabelMode(settings);
    return {mode,label:mode==='full'?data.address:mode==='sender'?data.name:mode==='short'?shorten(data.address):'',title:data.address,color:data.color};
  }catch{return null;}
}
function navigateConversation(tree,w,expectedView,expectedSelection,targetKey){
  const current=conversationSnapshot(tree,w);
  if(!current||current.view!==expectedView||current.key!==expectedSelection)return false;
  const entry=current.entries.find(e=>e.key===targetKey);
  if(!entry)return false;
  const {view,index}=current;
  const selection=view.selection;
  if(!selection||selection.selectEventsSuppressed||typeof view.findIndexOfMsgHdr!=='function')return false;
  let target=-1, expanded=false, valid=false;
  try {
    // The native expansion method is also used by Thunderbird's Select Thread command.
    // Suppress intermediate selection events, not the final single-message selection.
    selection.selectEventsSuppressed=true;
    if(current.collapsed){
      if(typeof tree.expandRowAtIndex!=='function')return false;
      tree.expandRowAtIndex(index);expanded=true;
    }
    target=view.findIndexOfMsgHdr(entry.hdr,true);
    if(tree.view!==view||!Number.isInteger(target)||target<0||target>=view.rowCount||conversationKey(view.getMsgHdrAt(target))!==targetKey)return false;
    if(view.isContainer(target)&&!view.isContainerOpen(target))return false;
    valid=true;
  }catch{return false;}finally{selection.selectEventsSuppressed=false;if(expanded&&!valid&&tree.view===view)try{tree.dispatchEvent(new w.CustomEvent('select'));}catch{}}
  try {
    // Selecting a real native row keeps all commands, remote-content blocking,
    // read state and the message header bound to the message that is actually open.
    const same=tree.selectedIndex===target;
    tree.selectedIndex=target;tree.currentIndex=target;
    if(same)tree.dispatchEvent(new w.CustomEvent('select'));
    tree.scrollToIndex?.(target,true);
    return true;
  }catch{return false;}
}
// Local-only lookup for the selected, displayed message. Live native header DBs
// or a bounded, read-only Sent summary snapshot; never force DB opening/rebuilding or read bodies.
const LOCAL_SCAN_LIMIT=6000, LOCAL_FOLDER_LIMIT=4, LOCAL_REF_LIMIT=64;
function referenceIds(hdr){
  const ids=new Set();
  try{
    const id=hdr.messageId;
    if(typeof id==='string'&&id.length>0&&id.length<=998)ids.add(id);
    const count=hdr.numReferences;
    if(Number.isInteger(count)&&count>0){
      for(let i=0;i<Math.min(count,LOCAL_REF_LIMIT);i++){
        const ref=hdr.getStringReference(i);
        if(typeof ref==='string'&&ref.length>0&&ref.length<=998)ids.add(ref);
      }
    }
  }catch{}
  return ids;
}
function localDbService(){return Cc['@mozilla.org/msgDatabase/msgDBService;1'].getService(Ci.nsIMsgDBService);}
function eligibleLocalFolder(folder,seedFolder,includeDrafts=false){
  try{
    if(!folder?.URI||!seedFolder?.server?.key||folder.server?.key!==seedFolder.server.key||!['imap','pop3','none'].includes(folder.server.type)||folder.isServer)return false;
    const flags=Ci.nsMsgFolderFlags;
    if(folder.flags&(flags.Trash|flags.Junk|flags.Templates|flags.Virtual))return false;
    if(isDraftFolder(folder))return includeDrafts===true;
    return folder.URI===seedFolder.URI||!!(folder.flags&(flags.Inbox|flags.SentMail));
  }catch{return false;}
}
function localConversationTarget(tree,w){
  try{
    const pane=w.document.getElementById('messagePane'),view=tree.view,index=tree.selectedIndex;
    if(!pane||pane.classList.contains('collapsed-by-splitter')||pane.isConversationView||!pane.messageBrowser||pane.messageBrowser.parentNode!==pane||tree.selectedIndices?.length!==1||w.mailContextMenu?.selectionIsOverridden||w.matchMedia('(forced-colors: active)').matches||!Number.isInteger(index)||index<0||index>=view.rowCount||(view.getFlagsAt(index)&0x20000000))return null;
    const hdr=view.getMsgHdrAt(index),key=conversationKey(hdr);
    if(!key||hdr.isKilled||!eligibleLocalFolder(hdr.folder,hdr.folder))return null;
    const collapsed=conversationSnapshot(tree,w);
    if(collapsed?.collapsed)return {...collapsed,hdr,kind:'collapsed'};
    if(view.numSelected!==1||pane.messageBrowser.hidden||conversationKey(pane.messageBrowser.contentWindow?.gMessage)!==key)return null;
    const selected=view.getSelectedMsgHdrs();if(selected.length!==1||conversationKey(selected[0])!==key)return null;
    return {pane,view,index,hdr,key,kind:'single',unified:tree.classList.contains('is-unified')};
  }catch{return null;}
}
const SENT_MEMORY_LIMIT=2000, SENT_MEMORY_CHARS=2000000, TO_HEADER_LIMIT=2048;
function boundedTo(value){return typeof value==='string'&&value.length<=TO_HEADER_LIMIT?value:'';}
function headerTo(h){try{return boundedTo(h.recipients);}catch{return '';}}
function recipientDisplay(h,settings,parser=null){
  const raw=headerTo(h);if(!raw.trim())return null;
  try{
    parser ||= ChromeUtils.importESModule('resource:///modules/MailServices.sys.mjs').MailServices.headerParser;
    const addresses=parser.parseEncodedHeaderW(raw);
    if(!Array.isArray(addresses)||!addresses.length)return null;
    const clean=v=>String(v||'').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').trim();
    const labels=addresses.map(a=>{const email=clean(a.email),name=clean(a.name);return email?{full:name?`${name} <${email}>`:email,label:settings?.senderNameOnly?(name||email):(name?`${name} <${email}>`:email)}:null;});
    if(labels.some(a=>!a))return null;
    return {label:labels[0].label.slice(0,512),extra:labels.length-1,title:labels.map(a=>a.full).join('\n').slice(0,4096)};
  }catch{return null;}
}
function isDraftFolder(folder){return typeof folder?.flags==='number'&&!!(folder.flags&Ci.nsMsgFolderFlags.Drafts);}

// Existing local Sent summary only. No arbitrary file path, no dumpFile logging,
// no native DB opening or repair. The ESR153 debug parser has a quadratic
// malformed-block recovery path (bug 2077833); abort at the first failed block.
const SENT_SUMMARY_BYTES=4*1024*1024, SENT_SUMMARY_PARSE_MS=500;
const SENT_MSG_SCOPE='ns:msg:db:row:scope:msgs:all';
const SENT_INFO_SCOPE='ns:msg:db:row:scope:dbfolderinfo:all';
function sentSummaryFolder(seedFolder){
  try{
    const folder=seedFolder.server.rootFolder.getFolderWithFlags(Ci.nsMsgFolderFlags.SentMail);
    return folder&&(folder.flags&Ci.nsMsgFolderFlags.SentMail)&&eligibleLocalFolder(folder,seedFolder)?folder:null;
  }catch{return null;}
}
function summaryHex(value){return typeof value==='string'&&/^[0-9a-f]{1,8}$/i.test(value)?parseInt(value,16):null;}
function summaryMessageId(value){
  if(typeof value!=='string')return '';
  const id=value.trim().replace(/^<([^<>]+)>$/,'$1');
  return id.length>0&&id.length<=998&&!/[<>\s\p{Cc}]/u.test(id)?id:'';
}
function guardedSentSummaryParse(Parser,text,valid=()=>true,clock=()=>Date.now()){
  if(typeof text!=='string'||text.length>SENT_SUMMARY_BYTES||!text.startsWith('// <!-- <mdb:mork:z'))throw Error('summary-format');
  // The native parser is synchronous. The UI cannot change selection between
  // blocks on this stack; repeating localConversationTarget for every cell/row
  // is expensive and does not make cancellation more responsive. Revalidate
  // at entry/exit, with cheap elapsed-time checks throughout the parse.
  if(!valid())throw Error('summary-cancelled');
  const parser=new Parser(), start=clock();let work=0;
  const check=()=>{if(clock()-start>SENT_SUMMARY_PARSE_MS)throw Error('summary-time-budget');};
  // Isolate dictionary writes even if a malformed file contains special keys.
  for(const name of ['key_table','val_table','row_hash']){
    let value=null;
    Object.defineProperty(parser,name,{configurable:true,get:()=>value,set:next=>{value=next===null?null:Object.assign(Object.create(null),next);}});
  }
  const consume=parser.consumeBlock;
  if(typeof consume!=='function'||typeof parser.parseContent!=='function')throw Error('summary-api');
  parser.consumeBlock=function(body,pos,open,close){
    check();
    const block=consume.call(this,body,pos,open,close);
    if(!block||!Number.isInteger(block.nextPos)||block.nextPos<=pos||block.nextPos>body.length)throw Error('summary-malformed');
    work+=block.nextPos-pos;
    if(work>3*SENT_SUMMARY_BYTES)throw Error('summary-work-budget');
    check();return block;
  };
  const parseKeys=parser.parseKeyTable;
  if(typeof parseKeys!=='function')throw Error('summary-api');
  parser.parseKeyTable=function(part){
    check();const result=parseKeys.call(this,part);
    for(const key of Object.values(this.key_table))if(key==='__proto__'||key==='constructor'||key==='prototype')throw Error('summary-malformed');
    check();return result;
  };
  const tables=parser.parseContent(text);check();
  if(!Array.isArray(tables))throw Error('summary-format');
  // Debug parser may not represent all Mork transactions. Fail closed if the
  // folder's own count disagrees with the message rows; never trust a stale row
  // for navigation (the existing native identity revalidation still applies).
  const meta=tables.filter(t=>t?.['@id']===SENT_INFO_SCOPE).flatMap(t=>Array.isArray(t.data)?t.data:[]);
  const rows=tables.filter(t=>t?.['@id']===SENT_MSG_SCOPE).flatMap(t=>Array.isArray(t.data)?t.data:[]);
  if(meta.length!==1||summaryHex(meta[0].version)!==1||summaryHex(meta[0].forceReparse??'0')!==0||summaryHex(meta[0].numMsgs??'0')!==rows.length)throw Error('summary-incomplete');
  // Verify actual row IDs and unique message keys before exposing any snapshot.
  const keys=new Set();
  for(const row of rows){const key=summaryHex(row?.['@id']);if(key===null||key===0xffffffff||keys.has(key)||!summaryMessageId(row['message-id'])||summaryHex(row.date)===null||summaryHex(row.flags)===null)throw Error('summary-incomplete');keys.add(key);}
  check();if(!valid())throw Error('summary-cancelled');return rows;
}
function summarySnapshot(rows,folder,revision,stamp){
  const memory={folder,byKey:new Map(),byId:new Map(),chars:0,limited:false,revision,stamp,source:'summary'};
  const ordered=rows.slice().sort((a,b)=>summaryHex(b['@id'])-summaryHex(a['@id']));
  let scanned=0;
  for(const row of ordered){
    if(scanned++>=SENT_MEMORY_LIMIT){memory.limited=true;break;}
    const flags=summaryHex(row.flags),messageId=summaryMessageId(row['message-id']);
    if(flags&(0x00000008|0x00040000|0x00200000))continue; // expunged, ignored, IMAP-deleted
    const refs=[];
    for(const part of String(row.references||'').matchAll(/<([^<>]+)>|[^\s<>]+/gu)){
      const id=summaryMessageId(part[1]||part[0]);if(id&&id!==messageId&&!refs.includes(id))refs.push(id);
      if(refs.length>=LOCAL_REF_LIMIT)break;
    }
    const author=String(row.sender||'').slice(0,512),subject=String(row.subject||'').slice(0,512);
    const recipients=boundedTo(row.recipients);
    const h=Object.freeze({folder,recipients,messageKey:summaryHex(row['@id']),messageId,date:summaryHex(row.date)*1000000,mime2DecodedAuthor:author,mime2DecodedSubject:subject,isRead:!!(flags&1),flags,isKilled:false,numReferences:refs.length,getStringReference:i=>refs[i],_y26SentMemory:true});
    const cost=author.length+subject.length+recipients.length+messageId.length+refs.reduce((n,id)=>n+id.length,0);
    if(memory.chars+cost>SENT_MEMORY_CHARS){memory.limited=true;break;}
    memory.chars+=cost;memory.byKey.set(conversationKey(h),h);if(!memory.byId.has(messageId))memory.byId.set(messageId,h);
  }
  return memory;
}
function summaryFileStamp(stat){
  return stat?.type==='regular'&&Number.isInteger(stat.size)&&stat.size>0&&Number.isFinite(stat.lastModified)?`${stat.size}:${stat.lastModified}`:'';
}
async function autoSentSnapshot(state,seed,valid,service=localDbService(),deps=null){
  if(!valid())return;
  const folder=sentSummaryFolder(seed.folder);
  if(!folder){state.autoSentStatus='no eligible Sent folder';return;}
  // Prefer the native DB and an existing native-visit snapshot, never open it.
  const invalidate=()=>{if(valid()&&state.sentMemory?.folder.URI===folder.URI&&state.sentMemory.source==='summary')state.sentMemory=null;};
  try{
    if(service.cachedDBForFolder(folder)){invalidate();state.autoSentStatus='native DB';return;}
    if(state.sentMemory?.folder.URI===folder.URI&&state.sentMemory.source!=='summary'){state.autoSentStatus='native RAM';return;}
    const file=folder.summaryFile;
    if(!file||!file.leafName.toLowerCase().endsWith('.msf')||file.isSymlink()||folder.locked){invalidate();state.autoSentStatus='summary unavailable';return;}
    const io=deps?.io||(typeof IOUtils!=='undefined'?IOUtils:state.w?.IOUtils);
    if(!io){invalidate();state.autoSentStatus='summary API unavailable';return;}
    const path=file.path, stat=await io.stat(path), stamp=summaryFileStamp(stat);
    if(!valid())return;
    if(!stamp||stat.size>SENT_SUMMARY_BYTES){invalidate();state.autoSentStatus='summary size or type limit';return;}
    if(state.sentMemory?.folder.URI===folder.URI&&state.sentMemory.stamp===stamp){state.autoSentStatus='summary RAM';return;}
    if(state.sentMemory?.folder.URI===folder.URI&&state.sentMemory.source==='summary')state.sentMemory=null;
    // Avoid repeating a known failing parse on every different message selection.
    if(state.autoSentFailure?.uri===folder.URI&&state.autoSentFailure.stamp===stamp){state.autoSentStatus=state.autoSentFailure.status;return;}
    let data=await io.read(path,{maxBytes:stat.size+1});
    if(!valid())return;
    const after=await io.stat(path);
    if(!valid())return;
    if(data.length!==stat.size||summaryFileStamp(after)!==stamp||folder.locked){state.autoSentStatus='summary changed';return;}
    if(service.cachedDBForFolder(folder)){state.autoSentStatus='native DB';return;}
    const Parser=deps?.Parser||ChromeUtils.importESModule('resource:///modules/MorkParser.sys.mjs').MorkParser;
    const convert=deps?.convert||ChromeUtils.importESModule('resource:///modules/MailStringUtils.sys.mjs').MailStringUtils.uint8ArrayToByteString;
    try{
      const rows=guardedSentSummaryParse(Parser,convert(data),valid);data=null;
      if(!valid())return;
      const memory=summarySnapshot(rows,folder,(state.sentMemoryRevision||0)+1,stamp);
      if(!valid()||service.cachedDBForFolder(folder))return;
      state.sentMemory=memory;state.sentMemoryRevision=memory.revision;state.autoSentFailure=null;
      state.autoSentStatus=memory.limited?'summary RAM limited':'summary RAM';
    }catch(e){
      if(!valid())return;
      const status=['summary-format','summary-time-budget','summary-work-budget','summary-cancelled','summary-api','summary-malformed','summary-incomplete'].includes(e?.message)?e.message:'summary rejected';
      state.autoSentStatus=status;state.autoSentFailure={uri:folder.URI,stamp,status};
    }
  }catch{if(valid()){invalidate();state.autoSentStatus='summary unavailable';}}
}

function copySentHeader(hdr,folder){
  try{
    if(!hdr||hdr.folder.URI!==folder.URI||!conversationKey(hdr)||typeof hdr.messageId!=='string'||hdr.messageId.length>998||hdr.isKilled||!Number.isFinite(hdr.date))return null;
    const refs=[...referenceIds(hdr)].filter(id=>id!==hdr.messageId);
    const author=String(hdr.mime2DecodedAuthor||'').slice(0,512),subject=String(hdr.mime2DecodedSubject||'').slice(0,512);
    return Object.freeze({folder,recipients:headerTo(hdr),messageKey:hdr.messageKey,messageId:hdr.messageId,date:hdr.date,mime2DecodedAuthor:author,mime2DecodedSubject:subject,isRead:messageReadState(hdr),flags:typeof hdr.flags==='number'?hdr.flags:null,isKilled:false,numReferences:refs.length,getStringReference:i=>refs[i],_y26SentMemory:true});
  }catch{return null;}
}
function sentMemoryDb(memory){
  return {folder:memory.folder,summaryValid:true,_y26SentMemory:true,_y26Coverage:'memory:'+memory.folder.URI+':'+memory.revision+':'+memory.byKey.size,
    getMsgHdrForMessageID:id=>memory.byId.get(id)||null,
    reverseEnumerateMessages(){const it=memory.byKey.values();let next=it.next();return {hasMoreElements:()=>!next.done,getNext(){const value=next.value;next=it.next();return value;}};}};
}
function rememberSentFolder(state,isActive,yieldTask=()=>new Promise(resolve=>setTimeout(resolve,0))){
  const folder=state.w.gFolder;
  // One folder snapshot per pane. Use only for the seed's real account; keep it
  // across ordinary navigation and Unified Inbox (which has a synthetic server).
  if(!folder||!(folder.flags&Ci.nsMsgFolderFlags.SentMail)||!eligibleLocalFolder(folder,folder)){
    state.sentMemoryVisit=null;state.sentMemoryJob=null;return;
  }
  if(!isActive())return;
  if(state.sentMemoryVisit===folder.URI||state.sentMemoryJob)return;
  let db;try{db=localDbService().cachedDBForFolder(folder);if(db?.summaryValid!==true)return;}catch{return;}
  state.sentMemoryVisit=folder.URI;
  const memory={folder,byKey:new Map(),byId:new Map(),chars:0,limited:false,revision:(state.sentMemoryRevision||0)+1,source:'native'};
  state.sentMemoryRevision=memory.revision;
  state.sentMemory=memory;state.sentMemoryJob=memory;
  const valid=()=>state.sentMemoryJob===memory&&state.w.gFolder?.URI===folder.URI&&isActive();
  // Do not retain a native DB/header beyond the foreground snapshot operation.
  // Only copy minimal metadata, never body/preview, into bounded volatile RAM.
  return (async()=>{
    try{
      const e=db.reverseEnumerateMessages();let scanned=0;
      while(valid()&&scanned<SENT_MEMORY_LIMIT&&e.hasMoreElements()){
        const start=Date.now();
        for(let n=0;n<32&&scanned<SENT_MEMORY_LIMIT&&valid()&&e.hasMoreElements();n++){
          const h=copySentHeader(e.getNext(),folder);scanned++;
          if(h){const key=conversationKey(h),cost=h.mime2DecodedAuthor.length+h.mime2DecodedSubject.length+(h.recipients?.length||0)+[...referenceIds(h)].reduce((a,b)=>a+b.length,0);
            if(memory.chars+cost>SENT_MEMORY_CHARS){memory.limited=true;break;}
            if(!memory.byKey.has(key)){memory.chars+=cost;memory.byKey.set(key,h);if(!memory.byId.has(h.messageId))memory.byId.set(h.messageId,h);}}
          if(Date.now()-start>=8)break;
        }
        if(memory.limited)break;
        await yieldTask();
      }
      memory.limited=memory.limited||!valid()||e.hasMoreElements();
    }catch{memory.limited=true;}
    finally{if(state.sentMemoryJob===memory){state.sentMemoryJob=null;state.schedule?.();}}
  })();
}
function localDatabases(service,seed,memory=null,includeDrafts=false){
  const dbs=[];
  for(const db of service.openDBs){
    try{if(db.summaryValid===true&&eligibleLocalFolder(db.folder,seed.folder,includeDrafts)&&!dbs.some(x=>x.folder.URI===db.folder.URI))dbs.push(db);}catch{}
  }
  // A Sent folder may be closed; use the bounded native-visit or local summary snapshot.
  // A live DB always wins over its (possibly stale) volatile snapshot.
  if(memory?.byKey?.size&&eligibleLocalFolder(memory.folder,seed.folder)&&!dbs.some(x=>x.folder.URI===memory.folder.URI)){
    let open=false;try{open=!!service.cachedDBForFolder(memory.folder);}catch{open=true;}
    if(!open)dbs.push(sentMemoryDb(memory));
  }
  // Source folder first; prefer the smaller Sent folder over scanning a huge inbox first.
  dbs.sort((a,b)=>Number(isDraftFolder(a.folder))-Number(isDraftFolder(b.folder))||Number(b.folder.URI===seed.folder.URI)-Number(a.folder.URI===seed.folder.URI)||Number(!!(b.folder.flags&Ci.nsMsgFolderFlags.SentMail))-Number(!!(a.folder.flags&Ci.nsMsgFolderFlags.SentMail)));
  return dbs.slice(0,LOCAL_FOLDER_LIMIT);
}
// A temporary bounded reference graph. No persistent index; unrelated headers are
// released when this lookup completes. Round-robin scan shares unused folder budget.
async function collectLocalConversation(seed,dbs,valid=()=>true,yieldTask=()=>new Promise(resolve=>setTimeout(resolve,0)),nativeEntries=[],includeDrafts=false){
  const seedKey=conversationKey(seed), seedIds=referenceIds(seed);
  let scanned=0,truncated=false,lookupErrors=0,edges=0,chars=0,exactLookups=0;
  const MAX_EXACT_LOOKUPS=LOCAL_REF_LIMIT*2*LOCAL_FOLDER_LIMIT;
  const scannedFolders=new Set(), records=new Map(), byId=new Map();
  const MAX_EDGES=48000, MAX_CHARS=2000000;
  if(!seedKey||!seedIds.size)return {entries:[],scanned,folders:0,truncated,lookupErrors};
  const add=hdr=>{
    const key=conversationKey(hdr);
    if(!key||hdr.isKilled||!Number.isFinite(hdr.date)||!eligibleLocalFolder(hdr.folder,seed.folder,includeDrafts)||records.has(key))return;
    const ids=referenceIds(hdr), cost=[...ids].reduce((n,id)=>n+id.length,0);
    if(!ids.size)return;
    if(edges+ids.size>MAX_EDGES||chars+cost>MAX_CHARS){truncated=true;return;}
    edges+=ids.size;chars+=cost;
    const entry={key,hdr,ids};records.set(key,entry);
    for(const id of ids){let bucket=byId.get(id);if(!bucket)byId.set(id,bucket=[]);bucket.push(entry);}
  };
  add(seed);
  // The caller supplies only verified members of the selected native thread.
  // Keep the existing per-lookup budget; include their references in the graph.
  const nativeSeeds=[];
  for(const entry of nativeEntries.slice(0,CONVERSATION_LIMIT-1)){
    const hdr=entry.hdr;if(!eligibleLocalFolder(hdr?.folder,seed.folder)||entry.key!==conversationKey(hdr)||hdr.isKilled||!Number.isFinite(hdr.date)||hdr.messageId===seed.messageId)continue;
    add(hdr);if(!records.has(entry.key))continue;nativeSeeds.push(entry);
    for(const id of referenceIds(hdr))if(seedIds.size<LOCAL_REF_LIMIT*2)seedIds.add(id);
  }
  // Exact lookups of the seed's references include older ancestors beyond the scan.
  for(const db of dbs){
    if(isDraftFolder(db.folder))continue;
    if(!valid())return null;
    let n=0,started=Date.now();
    for(const id of seedIds){
      if(exactLookups>=MAX_EXACT_LOOKUPS){truncated=true;break;}
      exactLookups++;
      try{const h=db.getMsgHdrForMessageID(id);if(h?.messageId===id)add(h);}catch{lookupErrors++;}
      if(++n%8===0||Date.now()-started>=8){await yieldTask();if(!valid())return null;started=Date.now();}
    }
    await yieldTask();
  }
  const cursors=[];
  for(const db of [...dbs].sort((a,b)=>Number(!!(b.folder.flags&Ci.nsMsgFolderFlags.SentMail))-Number(!!(a.folder.flags&Ci.nsMsgFolderFlags.SentMail)))){
    if(!valid())return null;
    try{cursors.push({enumerator:db.reverseEnumerateMessages(),done:false,draft:isDraftFolder(db.folder),sent:!!(db.folder.flags&Ci.nsMsgFolderFlags.SentMail)});scannedFolders.add(db.folder.URI);}catch{truncated=true;lookupErrors++;}
  }
  // Alternate bounded chunks, then reallocate unused capacity to remaining folders.
  let draftScanned=0;
  while(scanned<LOCAL_SCAN_LIMIT&&cursors.some(c=>!c.done)){
    const prioritizeSent=scanned<LOCAL_SCAN_LIMIT/2&&cursors.some(c=>c.sent&&!c.done);
    for(const c of cursors){
      if(!valid())return null;
      if(c.done||(prioritizeSent&&!c.sent))continue;
      let started=Date.now();
      try{
        for(let n=0;n<64&&scanned<LOCAL_SCAN_LIMIT;n++){
          if(!c.enumerator.hasMoreElements()){c.done=true;break;}
          if(c.draft&&draftScanned>=128){c.done=true;truncated=true;break;}
          const hdr=c.enumerator.getNext();scanned++;if(c.draft)draftScanned++;add(hdr);
          if(Date.now()-started>=8){await yieldTask();if(!valid())return null;started=Date.now();}
        }
      }catch{c.done=true;truncated=true;lookupErrors++;}
      await yieldTask();
    }
  }
  for(const c of cursors)if(!c.done)try{if(c.enumerator.hasMoreElements())truncated=true;}catch{truncated=true;lookupErrors++;}
  // Traverse only the seed's connected component, including bridge replies that
  // were encountered before their parents. Deduplicate by message ID, seed wins.
  const matched=new Map([[seed.messageId,{key:seedKey,hdr:seed}]]),visited=new Set(),queue=[...seedIds];
  for(const entry of nativeSeeds){if(matched.size>=CONVERSATION_LIMIT)break;if(!matched.has(entry.hdr.messageId))matched.set(entry.hdr.messageId,entry);for(const id of referenceIds(entry.hdr))queue.push(id);}
  let steps=0;
  for(let i=0;i<queue.length;i++){
    if(!valid())return null;
    const id=queue[i];if(visited.has(id))continue;visited.add(id);
    // References discovered during the scan can name ancestors outside its window.
    // Look up their exact IDs in existing databases; never open/repair a DB.
    if(!seedIds.has(id)&&!(byId.get(id)||[]).some(e=>e.hdr.messageId===id&&!isDraftFolder(e.hdr.folder))){
      for(const db of dbs){
        if(isDraftFolder(db.folder))continue;
        if(exactLookups>=MAX_EXACT_LOOKUPS){truncated=true;break;}
        if(!valid())return null;
        exactLookups++;
        try{const hdr=db.getMsgHdrForMessageID(id);if(hdr?.messageId===id)add(hdr);}catch{lookupErrors++;}
        if(exactLookups%8===0){await yieldTask();if(!valid())return null;}
      }
    }
    for(const entry of byId.get(id)||[]){
      if(isDraftFolder(entry.hdr.folder))continue;
      if(!matched.has(entry.hdr.messageId)){
        if(matched.size>=CONVERSATION_LIMIT){truncated=true;continue;}
        matched.set(entry.hdr.messageId,{key:entry.key,hdr:entry.hdr});
      }
      // Do not expand references from a duplicate physical message with different metadata.
      if(matched.get(entry.hdr.messageId)?.key===entry.key){for(const ref of entry.ids)if(!visited.has(ref))queue.push(ref);}
      if(++steps%64===0){await yieldTask();if(!valid())return null;}
    }
  }
  if(!valid())return null;
  if(includeDrafts){
    for(const entry of records.values()){
      if(!isDraftFolder(entry.hdr.folder)||matched.has(entry.hdr.messageId))continue;
      const live=liveDraftFor(entry,matched);if(!live)continue;
      if(matched.size>=CONVERSATION_LIMIT){truncated=true;break;}
      matched.set(entry.hdr.messageId,{key:entry.key,hdr:live});
    }
  }
  return {entries:[...matched.values()].sort((a,b)=>a.hdr.date-b.hdr.date||(a.key<b.key?-1:a.key>b.key?1:0)),scanned,folders:scannedFolders.size,truncated,lookupErrors};
}
function currentLocalHeader(entry){
  try{
    const db=localDbService().cachedDBForFolder(entry.hdr.folder);
    if(!db||db.summaryValid!==true||!db.containsKey(entry.hdr.messageKey))return null;
    const hdr=db.getMsgHdrForKey(entry.hdr.messageKey);
    return conversationKey(hdr)===entry.key&&!hdr.isKilled?hdr:null;
  }catch{return null;}
}
function liveDraftFor(entry,matched=null){
  const hdr=currentLocalHeader(entry);
  if(!hdr||!isDraftFolder(hdr.folder)||!eligibleLocalFolder(hdr.folder,hdr.folder,true)||(hdr.flags&(0x00000008|0x00200000)))return null;
  if(matched&&![...referenceIds(hdr)].some(id=>id!==hdr.messageId&&matched.has(id)&&!isDraftFolder(matched.get(id).hdr.folder)))return null;
  return hdr;
}
function displayLocalHeader(state,entry){
  if(isDraftFolder(entry.hdr.folder))return liveDraftFor(entry);
  const live=currentLocalHeader(entry);if(live)return live;
  try{
    const uri=entry.hdr.folder.URI;
    const memory=state.sentMemory?.folder.URI===uri?state.sentMemory:state.unifiedSentCache?.get(uri);
    if(!memory||memory.folder.URI!==uri||localDbService().cachedDBForFolder(memory.folder))return null;
    const cached=memory.byKey.get(entry.key);
    return cached&&conversationKey(cached)===entry.key?cached:null;
  }catch{return null;}
}
function stopLocalJob(state){
  state.localGeneration=(state.localGeneration||0)+1;
  if(state.localTimer!=null){clearTimeout(state.localTimer);state.localTimer=null;}
  state.localBusy=false;state.localAttempt=null;
}
function cancelLocalLookup(state){
  stopLocalJob(state);state.localResult=null;state.localStatus='';state.localCoverage=null;
}
function removeLocalButton(state){state.localButton?.node.remove();state.localButton=null;}
// Debounced, foreground-only; no repeated scans from periodic UI refreshes.
function syncLocalConversation(state,isActive,delay=(fn)=>setTimeout(fn,350),loadSent=autoSentSnapshot){
  if(state.localNavigation)return;
  const target=localConversationTarget(state.tree,state.w);
  if(!isActive()||target?.kind!=='single'){
    if(state.localBusy)stopLocalJob(state);
    return;
  }
  if(state.localAttempt?.key===target.key&&state.localBusy)return;
  const sent=sentSummaryFolder(target.hdr.folder), warmed=sent&&state.unifiedSentCache?.get(sent.URI);
  if(warmed&&state.sentMemory?.folder.URI!==sent.URI){state.sentMemory=warmed;state.sentMemoryRevision=Math.max(state.sentMemoryRevision||0,warmed.revision||0);}
  let dbs;try{dbs=localDatabases(localDbService(),target.hdr,state.sentMemory,state.includeDrafts===true);}catch{state.localStatus='unavailable';return;}
  const coverage=dbs.map(db=>db._y26Coverage||db.folder.URI).sort();
  const sameResult=state.localResult?.entries.some(e=>e.key===target.key);
  if(sameResult){
    // A folder may have been opened since the first scan. Retry only for newly
    // available databases, not every UI refresh, and retain the earlier result.
    const prior=state.localCoverage||[];
    if(!coverage.some(uri=>!prior.includes(uri))){if(state.localBusy)stopLocalJob(state);return;}
    stopLocalJob(state);
  }else{
    if(state.localAttempt?.key===target.key&&state.localAttempt.view===target.view)return;
    cancelLocalLookup(state);
  }
  state.localAttempt={key:target.key,view:target.view};state.localBusy=true;
  const generation=state.localGeneration;
  const valid=()=>{
    if(state.localGeneration!==generation||!isActive())return false;
    const now=localConversationTarget(state.tree,state.w);
    return now?.kind==='single'&&now.key===target.key&&now.view===target.view;
  };
  state.localTimer=delay(async()=>{
    if(state.localGeneration!==generation)return;
    state.localTimer=null;
    try{
      if(!valid())return;
      try{await loadSent(state,target.hdr,valid);}catch{if(valid())state.autoSentStatus='summary unavailable';}
      if(!valid())return;
      const available=localDatabases(localDbService(),target.hdr,state.sentMemory,state.includeDrafts===true);
      const native=conversationSnapshot(state.tree,state.w);
      const nativeEntries=native?.key===target.key&&!native.collapsed?native.entries:[];
      const result=await collectLocalConversation(target.hdr,available,valid,undefined,nativeEntries,state.includeDrafts===true);
      if(result){result.sentDatabases=available.filter(db=>!!(db.folder.flags&Ci.nsMsgFolderFlags.SentMail)&&!db._y26SentMemory).length;result.sentMatches=result.entries.filter(e=>!!(e.hdr.folder.flags&Ci.nsMsgFolderFlags.SentMail)).length;result.truncated=result.truncated||available.some(db=>db._y26SentMemory===true);}
      if(!result||!valid())return;
      state.localCoverage=available.map(db=>db._y26Coverage||db.folder.URI);
      state.localResult=result;state.localStatus=result.truncated||!result.sentDatabases?'partial':'bounded match';
    }catch{if(valid())state.localStatus='unavailable';}
    finally{
      if(state.localGeneration===generation){
        state.localBusy=false;
        if(!valid())state.localAttempt=null;
        state.schedule?.();
      }
    }
  });
}
function localSnapshot(state){
  const target=localConversationTarget(state.tree,state.w), result=state.localResult;
  if(!result||target?.kind!=='single'||!result.entries.some(e=>e.key===target.key))return null;
  const native=conversationSnapshot(state.tree,state.w);
  const entriesById=new Map([[target.hdr.messageId,{key:target.key,hdr:target.hdr}]]);
  // Do not replace a valid native thread with a smaller partial local result.
  if(native&&!native.collapsed&&native.key===target.key){
    for(const e of native.entries)if(eligibleLocalFolder(e.hdr.folder,target.hdr.folder)&&!entriesById.has(e.hdr.messageId))entriesById.set(e.hdr.messageId,e);
  }
  for(const e of result.entries){
    if(isDraftFolder(e.hdr.folder))continue;
    const hdr=displayLocalHeader(state,e);
    if(hdr&&eligibleLocalFolder(hdr.folder,target.hdr.folder,state.includeDrafts===true)&&!entriesById.has(hdr.messageId)&&entriesById.size<CONVERSATION_LIMIT)entriesById.set(hdr.messageId,{key:e.key,hdr});
  }
  if(state.includeDrafts===true)for(const e of result.entries){
    if(!isDraftFolder(e.hdr.folder)||entriesById.has(e.hdr.messageId)||entriesById.size>=CONVERSATION_LIMIT)continue;
    const hdr=liveDraftFor(e,entriesById);if(hdr&&eligibleLocalFolder(hdr.folder,target.hdr.folder,true))entriesById.set(hdr.messageId,{key:e.key,hdr});
  }
  const entries=[...entriesById.values()].sort((a,b)=>a.hdr.date-b.hdr.date||(a.key<b.key?-1:a.key>b.key?1:0));
  if(entries.length<2)return null;
  return {...target,entries,collapsed:false,local:true};
}
// Never assume a native folder switch synchronously exposes the requested row.
// Only select a row after checking its full folder/message identity in the live view.
// Left conversation projection: only headers already available to the existing
// bounded lookup. Never modify native rowCount, selection mappings or folder membership.
function leftConversationIndex(state){
  const memory=state.sentMemory, live=state.leftNativeMemory, result=state.localResult, unified=state.unifiedSentCache;
  const size=(memory?.byKey?.size||0)+(live?.byKey?.size||0);
  const cached=state.leftIndexCache;
  if(cached&&cached.memory===memory&&cached.live===live&&cached.result===result&&cached.unified===unified&&cached.size===size)return cached.index;
  const byAccount=new Map();
  const add=hdr=>{
    const key=conversationKey(hdr),account=hdr?.folder?.server?.key;
    if(!key||!account||hdr.isKilled||!Number.isFinite(hdr.date)||!eligibleLocalFolder(hdr.folder,hdr.folder,state.includeDrafts===true))return;
    let index=byAccount.get(account);if(!index)byAccount.set(account,index={keys:new Set(),byId:new Map()});
    if(index.keys.has(key))return;index.keys.add(key);
    const entry={hdr,key,ids:referenceIds(hdr)};
    for(const id of entry.ids){let bucket=index.byId.get(id);if(!bucket)index.byId.set(id,bucket=[]);bucket.push(entry);}
  };
  for(const h of memory?.byKey?.values()||[])add(h);
  for(const h of live?.byKey?.values()||[])add(h);
  for(const m of unified?.values()||[])if(m.folder.URI!==memory?.folder.URI&&m.folder.URI!==live?.folder.URI)for(const h of m.byKey.values())add(h);
  for(const e of result?.entries||[])add(e.hdr);
  state.leftIndexCache={memory,live,result,unified,size,index:byAccount};
  return byAccount;
}
// For a Sent view, look in the same account's already-open Inbox instead of
// warming Sent again. Do not use the approved Sent .msf reader for Inbox.
function inboxCounterpart(folder){
  try{
    const inbox=folder.server.rootFolder.getFolderWithFlags(Ci.nsMsgFolderFlags.Inbox);
    return inbox&&(inbox.flags&Ci.nsMsgFolderFlags.Inbox)&&inbox.URI!==folder.URI&&eligibleLocalFolder(inbox,folder)?inbox:null;
  }catch{return null;}
}
// Prioritize ancestors of visible Sent roots, including older messages beyond
// the reverse-enumeration window. This uses only native header references and
// the existing open DB; no body reads or persistent index.
function visibleSentReferences(tree,folder){
  const ids=new Set();let inspected=0;
  try{
    const view=tree.view,bounds=tree.getBoundingClientRect(),top=bounds.top+(tree.clientTop||0),bottom=Math.min(bounds.bottom,top+(tree.clientHeight||bounds.height));
    for(const row of tree.querySelectorAll(ROW)){
      if(ids.size>=128||inspected>=32)break;
      const r=row.getBoundingClientRect(),i=row.index;
      if(r.height<=0||r.bottom<=top||r.top>=bottom||!Number.isInteger(i)||i<0||i>=view.rowCount||(view.getFlagsAt(i)&0x20000000))continue;
      const hdr=view.getMsgHdrAt(i);
      if(!conversationKey(hdr)||hdr.folder.URI!==folder.URI||hdr.isKilled)continue;
      inspected++;
      for(const id of referenceIds(hdr)){if(id!==hdr.messageId)ids.add(id);if(ids.size>=128)break;}
      const thread=view.getThreadContainingMsgHdr(hdr),count=thread?.numChildren;
      if(!Number.isInteger(count)||count<1||count>CONVERSATION_LIMIT)continue;
      for(let n=0;n<count&&inspected<32&&ids.size<128;n++){
        const child=thread.getChildHdrAt(n);
        if(!conversationKey(child)||child.folder.URI!==folder.URI||child.isKilled||conversationKey(child)===conversationKey(hdr))continue;
        inspected++;
        for(const id of referenceIds(child)){if(id!==child.messageId)ids.add(id);if(ids.size>=128)break;}
      }
    }
  }catch{}
  return ids;
}
// One bounded foreground warm-up. Inbox snapshots are scoped to the Sent view;
// existing Sent snapshots and the Unified Inbox path retain their behavior.
function warmLeftConversation(state,isActive){
  const {w,tree}=state;
  if(state.leftNativeMemory?.incoming&&(state.leftNativeMemory.view!==tree.view||state.leftNativeMemory.sourceURI!==w.gFolder?.URI)){
    state.leftNativeMemory=null;state.leftInboxStatus=null;
  }
  if(tree.classList?.contains('is-unified'))return warmUnifiedSent(state,isActive).catch(()=>{});
  clearUnifiedSent(state);
  if(!isActive()||!w.gViewWrapper?.showThreaded||w.gViewWrapper.showGroupedBySort||tree.getAttribute('rows')!=='thread-card')return;
  let folder=w.gFolder;
  try{if(!eligibleLocalFolder(folder,folder)&&Number.isInteger(tree.selectedIndex)&&tree.selectedIndex>=0&&tree.selectedIndex<tree.view.rowCount)folder=tree.view.getMsgHdrAt(tree.selectedIndex)?.folder;}catch{return;}
  if(!eligibleLocalFolder(folder,folder))return;
  const incoming=!!(folder.flags&Ci.nsMsgFolderFlags.SentMail);
  if(!incoming)state.leftInboxStatus=null;
  const counterpart=incoming?inboxCounterpart(folder):sentSummaryFolder(folder);
  if(!counterpart){if(incoming)state.leftInboxStatus='no eligible Inbox';return;}
  if(state.leftNativeMemory?.folder.URI!==counterpart.URI)state.leftNativeMemory=null;
  if(!incoming&&state.sentMemory?.folder.URI===counterpart.URI){state.leftNativeMemory=null;return;}
  if(state.leftNativeMemory?.folder.URI===counterpart.URI||state.leftWarmJob||state.localBusy||incoming&&state.sentMemoryJob)return;
  let db;try{db=localDbService().cachedDBForFolder(counterpart);}catch{if(incoming)state.leftInboxStatus='Inbox unavailable';return;}
  // Warm only from a summary already open in the host; never read a closed folder's .msf.
  if(db?.summaryValid!==true){if(incoming)state.leftInboxStatus=db?'Inbox summary invalid':'Inbox DB not open';return;}
  const attempt=state.leftWarmAttempt;
  if(attempt?.uri===counterpart.URI&&attempt.view===tree.view&&attempt.sourceURI===folder.URI&&attempt.live===!!db)return;
  state.leftWarmAttempt={uri:counterpart.URI,view:tree.view,sourceURI:folder.URI,live:!!db};
  const job={view:tree.view,folderURI:w.gFolder?.URI};state.leftWarmJob=job;
  if(incoming)state.leftInboxStatus='matching';
  const valid=()=>state.leftWarmJob===job&&isActive()&&tree.view===job.view&&w.gFolder?.URI===job.folderURI&&!state.localBusy;
  (async()=>{
    try{
      if(db.summaryValid!==true)return;
      const memory={folder:counterpart,byKey:new Map(),chars:0,incoming,view:job.view,sourceURI:job.folderURI};
      let scanned=0,limited=false;
      const add=hdr=>{
        if(incoming&&typeof hdr?.flags==='number'&&(hdr.flags&(0x00000008|0x00200000)))return;
        const h=copySentHeader(hdr,counterpart);if(!h)return;
        const key=conversationKey(h);if(memory.byKey.has(key))return;
        const cost=h.mime2DecodedAuthor.length+h.mime2DecodedSubject.length+(h.recipients?.length||0)+[...referenceIds(h)].reduce((a,b)=>a+b.length,0);
        if(memory.chars+cost>SENT_MEMORY_CHARS){limited=true;return;}
        memory.chars+=cost;memory.byKey.set(key,h);
      };
      if(incoming&&typeof db.getMsgHdrForMessageID==='function'){
        let started=Date.now();
        for(const id of visibleSentReferences(tree,folder)){
          if(!valid()||db.summaryValid!==true||limited||scanned>=SENT_MEMORY_LIMIT)break;
          scanned++;
          try{const h=db.getMsgHdrForMessageID(id);if(h?.messageId===id)add(h);}catch{}
          if(scanned%8===0||Date.now()-started>=8){await new Promise(resolve=>setTimeout(resolve,0));started=Date.now();}
        }
      }
      if(!valid()||db.summaryValid!==true)return;
      const e=db.reverseEnumerateMessages();
      while(valid()&&db.summaryValid===true&&!limited&&scanned<SENT_MEMORY_LIMIT&&e.hasMoreElements()){
        const start=Date.now();
        for(let n=0;n<32&&valid()&&!limited&&scanned<SENT_MEMORY_LIMIT&&e.hasMoreElements();n++){
          scanned++;add(e.getNext());
          if(Date.now()-start>=8)break;
        }
        await new Promise(resolve=>setTimeout(resolve,0));
      }
      memory.limited=limited||e.hasMoreElements();
      if(valid()&&db.summaryValid===true&&(incoming||state.sentMemory?.folder.URI!==counterpart.URI)){
        state.leftNativeMemory=memory;
        if(incoming)state.leftInboxStatus=memory.limited?'Inbox bounded match':'Inbox matched';
      }
    }catch{if(incoming&&valid())state.leftInboxStatus='Inbox unavailable';}finally{if(state.leftWarmJob===job){const finished=valid();state.leftWarmJob=null;if(!finished){state.leftWarmAttempt=null;if(incoming)state.leftInboxStatus='cancelled';}state.schedule?.();}}
  })();
}
// Unified projection: discover only foreground visible real accounts. One job at a
// time; snapshots are scoped to the current view and bounded across accounts.
const UNIFIED_SENT_ACCOUNTS=8, UNIFIED_SENT_HEADERS=6000, UNIFIED_SENT_CHARS=6000000;
function clearUnifiedSent(state){
  state.unifiedSentJob=null;state.unifiedSentView=null;state.unifiedSentFolder=null;
  state.unifiedSentCache=null;state.unifiedSentAttempts=null;
}
function visibleUnifiedSentFolders(tree){
  const folders=new Map(),bounds=tree.getBoundingClientRect();
  const top=bounds.top+(tree.clientTop||0),bottom=Math.min(bounds.bottom,top+(tree.clientHeight||bounds.height));
  for(const row of tree.querySelectorAll(ROW))try{
    const r=row.getBoundingClientRect(),i=row.index;
    if(r.bottom<=top||r.top>=bottom||r.height<=0||!Number.isInteger(i)||i<0||i>=tree.view.rowCount||(tree.view.getFlagsAt(i)&0x20000000))continue;
    const folder=tree.view.getMsgHdrAt(i)?.folder;
    if(!eligibleLocalFolder(folder,folder))continue;
    const sent=sentSummaryFolder(folder);
    if(sent&&!folders.has(sent.URI))folders.set(sent.URI,{folder,sent});
    if(folders.size>=UNIFIED_SENT_ACCOUNTS)break;
  }catch{}
  return folders;
}
function unifiedSentUsage(cache){
  let headers=0,chars=0;for(const m of cache?.values()||[]){headers+=m.byKey.size;chars+=m.chars||0;}
  return {headers,chars};
}
async function warmUnifiedSent(state,isActive,serviceFactory=localDbService,yieldTask=()=>new Promise(resolve=>setTimeout(resolve,0))){
  const {w,tree}=state;
  if(state.unifiedSentView!==tree.view||state.unifiedSentFolder!==w.gFolder?.URI){
    clearUnifiedSent(state);state.unifiedSentView=tree.view;state.unifiedSentFolder=w.gFolder?.URI;
    state.unifiedSentCache=new Map();state.unifiedSentAttempts=new Set();
  }
  if(!isActive()||!w.gViewWrapper?.showThreaded||w.gViewWrapper.showGroupedBySort||tree.getAttribute('rows')!=='thread-card'||state.localBusy||state.leftWarmJob||state.unifiedSentJob)return;
  const cache=state.unifiedSentCache, attempts=state.unifiedSentAttempts, usage=unifiedSentUsage(cache);
  if(attempts.size>=UNIFIED_SENT_ACCOUNTS||usage.headers>=UNIFIED_SENT_HEADERS||usage.chars>=UNIFIED_SENT_CHARS)return;
  const folders=visibleUnifiedSentFolders(tree);
  const service=serviceFactory();
  let next=null;
  for(const {sent} of folders.values()){
    if(attempts.has(sent.URI)||state.sentMemory?.folder.URI===sent.URI||state.leftNativeMemory?.folder.URI===sent.URI)continue;
    let db;try{db=service.cachedDBForFolder(sent);if(db?.summaryValid!==true)continue;}catch{continue;}
    // A closed account must not block another visible, already-open account.
    next={sent,db};break;
  }
  if(!next)return;
  const {sent,db}=next,job={};state.unifiedSentJob=job;
  const valid=()=>state.unifiedSentJob===job&&state.unifiedSentView===tree.view&&state.unifiedSentFolder===w.gFolder?.URI&&tree.classList.contains('is-unified')&&isActive()&&!state.localBusy;
  let completed=false;
  try{
    if(db.summaryValid!==true){completed=true;return;}
    const memory={folder:sent,byKey:new Map(),byId:new Map(),chars:0,limited:false,source:'native',revision:1};
    {
      const e=db.reverseEnumerateMessages();let scanned=0;
      while(valid()&&scanned<SENT_MEMORY_LIMIT&&e.hasMoreElements()){
        const start=Date.now();
        for(let n=0;n<32&&scanned<SENT_MEMORY_LIMIT&&e.hasMoreElements();n++){
          scanned++;const h=copySentHeader(e.getNext(),sent);
          if(h){const cost=h.mime2DecodedAuthor.length+h.mime2DecodedSubject.length+(h.recipients?.length||0)+h.messageId.length+[...referenceIds(h)].reduce((a,b)=>a+b.length,0);
            if(memory.chars+cost>SENT_MEMORY_CHARS){memory.limited=true;break;}
            const key=conversationKey(h);if(!memory.byKey.has(key)){memory.byKey.set(key,h);memory.chars+=cost;if(!memory.byId.has(h.messageId))memory.byId.set(h.messageId,h);}}
          if(Date.now()-start>=8)break;
        }
        if(memory.limited)break;await yieldTask();
      }
      memory.limited=memory.limited||e.hasMoreElements();
    }
    if(!valid())return;
    completed=true;
    if(memory?.folder.URI===sent.URI&&memory.byKey.size&&usage.headers+memory.byKey.size<=UNIFIED_SENT_HEADERS&&usage.chars+memory.chars<=UNIFIED_SENT_CHARS){
      state.unifiedSentCache=new Map(cache).set(sent.URI,memory);
    }
  }catch{completed=valid();}finally{
    if(state.unifiedSentJob===job){state.unifiedSentJob=null;if(completed)attempts.add(sent.URI);state.schedule?.();}
  }
}
function leftConversationEntries(view,hdr,index,includeDrafts=false){
  const key=conversationKey(hdr),account=hdr?.folder?.server?.key, graph=index?.get(account);
  if(!key||!eligibleLocalFolder(hdr.folder,hdr.folder))return null;
  const native=new Map([[hdr.messageId,{hdr,key}]]);
  try{
    const thread=view.getThreadContainingMsgHdr(hdr),count=thread?.numChildren;
    if(!Number.isInteger(count)||count<1||count>CONVERSATION_LIMIT)return null;
    // The conversation control belongs to the native root, never each expanded child.
    if(count>1&&conversationKey(thread.getChildHdrAt(0))!==key)return null;
    for(let i=0;i<count;i++){
      const h=thread.getChildHdrAt(i),k=conversationKey(h);
      if(!k||h.isKilled||isDraftFolder(h.folder)||!Number.isFinite(h.date)||h.folder.server.key!==account)return null;
      if(!native.has(h.messageId))native.set(h.messageId,{hdr:h,key:k});
    }
  }catch{return null;}
  const matched=new Map(native),pending=[],seen=new Set();
  // Native-only roots use the same list; no new DB scan or index.
  if(!graph)return native.size>1?{key,entries:[...native.values()].sort((a,b)=>a.hdr.date-b.hdr.date||a.key.localeCompare(b.key)),limited:false}:null;
  for(const e of native.values())for(const id of referenceIds(e.hdr))pending.push(id);
  let steps=0,limited=false;
  for(let i=0;i<pending.length;i++){
    const id=pending[i];if(seen.has(id))continue;seen.add(id);
    for(const e of graph.byId.get(id)||[]){
      if(++steps>8192){limited=true;break;}
      if(isDraftFolder(e.hdr.folder)||matched.has(e.hdr.messageId)||!eligibleLocalFolder(e.hdr.folder,hdr.folder))continue;
      if(matched.size>=CONVERSATION_LIMIT){limited=true;break;}
      matched.set(e.hdr.messageId,e);for(const ref of e.ids)if(!seen.has(ref))pending.push(ref);
    }
    if(limited)break;
  }
  if(includeDrafts){
    // Drafts are leaves: only an exact reference to a matched non-draft message qualifies.
    const draftCandidates=new Map();
    draftSearch: for(const e of matched.values())for(const d of graph.byId.get(e.hdr.messageId)||[]){
      if(++steps>8192){limited=true;break draftSearch;}
      if(isDraftFolder(d.hdr.folder)&&d.hdr.messageId!==e.hdr.messageId)draftCandidates.set(d.key,d);
    }
    for(const d of draftCandidates.values()){
      if(matched.has(d.hdr.messageId)||!eligibleLocalFolder(d.hdr.folder,hdr.folder,true))continue;
      const live=liveDraftFor(d,matched);if(!live)continue;
      if(matched.size>=CONVERSATION_LIMIT){limited=true;break;}
      matched.set(d.hdr.messageId,{...d,hdr:live});
    }
  }
  if(![...matched.values()].some(e=>!native.has(e.hdr.messageId)&&e.hdr.folder.URI!==hdr.folder.URI))return native.size>1?{key,entries:[...native.values()].sort((a,b)=>a.hdr.date-b.hdr.date||a.key.localeCompare(b.key)),limited:false}:null;
  return {key,entries:[...matched.values()].sort((a,b)=>a.hdr.date-b.hdr.date||a.key.localeCompare(b.key)),limited};
}
function leftRowConversation(state,row,index){
  try{
    const {tree,w}=state,view=tree.view;
    if(!w.gViewWrapper?.showThreaded||w.gViewWrapper.showGroupedBySort||isIndexedConversationView(w.gViewWrapper)||!Number.isInteger(row.index)||row.index<0||row.index>=view.rowCount||(view.getFlagsAt(row.index)&0x20000000))return null;
    const hdr=view.getMsgHdrAt(row.index);
    if(!index?.has(hdr?.folder?.server?.key)&&!row.classList?.contains('children'))return null;
    return leftConversationEntries(view,hdr,index,state.includeDrafts===true);
  }catch{return null;}
}
function closeLeftConversation(state){
  const p=state.leftPopup;if(!p)return;state.leftPopup=null;
  p.node.remove();p.button?.setAttribute('aria-expanded','false');
  state.w.removeEventListener('pointerdown',p.outside,true);state.w.removeEventListener('keydown',p.escape,true);
}
function editConversationDraft(state,entry){
  if(state.includeDrafts!==true||state.navigationActive?.()===false)return false;
  try{
    const hdr=liveDraftFor(entry),owner=state.owner;
    if(!hdr||!isDraftFolder(hdr.folder)||!eligibleLocalFolder(hdr.folder,hdr.folder,true)||typeof owner?.ComposeMessage!=='function')return false;
    const uri=hdr.folder.getUriForMsg(hdr);
    if(typeof uri!=='string'||!uri||Number(/#(\d+)(?:\?|$)/.exec(uri)?.[1])!==hdr.messageKey)return false;
    // Native ComposeMessage checks only numeric draft keys in existing windows.
    // Fail closed on a collision with a different URI; never focus the wrong draft.
    for(const win of Services.wm.getEnumerator('')){
      const open=win.document?.defaultView?.gMsgCompose?.compFields?.draftId;
      if(open&&open!==uri&&/#(\d+)/.exec(open)?.[1]===/#(\d+)/.exec(uri)?.[1])return false;
    }
    Promise.resolve(owner.ComposeMessage(Ci.nsIMsgCompType.Draft,Ci.nsIMsgCompFormat.Default,hdr.folder,[uri])).catch(()=>{});
    return true;
  }catch{return false;}
}
function openLeftEntry(state,row,expectedKey,targetKey,event){
  if(!event?.isTrusted||event.button!==0||state.navigationActive?.()===false)return false;
  const {tree,w}=state;
  if(!row.isConnected||!tree.contains(row)||w.mailContextMenu?.selectionIsOverridden)return false;
  const fresh=leftRowConversation(state,row,leftConversationIndex(state));
  if(fresh?.key!==expectedKey)return false;
  const entry=fresh.entries.find(e=>e.key===targetKey);if(!entry)return false;
  if(isDraftFolder(entry.hdr.folder))return editConversationDraft(state,entry);
  let hdr=displayLocalHeader(state,entry);
  if(!hdr)try{if(!localDbService().cachedDBForFolder(entry.hdr.folder))hdr=state.leftNativeMemory?.byKey.get(entry.key);}catch{}
  if(!hdr||conversationKey(hdr)!==entry.key)return false;
  // Same validated native navigation job used by the reading pane. No synthetic rows.
  try{
    const view=tree.view,sourceFolder=w.gFolder?.URI;
    let i=-1;try{if(!hdr._y26SentMemory)i=view.findIndexOfMsgHdr(hdr,false);}catch{}
    const inView=Number.isInteger(i)&&i>=0&&i<view.rowCount&&conversationKey(view.getMsgHdrAt(i))===entry.key;
    const switchFolder=!inView&&sourceFolder!==hdr.folder.URI;
    if(switchFolder&&typeof w.displayFolder!=='function')return false;
    cancelLocalNavigation(state);
    state.localNavigation={entry:{key:entry.key,hdr},folder:hdr.folder.URI,sourceFolder,switchFolder,deadline:Date.now()+2500};
    state.localNavigationStatus='pending';
    if(switchFolder)w.displayFolder(hdr.folder.URI);
    if(advanceLocalNavigation(state))return true;
    state.schedule?.();return !!state.localNavigation;
  }catch{cancelLocalNavigation(state);return false;}
}
// Popup-only participants, never Cc/Bcc or an account/address-book lookup by address.
function popupParticipants(headers,mailServices){
  try{
    const identities=mailServices.accounts.allIdentities;
    if(!Array.isArray(identities))return null;
    const own=new Set(identities.map(i=>String(i.email||'').trim().toLowerCase()).filter(Boolean));
    // If own identities cannot be established, omit the summary instead of guessing.
    if(!own.size)return null;
    const parser=mailServices.headerParser,people=new Map();
    const clean=v=>String(v||'').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').trim();
    for(const {author,to} of headers){
      for(const raw of [author,to]){
        if(!raw||raw.length>TO_HEADER_LIMIT)continue;
        let addresses;try{addresses=parser.parseEncodedHeaderW(raw);}catch{continue;}
        if(!Array.isArray(addresses))continue;
        for(const a of addresses){
          const email=clean(a.email),name=clean(a.name),key=email.toLowerCase();
          if(!email.includes('@')||own.has(key))continue;
          const previous=people.get(key);
          if(!previous||!previous.name&&name)people.set(key,{email,name});
        }
      }
    }
    const values=[...people.values()];if(!values.length)return null;
    return {label:(values[0].name||values[0].email).slice(0,512),extra:values.length-1,title:values.map(a=>a.name?`${a.name} <${a.email}>`:a.email).join('\n').slice(0,4096)};
  }catch{return null;}
}
// Popup metadata lookup only: never request a body, open a DB, or parse HTML.
function leftPopupMetadata(state,entry,settings){
  const h=currentLocalHeader(entry)||entry.hdr;
  const flags=typeof h.flags==='number'?h.flags:null;
  const status=[];
  for(const [bit,label,icon] of [[0x10000000,'Attachment','attachment'],[2,'Replied','reply'],[0x1000,'Forwarded','forward']])if(flags!==null&&(flags&bit))status.push({label,icon});
  const author=String(h.mime2DecodedAuthor||'').slice(0,512);
  let sent=!!(h.folder.flags&Ci.nsMsgFolderFlags.SentMail),sentCopy=null;
  if(!sent&&!isDraftFolder(h.folder)){
    const graph=leftConversationIndex(state).get(h.folder.server.key);
    sentCopy=(graph?.byId.get(h.messageId)||[]).find(e=>e.hdr.messageId===h.messageId&&(e.hdr.folder.flags&Ci.nsMsgFolderFlags.SentMail));
    sent=!!sentCopy;
  }
  const direction=isDraftFolder(h.folder)?'draft':sent?'sent':'received';
  let rawAuthor=author;try{rawAuthor=boundedTo(h.author)||author;}catch{}
  return {direction,participants:{author:rawAuthor,to:headerTo(h)|| (sentCopy?headerTo(sentCopy.hdr):'')},authorFull:author,author:settings?.senderNameOnly?(senderName(author)||author):author,subject:String(h.mime2DecodedSubject||'').slice(0,512)||'(No subject)',read:messageReadState(h),status,cached:h._y26SentMemory===true};
}
function showLeftConversation(state,row,button,event){
  if(!event.isTrusted||event.button!==0||!button.isConnected||state.navigationActive?.()===false)return;
  const {tree,w}=state,doc=w.document;
  if(state.leftPopup?.button===button){closeLeftConversation(state);return;}
  closeLeftConversation(state);
  const result=leftRowConversation(state,row,leftConversationIndex(state));
  if(!result||button._y26Key!==result.key)return;
  const el=(tag,cls,text)=>{const n=doc.createElementNS('http://www.w3.org/1999/xhtml',tag);n.className=cls;if(text!==undefined)n.textContent=text;return n;};
  const icon=(name)=>{
    const paths={close:'M6.5 6.5L17.5 17.5M17.5 6.5L6.5 17.5',attachment:'M8 14L14.2 7.8Q16 6 17.8 7.8Q19.4 9.4 17.7 11.1L10.2 18.6Q7.2 21.4 4.4 18.6Q1.7 15.9 4.5 13.1L13.1 4.5',reply:'M9.5 4.5L3.5 10.5L9.5 16.5M4 10.5H14Q20.5 10.5 20.5 18.5',forward:'M14.5 4.5L20.5 10.5L14.5 16.5M20 10.5H10Q3.5 10.5 3.5 18.5',received:'M17.5 6.5L6.5 17.5M6.5 9V17.5H15',sent:'M6.5 17.5L17.5 6.5M9 6.5H17.5V15',draft:'M12.5 4.5H5.5V19.5H19V12.5M10 14.5L11 11.5L18 4.5L20.5 7L13.5 14ZM16.5 6L19 8.5',users:'M1.8 20V18Q1.8 14 7.5 14Q13.2 14 13.2 18V20M7.5 11.5A3.5 3.5 0 1 1 7.5 4.5A3.5 3.5 0 1 1 7.5 11.5ZM16.8 14Q22.2 14 22.2 18V20M16.8 11.5A3.1 3.1 0 1 1 16.8 5.3A3.1 3.1 0 1 1 16.8 11.5Z'};
    const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');const path=doc.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d',paths[name]);svg.append(path);return svg;
  };
  const node=el('section','y26-left-popup');node.setAttribute('aria-label','Conversation messages');node.setAttribute('role','dialog');
  const root=result.entries.find(e=>e.key===result.key)||result.entries[0];
  const title=el('div','y26-left-heading');const heading=el('div','y26-left-heading-text');
  const topic=el('div','y26-left-topic',String(root.hdr.mime2DecodedSubject||'').slice(0,512)||'(No subject)');topic.title=topic.textContent;
  const settings={senderNameOnly:button._y26SenderNameOnly};
  const metadata=result.entries.map(entry=>leftPopupMetadata(state,entry,settings));
  const summary=el('div','y26-left-summary');summary.append(el('span','y26-left-total',`${result.entries.length}${result.limited?'+':''} messages`));
  let participants=null;try{participants=popupParticipants(metadata.map(d=>d.participants),ChromeUtils.importESModule('resource:///modules/MailServices.sys.mjs').MailServices);}catch{}
  if(participants){const group=el('span','y26-left-participants');group.title=participants.title;group.append(icon('users'),el('span','y26-left-participant-name',participants.label));if(participants.extra)group.append(el('span','y26-left-extra',`+${participants.extra}`));summary.append(group);}
  heading.append(topic,summary);title.append(heading);
  const dismiss=el('button','y26-left-close');dismiss.type='button';dismiss.setAttribute('aria-label','Close conversation list');dismiss.title='Close conversation list';dismiss.append(icon('close'));
  dismiss.addEventListener('click',e=>{e.stopPropagation();closeLeftConversation(state);button.focus?.();});title.append(dismiss);node.append(title);
  const list=el('div','y26-left-list');node.append(list);
  const dateContext=relativeDateContext(new Date(),Services.locale?.regionalPrefsLocales?.[0]||Services.locale?.appLocaleAsBCP47,button._y26TimeMode);
  for(const [index,entry] of result.entries.entries()){
    const h=entry.hdr,item=el('button','y26-left-item');item.type='button';
    const data=metadata[index];
    item.dataset.y26Direction=data.direction;item.dataset.y26Read=data.read===null?'unknown':data.read?'read':'unread';
    const author=el('span','y26-left-author');
    const name=el('span','y26-left-person',data.author||'Unknown sender');
    author.append(name);author.title=data.authorFull||name.textContent;
    if(data.read===false)item.setAttribute('aria-description','Unread');
    const date=el('span','y26-left-date',relativeDateText(h.date,dateContext));
    const subject=el('span','y26-left-subject',data.subject);subject.title=data.subject;
    const meta=el('span','y26-left-meta');
    const direction=el('span','y26-left-direction');direction.append(icon(data.direction),el('span','',({received:'Received',sent:'Sent',draft:'Draft'})[data.direction]));meta.append(direction);
    for(const status of data.status){const indicator=el('span','y26-left-status');indicator.title=status.label;indicator.setAttribute('aria-label',status.label);indicator.append(icon(status.icon));meta.append(indicator);}
    item.append(author,date,subject,meta);
    if(entry.key===result.key)item.dataset.y26Root='true';
    item.addEventListener('click',e=>{e.stopPropagation();closeLeftConversation(state);openLeftEntry(state,row,result.key,entry.key,e);});list.append(item);
  }
  const r=button.getBoundingClientRect(),t=tree.getBoundingClientRect();
  const width=Math.min(Math.max(240,t.width-12),520,Math.max(1,w.innerWidth-16)),left=Math.max(8,Math.min(t.left+6,w.innerWidth-width-8));
  node.style.setProperty('inline-size',width+'px');node.style.setProperty('left',left+'px');
  doc.body.append(node);const height=node.getBoundingClientRect().height;
  node.style.setProperty('top',Math.max(8,Math.min(r.bottom+8,w.innerHeight-height-8))+'px');
  button.setAttribute('aria-expanded','true');
  const outside=e=>{if(!node.contains(e.target)&&!button.contains(e.target))closeLeftConversation(state);};
  const escape=e=>{if(e.key==='Escape'){e.stopPropagation();closeLeftConversation(state);button.focus?.();}};
  state.leftPopup={node,button,row,key:result.key,view:tree.view,outside,escape};
  w.addEventListener('pointerdown',outside,true);w.addEventListener('keydown',escape,true);
}
function paintLeftCount(state,row,card,dynamic,result,settings){
  const old=dynamic?.querySelector(':scope > .y26-cross-count');
  const unavailable=dynamic?.querySelector(':scope > .y26-cross-unavailable');
  unavailable?.remove();
  if(!result||!dynamic){if(state.leftPopup?.button===old)closeLeftConversation(state);old?.remove();assign(card,'data-y26-cross-thread','');return;}
  assign(card,'data-y26-cross-thread','true');
  let button=old;
  if(!button){
    button=dynamic.ownerDocument.createElementNS('http://www.w3.org/1999/xhtml','button');button.type='button';button.className='thread-card-button y26-cross-count';button.setAttribute('aria-expanded','false');
    button.addEventListener('pointerdown',e=>e.stopPropagation());
    button.addEventListener('mousedown',e=>e.stopPropagation());
    button.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();showLeftConversation(state,row,button,e);});
    dynamic.appendChild(button);
  }
  if(button._y26Key!==result.key&&state.leftPopup?.button===button)closeLeftConversation(state);
  button._y26Key=result.key;button._y26TimeMode=settings?.timeMode;button._y26SenderNameOnly=settings?.senderNameOnly;
  const label=String(result.entries.length)+(result.limited?'+':'');
  if(button.textContent!==label)button.textContent=label;
  assign(button,'data-y26-count-length',String(label.length));
  button.title=`${label} conversation messages · Open message list`;
  button.setAttribute('aria-label',button.title);
}

// The popup count remains independent; only genuine native expandable roots
// receive the inline control. Never derive expandability from a popup count.
function inlineConversationTarget(state,row){
  try{
    const {tree,w}=state,view=tree.view,index=row.index;
    if(!tree.isConnected||!row.isConnected||!tree.contains(row)||
       tree.getAttribute('rows')!=='thread-card'||!tree.classList.contains('y26-roomy-cards')||
       !w.gViewWrapper?.showThreaded||w.gViewWrapper.showGroupedBySort||isIndexedConversationView(w.gViewWrapper)||
       w.matchMedia('(forced-colors: active)').matches||
       !Number.isInteger(index)||index<0||index>=view.rowCount||
       !row.classList.contains('children')||!view.isContainer(index)||
       (view.getFlagsAt(index)&0x20000000)||
       (row.getAttribute('data-properties')||'').split(/\s+/).some(p=>p==='dummy'||p==='junk')||
       typeof tree.expandRowAtIndex!=='function'||typeof tree.collapseRowAtIndex!=='function')return null;
    const key=conversationKey(view.getMsgHdrAt(index));
    return key?{view,index,key,expanded:!!view.isContainerOpen(index)}:null;
  }catch{return null;}
}
function paintInlineConversationToggle(state,row,card,cross){
  const head=card?.querySelector('.thread-card-column:not(.read-status-column) > .thread-card-row');
  if(!head)return;
  let button=head.querySelector(':scope > .y26-thread-toggle');
  const target=cross&&inlineConversationTarget(state,row);
  if(!target||target.key!==cross.key){button?.remove();return;}
  if(!button){
    const doc=head.ownerDocument;
    button=doc.createElementNS('http://www.w3.org/1999/xhtml','button');
    button.type='button';button.className='y26-thread-toggle';button.tabIndex=0;
    const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    const path=doc.createElementNS('http://www.w3.org/2000/svg','path');svg.append(path);button.append(svg);
    let down=null;
    button.addEventListener('pointerdown',e=>{e.stopPropagation();down=e.isTrusted&&e.button===0?inlineConversationTarget(state,row):null;});
    button.addEventListener('mousedown',e=>{e.stopPropagation();e.preventDefault();});
    for(const type of ['keydown','keypress','keyup'])button.addEventListener(type,e=>{if(e.key==='Enter'||e.key===' ')e.stopPropagation();});
    button.addEventListener('dblclick',e=>{e.preventDefault();e.stopPropagation();});
    button.addEventListener('click',e=>{
      e.preventDefault();e.stopPropagation();
      const expected=e.detail===0?button._y26Target:down;down=null;
      const current=inlineConversationTarget(state,row);
      if(!e.isTrusted||e.button!==0||!button.isConnected||!expected||!current||
         expected.view!==current.view||expected.key!==current.key||
         button._y26Target?.key!==current.key||state.navigationActive?.()===false||
         state.w.mailContextMenu?.selectionIsOverridden)return;
      // Invalidate an older row-click retry, not native selection events.
      state.inlineToggleEpoch=(state.inlineToggleEpoch||0)+1;
      const focused=doc.activeElement===button;
      try{
        if(current.expanded)state.tree.collapseRowAtIndex(current.index);
        else state.tree.expandRowAtIndex(current.index);
        // Native methods may recycle the row synchronously. Restore keyboard
        // focus to the same verified root on the next existing render pass.
        if(focused)state.inlineToggleFocus={view:current.view,key:current.key};
        state.schedule?.();
      }catch{}
    });
    head.append(button);
  }
  button._y26Target=target;
  const label=target.expanded?'Collapse conversation':'Expand conversation';
  if(button.title!==label){button.title=label;button.setAttribute('aria-label',label);}
  if(button.getAttribute('aria-expanded')!==String(target.expanded)){
    button.setAttribute('aria-expanded',String(target.expanded));
    button.querySelector('path').setAttribute('d',target.expanded?'M5 20V4m-3 3 3-3 3 3M12 5h9M12 12h9M12 19h9':'M5 4v16m-3-3 3 3 3-3M12 5h9M12 12h9M12 19h9');
  }
  const pending=state.inlineToggleFocus;
  if(pending?.view===target.view&&pending.key===target.key){
    state.inlineToggleFocus=null;
    const doc=head.ownerDocument,focused=doc.activeElement;
    if(!focused||focused===doc.body||focused===state.tree||focused===button)button.focus?.({preventScroll:true});
  }
}

function cancelLocalNavigation(state,status='cancelled'){if(state.localNavigation){state.localNavigation=null;state.localNavigationStatus=status;}}
function advanceLocalNavigation(state,now=Date.now()){
  const job=state.localNavigation;
  if(!job)return false;
  const {tree,w}=state;
  try{
    if(now>job.deadline){cancelLocalNavigation(state,'timeout');return false;}
    if(state.conversationRetryCancelled||w.closed||tree.isConnected===false||state.navigationActive?.()===false||w.mailContextMenu?.selectionIsOverridden){cancelLocalNavigation(state);return false;}
    const folder=w.gFolder?.URI;
    if(job.switchFolder&&folder!==job.folder){
      if(folder!==job.sourceFolder&&folder!=null)cancelLocalNavigation(state);
      return false;
    }
    const view=tree.view;
    if(!view||typeof view.findIndexOfMsgHdr!=='function')return false;
    const hdr=currentLocalHeader(job.entry);
    if(!hdr){if(job.entry.hdr._y26SentMemory){try{if(!localDbService().cachedDBForFolder(job.entry.hdr.folder))return false;}catch{}}cancelLocalNavigation(state,'target unavailable');return false;}
    const locate=()=>{
      const index=view.findIndexOfMsgHdr(hdr,true);
      return Number.isInteger(index)&&index>=0&&index<view.rowCount&&tree.view===view&&conversationKey(view.getMsgHdrAt(index))===job.entry.key?index:-1;
    };
    let index=locate();if(index<0)return false;
    if(view.isContainer(index)&&!view.isContainerOpen(index)){
      if(typeof tree.expandRowAtIndex!=='function')return false;
      tree.expandRowAtIndex(index);index=locate();
      if(index<0||view.isContainer(index)&&!view.isContainerOpen(index))return false;
    }
    // Stop before dispatching any native selection events. A later user choice
    // must never be overwritten by this navigation job.
    cancelLocalNavigation(state,'selecting row');
    const same=tree.selectedIndex===index;
    tree.selectedIndex=index;tree.currentIndex=index;
    if(same)tree.dispatchEvent(new w.CustomEvent('select'));
    tree.scrollToIndex?.(index,true);
    const selected=view.getSelectedMsgHdrs();
    state.localNavigationStatus=selected.length===1&&conversationKey(selected[0])===job.entry.key?'row selected':'selection not confirmed';
    return state.localNavigationStatus==='row selected';
  }catch{cancelLocalNavigation(state);state.localNavigationStatus='navigation error';return false;}
}
function navigateLocalConversation(state,expectedKey,targetKey,event){
  if(!event?.isTrusted||event.button!==0)return false;
  const snapshot=localSnapshot(state);
  if(!snapshot||snapshot.key!==expectedKey||state.navigationActive?.()===false)return false;
  const entry=snapshot.entries.find(e=>e.key===targetKey);if(!entry)return false;
  if(isDraftFolder(entry.hdr.folder))return editConversationDraft(state,entry);
  const hdr=displayLocalHeader(state,entry);if(!hdr||!eligibleLocalFolder(hdr.folder,snapshot.hdr.folder))return false;
  cancelLocalNavigation(state);
  const {tree,w}=state;
  try{
    const view=tree.view;
    if(typeof view.findIndexOfMsgHdr!=='function')return false;
    // A cross-folder view may contain messages with identical numeric keys.
    // Verify the entire identity before treating the target as a visible row.
    let index=-1;try{if(!hdr._y26SentMemory)index=view.findIndexOfMsgHdr(hdr,false);}catch{}
    const inView=Number.isInteger(index)&&index>=0&&index<view.rowCount&&conversationKey(view.getMsgHdrAt(index))===entry.key;
    const sourceFolder=w.gFolder?.URI;
    const switchFolder=!inView&&sourceFolder!==hdr.folder.URI;
    if(switchFolder&&typeof w.displayFolder!=='function')return false;
    state.localNavigation={entry:{key:entry.key,hdr},folder:hdr.folder.URI,sourceFolder,switchFolder,deadline:Date.now()+2500};
    state.localNavigationStatus='pending';
    if(switchFolder)w.displayFolder(hdr.folder.URI);
    // Synchronous views open immediately; asynchronous views are checked by the
    // existing refresh/event path, without a new polling loop or message fetch.
    if(advanceLocalNavigation(state))return true;
    state.schedule?.();
    return !!state.localNavigation;
  }catch{cancelLocalNavigation(state);return false;}
}
function paintLocalButton(state){
  // Only a recovery control for native collapsed-summary cases. Ordinary messages
  // never require a separate lookup click; native indexed command remains opt-in.
  const {tree,w}=state,target=localConversationTarget(tree,w),old=state.localButton;
  if(target?.kind!=='collapsed'){removeLocalButton(state);return;}
  if(old?.node.isConnected&&old.key===target.key&&old.view===target.view)return;
  removeLocalButton(state);
  const node=w.document.createElementNS('http://www.w3.org/1999/xhtml','button');
  node.type='button';node.className='y26-full-conversation';node.textContent='Open conversation';
  node.title='Open the latest message in this thread';
  node.addEventListener('click',event=>{
    if(!event.isTrusted||event.button!==0||!node.isConnected)return;
    const current=localConversationTarget(tree,w);
    if(current?.kind==='collapsed'&&current.key===target.key&&current.view===target.view)
      navigateConversation(tree,w,current.view,current.key,current.entries.at(-1).key);
  });
  target.pane.insertBefore(node,target.pane.messageBrowser);
  state.localButton={node,key:target.key,view:target.view,kind:target.kind};
}

function removeOpenConversationLabel(state){
  try{state.openConversationChip?.remove();}catch{}
  state.openConversationChip=null;
}
function paintOpenConversationLabel(state,pane,account){
  // Keep the Unified label in the native reading header, never in a second card.
  try{
    const doc=pane.messageBrowser.contentWindow?.document;
    const header=doc?.documentURI==='about:message'?doc.getElementById('messageHeader'):null;
    if(!header||!account){removeOpenConversationLabel(state);return;}
    let chip=state.openConversationChip;
    if(!chip||chip.parentNode!==header){
      removeOpenConversationLabel(state);
      chip=doc.createElementNS('http://www.w3.org/1999/xhtml','span');
      chip.className='y26-conversation-open-chip y26-conversation-chip';
      header.append(chip);state.openConversationChip=chip;
    }
    if(chip.textContent!==account.label)chip.textContent=account.label;
    chip.title=account.title;chip.dataset.mode=account.mode;
    if(/^#[0-9a-f]{3,8}$/i.test(account.color))chip.style.setProperty('--y26-conv-account',account.color);
    else chip.style.removeProperty('--y26-conv-account');
  }catch{removeOpenConversationLabel(state);}
}

// The reading browser has a separate chrome document. Scope the shared card
// surface to that document only while it represents an expanded conversation.
function clearConversationSurface(state){
  try{state.conversationSurface?.removeAttribute('data-y26-expanded-conversation');}catch{}
  state.conversationSurface=null;
}
function paintConversationSurface(state,pane){
  try{
    const doc=pane.messageBrowser.contentWindow?.document;
    const root=doc?.documentURI==='about:message'?doc.documentElement:null;
    if(state.conversationSurface!==root)clearConversationSurface(state);
    if(!root)return;
    if(root.getAttribute('data-y26-expanded-conversation')!=='true')root.setAttribute('data-y26-expanded-conversation','true');
    state.conversationSurface=root;
  }catch{clearConversationSurface(state);}
}
function removeConversation(state){
  clearConversationSurface(state);
  removeOpenConversationLabel(state);
  const c=state.conversation;
  if(!c)return;
  state.conversation=null;
  for(const node of [c.before,c.after])try{node.remove();}catch{}
  try{c.pane.removeAttribute('data-y26-conversation');c.pane.scrollTop=0;}catch{}
}
// Update only the read-state decoration of a verified, existing card.
function paintConversationReadState(card,dot,unread){
  const value=unread===true;
  if(card._y26Unread===value)return;
  card._y26Unread=value;
  if(value){
    card.setAttribute('data-unread','true');
    dot.removeAttribute('aria-hidden');
    dot.setAttribute('aria-label','Unread');dot.title='Unread';
  }else{
    card.removeAttribute('data-unread');
    dot.removeAttribute('aria-label');dot.setAttribute('aria-hidden','true');dot.title='';
  }
}
function paintConversation(state,settings){
  const {tree,w}=state;
  const snapshot=localSnapshot(state)||conversationSnapshot(tree,w);
  if(!snapshot||snapshot.collapsed||snapshot.pane.messageBrowser.hidden||conversationKey(snapshot.pane.messageBrowser.contentWindow?.gMessage)!==snapshot.key||w.matchMedia('(forced-colors: active)').matches){removeConversation(state);return;}
  const {pane,view,key,entries,unified}=snapshot, doc=w.document;
  const locale=Services.locale?.regionalPrefsLocales?.[0]||Services.locale?.appLocaleAsBCP47;
  const dateContext=relativeDateContext(new Date(),locale,settings.timeMode);
  const cache=new Map(), mode=accountLabelMode(settings);
  const rows=entries.map(({hdr,key:k})=>{
    const draft=isDraftFolder(hdr.folder),recipient=draft?recipientDisplay(hdr,settings):null;
    const author=draft?`Draft · ${recipient?.label||'No recipient'}${recipient?.extra?' +'+recipient.extra:''}`:String(hdr.mime2DecodedAuthor||'');
    return {key:k,draft,author:settings.senderNameOnly?(senderName(author)||author):author,date:relativeDateText(hdr.date,dateContext),account:unified?conversationAccount(hdr,settings,w,cache):null,unread:messageReadState(hdr)===false,cached:hdr._y26SentMemory===true};
  });
  const subject=String(entries[0].hdr.mime2DecodedSubject||'');
  const signature=JSON.stringify([key,subject,rows.map(({unread,...row})=>row),mode,!!snapshot.local]);
  let c=state.conversation;
  const openAccount=rows.find(row=>row.key===key)?.account;
  if(c&&c.pane===pane&&c.view===view&&c.signature===signature&&c.before.isConnected&&c.after.isConnected){
    for(const row of rows){const item=c.cards.get(row.key);if(item)paintConversationReadState(item.button,item.dot,row.unread);}
    paintConversationSurface(state,pane);paintOpenConversationLabel(state,pane,openAccount);return;
  }
  removeConversation(state);
  const el=(name,className,text)=>{const node=doc.createElementNS('http://www.w3.org/1999/xhtml',name);node.className=className;if(text!==undefined)node.textContent=text;return node;};
  const before=el('section','y26-conversation-headers'), after=el('section','y26-conversation-headers');
  before.setAttribute('aria-label','Earlier messages');after.setAttribute('aria-label','Later messages');
  const heading=el('div','y26-conversation-heading');
  heading.append(el('span','y26-conversation-subject',subject||'(No subject)'),el('span','y26-conversation-count',`(${rows.length})`));before.append(heading);
  let pastOpen=false;const cards=new Map();
  for(const row of rows){
    // The native browser itself is the expanded card. Do not render its duplicate.
    if(row.key===key){pastOpen=true;continue;}
    const button=el('button','y26-conversation-item');button.type='button';
    const author=el('span','y26-conversation-author',row.author);author.title=row.cached?row.author+' · Last seen in Sent; revalidated when opened':row.author;button.append(author);
    if(row.account){
      const chip=el('span','y26-conversation-chip',row.account.label);chip.title=row.account.title;chip.dataset.mode=row.account.mode;
      if(/^#[0-9a-f]{3,8}$/i.test(row.account.color))chip.style.setProperty('--y26-conv-account',row.account.color);
      button.append(chip);
    }
    button.append(el('span','y26-conversation-date',row.date));
    const dot=el('span','y26-conversation-unread','');
    paintConversationReadState(button,dot,row.unread);
    button.append(dot);cards.set(row.key,{button,dot});
    button.addEventListener('click',event=>{
      if(!event.isTrusted||event.button!==0||!button.isConnected)return;
      if(row.draft&&snapshot.local&&state.includeDrafts===true){navigateLocalConversation(state,key,row.key,event);return;}
      if(snapshot.local){if(!navigateConversation(tree,w,view,key,row.key))navigateLocalConversation(state,key,row.key,event);}else navigateConversation(tree,w,view,key,row.key);
    });
    (pastOpen?after:before).append(button);
  }
  // Siblings of the existing native browser, never reparent or duplicate it.
  // The opened message occupies its chronological position between these lists.
  state.conversation={pane,view,signature,before,after,cards};
  pane.insertBefore(before,pane.messageBrowser);pane.insertBefore(after,pane.messageBrowser.nextSibling);
  pane.setAttribute('data-y26-conversation','true');
  // Keep the full heading visible on selection changes. Native message scroll remains independent.
  try{pane.scrollTop=0;}catch{}
  paintConversationSurface(state,pane);
  paintOpenConversationLabel(state,pane,openAccount);
}
// Decorate the existing native thread summary. No new body reads or summary renderer.
function summaryTarget(state){
  try{
    const {tree,w}=state, snap=conversationSnapshot(tree,w);
    if(!snap?.collapsed||!snap.pane.messageBrowser.hidden||w.matchMedia('(forced-colors: active)').matches)return null;
    const browser=snap.pane.multiMessageBrowser||w.multiMessageBrowser;
    const sw=browser?.contentWindow,doc=sw?.document;
    if(!browser||browser.hidden||doc?.documentURI!=='chrome://messenger/content/multimessageview.xhtml')return null;
    const list=doc.getElementById('messageList'),map=sw.gMessageSummary?._msgNodes;
    if(!list||!map||list.children.length!==snap.entries.length)return null;
    const items=[],seen=new Set();
    for(const entry of snap.entries){
      const node=map[entry.hdr.messageKey+entry.hdr.folder.URI];
      if(!node||node.parentElement!==list||seen.has(node)||node.localName!=='li'||!node.querySelector('.author')||!node.querySelector('.date')||node.querySelector('.subject'))return null;
      if(node.dataset.messageId!==undefined&&node.dataset.messageId!==entry.hdr.messageId)return null;
      seen.add(node);items.push({node,entry});
    }
    return {...snap,sw,doc,list,items};
  }catch{return null;}
}
function removeThreadSummary(state){
  const previous=state.threadSummary;if(!previous)return;
  state.threadSummary=null;
  try{previous.doc.documentElement.removeAttribute('data-y26-thread-summary');}catch{}
  for(const item of previous.items){
    try{item.node.removeEventListener('click',item.activate,true);item.node.removeEventListener('keydown',item.activate,true);
      item.node.removeAttribute('data-y26-summary-card');item.node.removeAttribute('data-y26-summary-unread');
      if(item.tabindex===null)item.node.removeAttribute('tabindex');else item.node.setAttribute('tabindex',item.tabindex);
      item.node.querySelector('.date')?.removeAttribute('data-y26-summary-date');item.chip?.remove();item.dot?.remove();
    }catch{}
  }
}
function paintThreadSummary(state,settings,style){
  const target=summaryTarget(state);
  if(!target){removeThreadSummary(state);return false;}
  const {doc,view,key,items,unified}=target;
  let current=state.threadSummary;
  const signature=JSON.stringify([key,unified,accountLabelMode(settings)]);
  if(!current||current.doc!==doc||current.view!==view||current.signature!==signature||current.items.length!==items.length||items.some(({node,entry},i)=>node!==current.items[i].node||entry.key!==current.items[i].key)){
    removeThreadSummary(state);
    style(target.sw);
    current={doc,view,signature,items:[]};state.threadSummary=current;
    doc.documentElement.setAttribute('data-y26-thread-summary','true');
    const cache=new Map();
    for(const {node,entry} of items){
      const item={node,key:entry.key,tabindex:node.getAttribute('tabindex')};current.items.push(item);
      const el=(name,cls)=>{const n=doc.createElementNS('http://www.w3.org/1999/xhtml',name);n.className=cls;return n;};
      const header=node.querySelector('.item-header')||node.querySelector('.date').parentElement;
      item.dot=el('span','y26-summary-dot');item.dot.setAttribute('aria-hidden','true');header.append(item.dot);
      if(unified){
        const account=conversationAccount(entry.hdr,settings,state.w,cache),left=node.querySelector('.left-block')||node.querySelector('.author').parentElement;
        if(account&&left){const chip=el('span','y26-conversation-chip');chip.textContent=account.label;chip.title=account.title;chip.dataset.mode=account.mode;if(/^#[0-9a-f]{3,8}$/i.test(account.color))chip.style.setProperty('--y26-conv-account',account.color);left.append(chip);item.chip=chip;}
      }
      node.setAttribute('data-y26-summary-card','true');node.setAttribute('tabindex','0');
      item.activate=event=>{
        if(!event.isTrusted||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
        if(event.type==='keydown'?(event.target!==node||!['Enter',' '].includes(event.key)):event.button!==0)return;
        if(event.type==='click'&&event.target.closest?.('button,a,input,select,textarea,.star,.tags'))return;
        const live=summaryTarget(state);
        if(!live||live.view!==view||live.key!==key||!live.items.some(x=>x.node===node&&x.entry.key===item.key))return;
        if(navigateConversation(state.tree,state.w,view,key,item.key)){event.preventDefault();event.stopImmediatePropagation();}
      };
      node.addEventListener('click',item.activate,true);node.addEventListener('keydown',item.activate,true);
    }
  }
  const locale=Services.locale?.regionalPrefsLocales?.[0]||Services.locale?.appLocaleAsBCP47;
  const context=relativeDateContext(new Date(),locale,settings.timeMode);
  for(const {node,entry} of items){assign(node,'data-y26-summary-unread',messageReadState(entry.hdr)===false?'true':'');assign(node.querySelector('.date'),'data-y26-summary-date',relativeDateText(entry.hdr.date,context));}
  return true;
}

function openClickedConversation(state,event){
  const {tree,w}=state;
  if(!event.isTrusted||event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey||w.matchMedia('(forced-colors: active)').matches)return;
  const row=event.target.closest?.(`${ROW},${TABLE_ROW}`);
  if(!row||!tree.contains(row)||event.target.closest?.('button,a,input,.thread-card-button,.thread-card-icon-info,.tree-button-more,.read-status-column'))return;
  if((row.getAttribute('data-properties')||'').split(/\s+/).some(p=>p==='dummy'||p==='junk'))return;
  const snapshot=conversationSnapshot(tree,w);
  if(snapshot?.collapsed&&snapshot.index===row.index)return navigateConversation(tree,w,snapshot.view,snapshot.key,snapshot.entries.at(-1).key);
  // Some native builds publish the selection after the click handler. Retry once
  // after that event, only for the same actual row/header and collapsed selection.
  try{
    const view=tree.view,index=row.index,key=conversationKey(view.getMsgHdrAt(index)),epoch=state.inlineToggleEpoch||0;
    if(!key||!view.isContainer(index)||view.isContainerOpen(index)||typeof w.requestAnimationFrame!=='function')return false;
    w.requestAnimationFrame(()=>{
      if(!tree.isConnected||state.conversationRetryCancelled||tree.view!==view||(state.inlineToggleEpoch||0)!==epoch)return;
      const next=conversationSnapshot(tree,w);
      if(next?.collapsed&&next.key===key&&next.index===index)navigateConversation(tree,w,view,key,next.entries.at(-1).key);
    });
  }catch{}
  return false;
}

// Native selected From indicator is rendered inside the editable menulist's shadow tree.
// Use a local constructed stylesheet; never change identity, colour, value or event handlers.
const COMPOSE_INDICATOR_CSS = `@media (forced-colors: none) {
  :host(#msgIdentity.has-custom-color[is="menulist-editable"]) [part~="label-box"]::before {
    inline-size: 4px !important; block-size: 14px !important;
    border-radius: 2px !important; box-sizing: border-box !important;
    flex: 0 0 4px !important; align-self: center !important;
    margin-inline-end: 5px !important;
  }
}`;

function messageHeaderDateNode(doc){
  return doc.querySelector('#dateLabel, #expandeddateBox .headerValue, #expandedDateBox .headerValue, #dateValue, .message-header-datetime')||null;
}
function applyMessageHeaderChrome(w,settings,entry){
  try{
    const doc=w.document, hdr=w.gMessage;
    const header=doc.getElementById('messageHeader');
    if(header)header.setAttribute('data-y26-reader-actions',settings.readerActionsMode);
    assign(header,'data-y26-reader-sender-address',settings.readerSenderAddress?'show':'');
    const dateNode=messageHeaderDateNode(doc);
    if(dateNode&&hdr?.date){
      let locale;
      try{locale=Services.locale?.regionalPrefsLocales?.[0]||Services.locale?.appLocaleAsBCP47;}catch{}
      const text=relativeDateText(hdr.date,relativeDateContext(new Date(),locale,'all'));
      if(!text)return;
      const prior=entry.readerDate;
      const owned=prior?.node===dateNode&&dateNode.firstChild===prior.paint&&dateNode.lastChild===prior.paint&&prior.paint.data===prior.text;
      // On message reuse, wait for the host to paint its new date before recording it.
      if(owned&&prior.message!==hdr)return;
      if(dateNode.textContent===text)return;
      const native=owned?prior.native:Array.from(dateNode.childNodes);
      const paint=doc.createTextNode(text);
      dateNode.replaceChildren(paint);
      entry.readerDate={node:dateNode,paint,text,native,message:hdr};
    }
  }catch{}
}
function restoreReaderDate(doc,entry){
  const saved=entry.readerDate;
  entry.readerDate=null;
  if(!saved)return;
  const {node,paint,text,native}=saved;
  // A native redraw or a later owner wins; only undo our own DOM write.
  if(node.ownerDocument===doc&&node.firstChild===paint&&node.lastChild===paint&&paint.data===text)
    node.replaceChildren(...native);
}
function removeComposeIndicator(state){
  if(!state?.composeSheet)return;
  try{state.composeRoot.adoptedStyleSheets=state.composeRoot.adoptedStyleSheets.filter(s=>s!==state.composeSheet);}catch{}
  state.composeRoot=null;state.composeSheet=null;
}
function applyComposeIndicator(w,state){
  try{
    const host=w.document.getElementById('msgIdentity');
    const root=host?.openOrClosedShadowRoot||host?.shadowRoot;
    if(!root?.querySelector('[part~="label-box"]')){removeComposeIndicator(state);return;}
    if(state.composeRoot===root&&root.adoptedStyleSheets.includes(state.composeSheet))return;
    removeComposeIndicator(state);
    const sheet=new w.CSSStyleSheet();sheet.replaceSync(COMPOSE_INDICATOR_CSS);
    root.adoptedStyleSheets=[...root.adoptedStyleSheets,sheet];
    state.composeRoot=root;state.composeSheet=sheet;
  }catch{/* Keep native indicator if the internal widget is unavailable. */}
}
// Calendar prototype: same native button, exact messenger document only.
// Day/Week measurement changes are withheld pending isolated native validation.
function installCalendarPrototype(d, state) {
  try {
  if (state.calendarPrototype || d.documentURI !== 'chrome://messenger/content/messenger.xhtml') return;
  const button = d.getElementById('sidePanelNewEvent');
  const parent = d.getElementById('primaryButtonSidePanel');
  const header = d.getElementById('calendarViewHeader');
  const controls = d.getElementById('calendarControls');
  const target = controls?.parentElement;
  if (!button || button.parentNode !== parent || !header || target?.parentElement !== header ||
      header.hasAttribute('data-y26-calendar-prototype') ||
      button.getAttribute('onclick') !== "goDoCommand('calendar_new_event_command')") return;
  const nextSibling = button.nextSibling;
  const anchor = d.createComment('Y26 Calendar prototype: native button restoration position');
  const focused = d.activeElement === button;
  state.calendarPrototype = { button, parent, nextSibling, anchor, header, target };
  try {
    parent.insertBefore(anchor, button);
    target.insertBefore(button, controls);
    header.setAttribute('data-y26-calendar-prototype', 'relocation');
  } catch {
    restoreCalendarPrototype(state);
  } finally {
    if (focused) try { button.focus({ preventScroll: true }); } catch {}
  }
  } catch { /* Optional Calendar styling must not interrupt document styling. */ }
}
function restoreCalendarPrototype(state) {
  try {
  const saved = state.calendarPrototype;
  if (!saved) return;
  const { button, parent, nextSibling, anchor, header, target } = saved;
  const focused = button.ownerDocument.activeElement === button;
  // A later relocation belongs to its owner; never undo it.
  if (button.parentNode === target) {
    const before = anchor.parentNode === parent ? anchor : nextSibling?.parentNode === parent ? nextSibling : null;
    try { parent.insertBefore(button, before); }
    catch {
      // A removed reference may fail independently of the original parent.
      // Keep saved state if both attempts fail, without stopping other cleanup.
      try { parent.insertBefore(button, nextSibling?.parentNode === parent ? nextSibling : null); } catch { return; }
    }
    if (focused) try { button.focus({ preventScroll: true }); } catch {}
  }
  try { anchor.remove(); } catch {}
  try {
    if (header.getAttribute('data-y26-calendar-prototype') === 'relocation') header.removeAttribute('data-y26-calendar-prototype');
  } catch {}
  delete state.calendarPrototype;
  } catch { /* Continue Controller.stop even if a native document is closing. */ }
}
function restoreAddressBookCardHeight(entry) {
  const state=entry?.addressBookCardHeight;
  if(!state)return;
  entry.addressBookCardHeight=null;
  const {tree,cls,nativeHeight,applied}=state;
  if(cls.ROW_HEIGHT!==applied)return;
  cls.ROW_HEIGHT=nativeHeight;
  if(tree.isConnected&&tree._rowElementClass===cls&&typeof tree.reset==='function')tree.reset();
}
function applyAddressBookCardHeight(w,entry) {
  if(!entry||entry.addressBookHeightFailed)return;
  const doc=w?.document, root=doc?.documentElement;
  if(doc?.documentURI!=='about:addressbook'||root?.getAttribute('uidensity')==='touch'||
     root?.getAttribute('uidensity')==='compact'||!w.matchMedia?.('(forced-colors: none) and (prefers-contrast: no-preference)').matches){
    restoreAddressBookCardHeight(entry);return;
  }
  const tree=doc.getElementById('cards'), cls=tree?._rowElementClass;
  if(!tree?.isConnected||tree.getAttribute('rows')!=='ab-card-row'||typeof tree.reset!=='function'||
     !cls||cls!==w.customElements?.get('ab-card-row')||!tree.querySelector('tr[is="ab-card-row"]')){
    restoreAddressBookCardHeight(entry);return;
  }
  const prev=entry.addressBookCardHeight;
  if(prev?.cls===cls&&cls.ROW_HEIGHT===prev.applied)return;
  if(prev&&prev.cls!==cls)restoreAddressBookCardHeight(entry);
  const nativeHeight=cls.ROW_HEIGHT;
  if(!Number.isInteger(nativeHeight)||nativeHeight<40||nativeHeight>100)return;
  const applied=nativeHeight+6;
  entry.addressBookCardHeight={tree,cls,nativeHeight,applied};
  try {cls.ROW_HEIGHT=applied;tree.reset();}
  catch {entry.addressBookHeightFailed=true;try{restoreAddressBookCardHeight(entry);}catch{}}
}
function removeCalendarAuthorSheet(entry) {
  if (!entry.calendarAuthorURI) return;
  try { entry.u.removeSheetUsingURIString(entry.calendarAuthorURI, entry.u.AUTHOR_SHEET); } catch {}
  delete entry.calendarAuthorURI;
}
// Y26 frozen selection IDs. Keep the three isolated script contexts in sync.
const y26SelectionIds = {
  "mail": [ "proton", "gmail", "outlook", "apple", "yahoo", "fastmail", "zoho", "tuta", "spark", "emclient", "infomaniak" ],
  "signature": [ "obsidian-gold", "atelier", "nordic-mist", "nocturne", "evergreen", "rosewood", "marina", "clay-studio", "bordeaux", "graphite-silk", "sunlit-yellow", "catppuccin-latte", "catppuccin-frappe", "catppuccin-macchiato", "catppuccin-mocha", "rose-pine-dawn", "rose-pine", "rose-pine-moon" ],
  "palette": [ "neutral", "graphite", "oled", "slate", "midnight", "lavender", "tidepool", "evergreen", "juniper", "warm", "dune", "terracotta", "burgundy", "mulberry", "espresso" ],
  "accent": [ "a0", "a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8", "a9", "a10", "a11", "a13", "a14", "a15", "a16", "a17", "a18", "a19", "a20", "a21", "a22", "a23", "a24", "a26", "a27", "a28", "a29", "a30", "a31", "a32", "a33", "a37", "a38", "a39", "a40", "muted-sage", "champagne", "muted-peach", "dusty-rose", "dusty-crimson", "soft-graphite", "mist-grey" ]
};
const y26BuildKeys=["buildSidebar","buildList","buildReader","buildSelection","buildFolder","buildCalendar","buildFocus","buildAction","buildText","buildReaderText","buildSidebarText","buildIcons","buildDivider","buildAvatar","buildAvatarSelected","buildUnread","buildHover","buildSecondaryText","buildSelectedText","buildFolderText","buildActionText","buildSidebarDivider","buildField","buildControlBorder","buildSidebarFocus","buildActionBorder","buildNotificationBackground","buildNotificationAccent","buildNotificationText","buildNotificationSecondaryText","buildNotificationButtonBackground","buildNotificationButtonText","buildComposeAction","buildCalendarAction","buildContactsAction"];
function y26BuildLuminance(hex) {
  return [1,3,5].reduce((sum,i,j)=>{const v=parseInt(hex.slice(i,i+2),16)/255;return sum+[.2126,.7152,.0722][j]*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4);},0);
}
function y26BuildInk(hex, preferred, minimum=4.5) {
  const l=y26BuildLuminance(hex);
  if(typeof preferred==='string'&&/^#[0-9a-f]{6}$/i.test(preferred)){
    const p=y26BuildLuminance(preferred);
    if((Math.max(l,p)+.05)/(Math.min(l,p)+.05)>=minimum)return preferred;
  }
  return l>=.17912878475?'#000000':'#FFFFFF';
}
// Freeze the Ready-made recipe identity at import. A future recipe revision
// must retain the v1 preview and native preset rules for existing copies.
function y26BasePreset(value) {
  if(!value||typeof value!=='object'||Array.isArray(value)||value.version!==1)return null;
  const {kind,presetId,classicAccent}=value;
  if(Object.keys(value).length!==3||!Object.hasOwn(value,'kind')||!Object.hasOwn(value,'version'))return null;
  if(kind==='classic')return Object.hasOwn(value,'classicAccent')&&['indigo','lavender'].includes(classicAccent)?{version:1,kind,classicAccent}:null;
  const ids=kind==='signature'?y26SelectionIds.signature:kind==='mail-inspired'?y26SelectionIds.mail:null;
  return Object.hasOwn(value,'presetId')&&ids?.includes(presetId)?{version:1,kind,presetId}:null;
}
function y26Selection(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const keys = Object.keys(value);
  if (!keys.includes('kind')) return null;
  const {kind} = value;
  if (kind === 'custom') {
    const extra = {selectionId:'palette',folderSelectionId:'selection',calendarSelectionId:'selection',focusId:'accent'};
    if (!keys.every(k=>['kind','paletteId','accentId','basePreset','notificationVersion'].includes(k)||Object.hasOwn(extra,k)||y26BuildKeys.includes(k))) return null;
    const {paletteId,accentId}=value;
    if(!y26SelectionIds.palette.includes(paletteId)||!y26SelectionIds.accent.includes(accentId))return null;
    const result={kind,paletteId,accentId};
    if(Object.hasOwn(value,'notificationVersion')){
      if(value.notificationVersion!==1)return null;
      result.notificationVersion=1;
    }
    if(Object.hasOwn(value,'basePreset')){
      const basePreset=y26BasePreset(value.basePreset);
      if(!basePreset||paletteId!=='neutral'||accentId!=='a0'||Object.keys(extra).some(k=>Object.hasOwn(value,k)))return null;
      result.basePreset=basePreset;
    }
    for(const [key,fallback] of Object.entries(extra)){
      if(!Object.hasOwn(value,key))continue;
      if(value[key]!==fallback&&!y26SelectionIds.accent.includes(value[key]))return null;
      result[key]=value[key];
    }
    for(const key of y26BuildKeys){
      if(!Object.hasOwn(value,key))continue;
      if(typeof value[key]!=='string'||!/^#[0-9a-f]{6}$/i.test(value[key]))return null;
      result[key]=value[key].toUpperCase();
    }
    return result;
  }
  if (keys.length !== 2 || !keys.includes('presetId')) return null;
  const list = kind === 'signature' ? y26SelectionIds.signature : kind === 'mail-inspired' ? y26SelectionIds.mail : null;
  const {presetId} = value;
  return list?.includes(presetId) ? {kind, presetId} : null;
}
function y26Selections(raw) {
  const result = {};
  for (const key of ['themeLightSelection', 'themeDarkSelection']) {
    const selection = Object.hasOwn(raw, key) && y26Selection(raw[key]);
    if (selection) result[key] = selection;
  }
  return result;
}

function y26MarkBuild(root,mode,value) {
  for(const key of y26BuildKeys){
    const role=key.slice(5).toLowerCase();
    const name='--y26-'+mode+'-built-'+role, attr='data-y26-'+mode+'-built-'+role;
    const colour=value?.[key];
    if(typeof colour==='string'&&/^#[0-9a-f]{6}$/i.test(colour)){
      root.style?.setProperty(name,colour);
      const ink=y26BuildInk(colour);
      root.style?.setProperty(name+'-ink',ink);
      if(['sidebar','list','reader'].includes(role)){
        root.style?.setProperty(name+'-text',(role==='sidebar'?value.buildSidebarText:role==='reader'?value.buildReaderText:value.buildText)||ink);
        root.style?.setProperty(name+'-shade',ink==='#000000'?'#FFFFFF':'#000000');
        if(role==='sidebar')root.style?.setProperty(name+'-icon',value.buildIcons||ink);
      }
      if(root.getAttribute(attr)!=='true')assign(root,attr,'true');
    }else if(root.hasAttribute(attr)){
      root.style?.removeProperty(name);
      for(const suffix of ['ink','text','shade','icon'])root.style?.removeProperty(name+'-'+suffix);
      assign(root,attr,null);
    }
  }
}
function y26MarkThemes(root, themes = {}) {
  if (!root) return;
  for (const mode of ['light','dark']) {
    const prefix = 'data-y26-' + mode + '-';
    const value = mode === 'light' ? themes.themeLightSelection : themes.themeDarkSelection;
    const base = value?.basePreset;
    const kind = base ? (base.kind==='classic'?null:base.kind) : value?.kind;
    const preset = base?.presetId ?? value?.presetId;
    const palette = base ? null : value?.paletteId;
    const accent = base ? null : value?.accentId;
    const separate = kind==='custom' && ['selectionId','folderSelectionId','calendarSelectionId','focusId'].some(k=>Boolean(value[k]));
    // Keep the original native preset selectors. Only explicit edits set built markers.
    const hasEdits=Boolean(base&&y26BuildKeys.some(k=>!k.startsWith('buildNotification')&&value[k]));
    for(const [name,marker] of [['seeded',hasEdits?'true':null],['classic-accent',base?.classicAccent??null]]){
      if(root.getAttribute(prefix+name)!==marker)assign(root,prefix+name,marker);
    }
    y26MarkBuild(root,mode,value?.kind==='custom'?value:null);
    const marker = {
      selection: separate ? value.selectionId || 'palette' : null,
      'folder-selection': separate ? value.folderSelectionId || 'selection' : null,
      'calendar-selection': separate ? value.calendarSelectionId || 'selection' : null,
      'keyboard-focus': separate ? value.focusId || 'accent' : null
    };
    for (const [role,chosen] of Object.entries(marker))
      if (root.getAttribute(prefix+role)!==(chosen??null)) assign(root,prefix+role,chosen);
    if (root.getAttribute(prefix+'kind') === (kind ?? null) &&
        root.getAttribute(prefix+'preset') === (preset ?? null) &&
        root.getAttribute(prefix+'palette') === (palette ?? null) &&
        root.getAttribute(prefix+'accent') === (accent ?? null)) continue;
    assign(root, prefix+'kind', null);
    assign(root, prefix+'preset', preset);
    assign(root, prefix+'palette', palette);
    assign(root, prefix+'accent', accent);
    assign(root, prefix+'kind', kind);
  }
}

const Y26_ALERT_URI = 'chrome://messenger/content/newmailalert.xhtml';
const Y26_ALERT_ID = 'newMailAlertNotification';

class AlertAppearance {
  constructor(extension, watcher, windowMediator, readyExcerpt = null) {
    this.readyExcerpt = readyExcerpt;
    this.imapPreviewJob = null;
    this.imapPreviewNotBefore = 0;
    this.uri = extension.rootURI?.resolve('notification.css');
    this.watcher = watcher;
    this.windowMediator = windowMediator;
    this.style = 'application';
    this.current = null;
    this.open = new Map();
    this.waiting = new Map();
    this.observing = false;
  }
  configure(style, themes, accent, notificationPreview = true, notificationImapPreview = false) {
    if (style !== 'custom' || !this.uri || !this.watcher?.registerNotification) { this.stop(); return; }
    this.style = style;
    this.current = { themes, accent, notificationPreview, notificationImapPreview: notificationPreview && notificationImapPreview === true };
    if(!this.current.notificationImapPreview && this.imapPreviewJob) this.imapPreviewJob.allowPaint=false;
    if (!this.observing) {
      try {
        this.watcher.registerNotification(this);
      } catch {
        return; // Use the untouched native alert when the hook is unavailable.
      }
      this.observing = true;
      try {
        for (const w of this.windowMediator.getEnumerator('alert:alert')) this.attach(w);
      } catch { /* Future native windows are still observed. */ }
    }
    for (const [w] of this.open) this.attach(w);
  }
  observe(w, topic) {
    if (topic === 'domwindowclosed') { this.detach(w, true); return; }
    if (topic !== 'domwindowopened' || this.style !== 'custom' || !w?.addEventListener) return;
    if (this.attach(w) || this.waiting.has(w)) return;
    try {
      if (w.document?.readyState === 'complete' && w.document.documentURI !== 'about:blank') return;
    } catch { return; }
    // The window can initially be about:blank; never style an unverified document.
    const ready = event => {
      if (event.target !== w.document) return;
      const uri = w.document?.documentURI;
      if (uri === 'about:blank') return;
      this.unwatch(w);
      this.attach(w);
    };
    try {
      this.waiting.set(w, ready);
      w.addEventListener('DOMContentLoaded', ready, {capture:true});
      w.addEventListener('load', ready, {capture:true});
    } catch { this.unwatch(w); }
  }
  unwatch(w) {
    const ready = this.waiting.get(w);
    if (!ready) return;
    this.waiting.delete(w);
    try {
      w.removeEventListener('DOMContentLoaded', ready, true);
      w.removeEventListener('load', ready, true);
    } catch { /* Window closed. */ }
  }
  attach(w) {
    if (this.style !== 'custom' || w?.closed) return false;
    try {
      const doc = w?.document;
      const root = doc?.documentElement;
      if (doc?.readyState === 'loading' || doc?.documentURI !== Y26_ALERT_URI ||
          root?.id !== Y26_ALERT_ID || !doc.getElementById('alertContainer') ||
          !doc.getElementById('folderSummaryInfo') || !doc.getElementById('closeButton')) return false;
      const previous = this.open.get(w);
      if (previous && (previous.root !== root || previous.cleanupPending)) {
        this.detach(w);
        if (this.open.has(w)) return false;
      }
      if (!this.open.has(w)) {
        const u = w.windowUtils;
        u.loadSheetUsingURIString(this.uri, u.USER_SHEET);
        this.open.set(w, {root,u,sheetLoaded:true,cleanupPending:false,imapEligible:this.current.notificationImapPreview});
      }
      const {themes,accent,notificationPreview} = this.current;
      y26MarkThemes(root, themes);
      assign(root, 'data-y26-alert-legacy-accent', accent === 'lavender' ? 'lavender' : 'indigo');
      assign(root, 'data-y26-alert', 'custom');
      assign(root, 'data-y26-alert-preview', notificationPreview === false ? 'off' : '');
      const entry=this.open.get(w);
      this.syncHeader(w, doc, entry);
      this.syncPreview(w, doc, entry);
      this.syncActions(w, doc, entry);
      return true;
    } catch {
      // Restore the native appearance if styling fails after the sheet loads.
      this.detach(w);
      return false;
    }
  }
  syncPreview(w, doc, entry) {
    const summary=doc.getElementById('folderSummaryInfo');
    const render=()=>{
      try {
        entry.preview?.remove();
        entry.preview=null;
        if(this.current?.notificationPreview===false||!this.readyExcerpt||
           typeof Services==='undefined'||!Services.prefs?.getBoolPref('mail.biff.alert.show_preview',false))return;
        // The native customized alert passes the actual folder and message keys.
        // Reuse only prepared text for an unambiguous single native row.
        if(summary.children?.length!==1)return;
        const row=summary.firstElementChild;
        if(!row?.classList.contains('folderSummaryMessage'))return;
        const native=row.querySelector('.folderSummary-previewText');
        if(entry.previewWatch&&entry.previewNative!==native){
          entry.previewWatch.disconnect();
          entry.previewWatch.observe(summary,{childList:true});
          entry.previewNative=native;
          // Watch only the host text, not the fallback node we add/remove.
          if(native)entry.previewWatch.observe(native,{childList:true,characterData:true,subtree:true});
        }
        if(!native||snippet(native.textContent))return;
        const args=w.arguments;
        const folder=args?.[0], keys=args?.[1]?.wrappedJSObject;
        const key=keys?.[0];
        if(!folder||keys?.length!==1||!Number.isInteger(key)||key<0||key>=0xffffffff)return;
        // Native render just looked up this key in the folder's message database.
        const hdr=folder.msgDatabase?.getMsgHdrForKey(key);
        if(!hdr||hdr.messageKey!==key||hdr.folder?.URI!==folder.URI)return;
        const prepared=hdr.getStringProperty('preview');
        const text=snippet(prepared)||snippet(this.readyExcerpt(hdr));
        if(!text){
          // Unusable cached text is not a usable preview. The host may still
          // decline a fetch for a non-empty cache; do not rewrite its cache.
          this.fetchSinglePreview(w,doc,entry,folder,key,render);
          return;
        }
        const preview=doc.createElementNS('http://www.w3.org/1999/xhtml','div');
        preview.className='y26-alert-cached-preview';
        preview.textContent=text;
        entry.preview=preview;
        row.append(preview);
      } catch { /* Keep the native alert on failure. */ }
    };
    if(!entry.previewWatch&&this.readyExcerpt&&w.MutationObserver&&summary?.nodeType===1){
      const observer=new w.MutationObserver(render);
      observer.observe(summary,{childList:true});
      entry.previewWatch=observer;
    }
    render();
  }
  fetchSinglePreview(w,doc,entry,folder,key,render) {
    if(this.style!=='custom'||!this.current?.notificationImapPreview||!entry.imapEligible||
       entry.imapAttempted||this.imapPreviewJob||Date.now()<this.imapPreviewNotBefore||
       w.closed||this.open.get(w)!==entry||w.document!==doc||Services.io?.offline!==false||
       !w.matchMedia?.('(forced-colors: none) and (prefers-contrast: no-preference)').matches||
       folder.server?.type!=='imap'||!/^imap:\/\//i.test(folder.URI)||
       typeof folder.fetchMsgPreviewText!=='function')return;
    entry.imapAttempted=true;
    this.imapPreviewNotBefore=Date.now()+2500;
    const job={entry,allowPaint:true};
    this.imapPreviewJob=job;
    const finish=ok=>{
      if(this.imapPreviewJob!==job)return;
      this.imapPreviewJob=null;
      if(!ok||!job.allowPaint||this.style!=='custom'||!this.current?.notificationImapPreview||
         this.open.get(w)!==entry||w.closed||w.document!==doc)return;
      render();
      if(entry.preview){
        // Native Betterbird anchors its existing alert after a size change.
        try {
          const visible=w.docShell?.treeOwner?.QueryInterface(Ci.nsIBaseWindow).visibility;
          const drag=Cc["@mozilla.org/widget/dragservice;1"].getService(Ci.nsIDragService).getCurrentSession();
          if(visible&&!drag?.sourceNode)w.sizeToContent();
        } catch { /* Do not reposition or recreate the alert. */ }
      }
    };
    try {
      // Native IMAP preview: bounded PEEK, not the full MIME or message-opening API.
      const async=folder.fetchMsgPreviewText([key],{
        OnStartRunningUrl(){},
        OnStopRunningUrl(_url,code){
          Promise.resolve().then(()=>finish(Components.isSuccessCode(code))).catch(()=>finish(false));
        }
      });
      if(!async)Promise.resolve().then(()=>finish(true));
    } catch { finish(false); }
  }
  singleActionTarget(w,doc,entry) {
    try {
      if(this.style!=='custom'||this.open.get(w)!==entry||entry.cleanupPending||w.closed||
         w.document!==doc||doc.documentURI!==Y26_ALERT_URI||doc.documentElement!==entry.root||
         !w.matchMedia?.('(forced-colors: none) and (prefers-contrast: no-preference)').matches)return null;
      const summary=doc.getElementById('folderSummaryInfo');
      if(summary?.children?.length!==1||!summary.firstElementChild?.classList.contains('folderSummaryMessage'))return null;
      const raw=doc.getElementById('alertTitle')?.getAttribute('data-l10n-args');
      if(!raw||raw.length>2048||JSON.parse(raw)?.count!==1)return null;
      const [folder,wrapped]=w.arguments;
      const keys=wrapped?.wrappedJSObject, key=keys?.[0];
      if(keys?.length!==1||!Number.isInteger(key)||key<0||key>=0xffffffff)return null;
      const server=folder?.server;
      if(!['none','pop3','imap'].includes(server?.type)||!server.key||!folder.URI||
         (folder.flags&Ci.nsMsgFolderFlags.Virtual)||folder.isServer||
         (server.type==='imap'&&Services.io?.offline!==false))return null;
      const hdr=folder.msgDatabase?.getMsgHdrForKey(key);
      if(!hdr||hdr.folder?.URI!==folder.URI||hdr.messageKey!==key||!hdr.messageId||
         !Number.isFinite(hdr.date)||!Number.isFinite(hdr.messageSize))return null;
      return {folder,folderURI:folder.URI,serverKey:server.key,server,key,hdr,messageId:hdr.messageId,date:hdr.date,size:hdr.messageSize};
    } catch { return null; }
  }
  sameActionTarget(a,b) {
    return !!a&&!!b&&a.folder===b.folder&&a.folderURI===b.folderURI&&a.serverKey===b.serverKey&&a.key===b.key&&
      a.messageId===b.messageId&&a.date===b.date&&a.size===b.size;
  }
  actionTrash(target) {
    try {
      const {folder,server}=target;
      if(folder.canDeleteMessages!==true)return null;
      const trashFlag=Ci.nsMsgFolderFlags.Trash;
      for(let ancestor=folder,depth=0;ancestor;ancestor=ancestor.parent){
        if((ancestor.flags&trashFlag)||++depth>64)return null;
      }
      const trash=server.rootFolder?.getFolderWithFlags(trashFlag);
      return trash&&!trash.isServer&&(trash.flags&trashFlag)&&!(trash.flags&Ci.nsMsgFolderFlags.Virtual)&&
        trash.canFileMessages===true&&trash.server?.key===server.key&&trash.URI&&trash.URI!==folder.URI ? trash : null;
    } catch { return null; }
  }
  syncActions(w,doc,entry) {
    const summary=doc.getElementById('folderSummaryInfo');
    const title=doc.getElementById('alertTitle');
    if(!summary?.parentNode||!title||!doc.createElementNS||!w.MutationObserver)return;
    const render=()=>{
      const target=this.singleActionTarget(w,doc,entry);
      if(!entry.actionTarget&&target)entry.actionTarget=target;
      if(entry.actions||entry.actionUsed||!this.sameActionTarget(entry.actionTarget,target))return;
      const read=typeof target.folder.markMessagesRead==='function'&&target.hdr.isRead===false;
      const trash=this.actionTrash(target);
      const trashURI=trash?.URI;
      if(!read&&!trashURI)return;
      const ns='http://www.w3.org/1999/xhtml';
      const actions=doc.createElementNS(ns,'div');
      actions.className='y26-alert-actions';
      actions.setAttribute('role','group');
      actions.setAttribute('aria-label','Message actions');
      const status=doc.createElementNS(ns,'div');
      status.className='y26-alert-action-status';
      status.setAttribute('role','status');
      const buttons=[];
      const showFailure=message=>{
        if(this.open.get(w)!==entry||w.closed||!actions.isConnected)return;
        status.textContent=message;
        this.resizeVisibleAlert(w);
      };
      const close=()=>{
        if(this.open.get(w)===entry&&!w.closed&&w.document===doc)doc.getElementById('closeButton')?.click();
      };
      const add=(label,kind)=>{
        const button=doc.createElementNS(ns,'button');
        button.type='button';
        button.textContent=label;
        button.className='y26-alert-action';
        if(kind==='trash')button.title='Move this message to Trash';
        button.addEventListener('click',event=>{
          event.preventDefault();
          event.stopPropagation();
          if(event.isTrusted!==true||entry.actionUsed||!button.isConnected)return;
          const now=this.singleActionTarget(w,doc,entry);
          const destination=kind==='trash'&&now?this.actionTrash(now):null;
          entry.actionUsed=true;
          for(const control of buttons)control.disabled=true;
          if(!this.sameActionTarget(entry.actionTarget,now)||
             (kind==='trash'&&(!destination||destination.URI!==trashURI))){
            showFailure('This message is no longer available for that action.');
            return;
          }
          try {
            if(kind==='read'){
              if(now.hdr.isRead===false)now.folder.markMessagesRead([now.hdr],true);
              close();
            }else{
              // Move to a verified same-account Trash. Never call the account's generic Delete command.
              const {MailServices}=ChromeUtils.importESModule('resource:///modules/MailServices.sys.mjs');
              // Some native local-folder stream failures report NS_OK to the
              // copy listener. Require the matching move notification as well.
              let confirmed=false;
              const local=now.server.type!=='imap';
              const listener={
                QueryInterface:ChromeUtils.generateQI(['nsIMsgFolderListener']),
                msgsMoveCopyCompleted(move,src,dst,dest){
                  try{
                    const h=src?.[0],n=dest?.[0];
                    if(move!==true||src?.length!==1||h.folder?.URI!==now.folderURI||
                       h.messageKey!==now.key||h.messageId!==now.messageId||h.date!==now.date||h.messageSize!==now.size||
                       dst?.URI!==destination.URI||dst.server?.key!==now.serverKey)return;
                    // IMAP may not have downloaded destination headers yet.
                    if(local&&(dest?.length!==1||n.folder?.URI!==destination.URI||n.messageId!==now.messageId||n.date!==now.date))return;
                    confirmed=true;
                  }catch{}
                }
              };
              const cleanup=()=>{
                if(entry.actionCleanup!==cleanup)return;
                entry.actionCleanup=null;
                try{MailServices.mfn.removeListener(listener);}catch{}
              };
              MailServices.mfn.addListener(listener,MailServices.mfn.msgsMoveCopyCompleted);
              entry.actionCleanup=cleanup;
              try{
                MailServices.copy.copyMessages(now.folder,[now.hdr],destination,true,{
                  onStartCopy(){},onProgress(){},setMessageKey(){},getMessageId(){return null;},
                  onStopCopy(code){
                    cleanup();
                    if(!Components.isSuccessCode(code)){showFailure('Could not move this message to Trash.');return;}
                    let removed=!local;
                    try{if(local)removed=now.folder.msgDatabase.containsKey(now.key)===false;}catch{}
                    if(confirmed&&removed)close();
                    else showFailure('Could not confirm that this message moved to Trash.');
                  }
                },null,false);
              }catch(error){cleanup();throw error;}
            }
          } catch { showFailure(kind==='trash'?'Could not move this message to Trash.':'Could not mark this message as read.'); }
        });
        buttons.push(button);
        actions.append(button);
      };
      if(read)add('Mark as Read','read');
      if(trashURI)add('Delete','trash');
      actions.append(status);
      entry.actions=actions;
      summary.parentNode.append(actions);
      this.resizeVisibleAlert(w);
    };
    if(!entry.actionWatch){
      const observer=new w.MutationObserver(render);
      observer.observe(summary,{childList:true});
      observer.observe(title,{attributes:true,attributeFilter:['data-l10n-args']});
      entry.actionWatch=observer;
    }
    render();
  }
  resizeVisibleAlert(w) {
    try {
      const visible=w.docShell?.treeOwner?.QueryInterface(Ci.nsIBaseWindow).visibility;
      const drag=Cc["@mozilla.org/widget/dragservice;1"].getService(Ci.nsIDragService).getCurrentSession();
      if(visible&&!drag?.sourceNode)w.sizeToContent();
    } catch { /* Preserve the host-managed alert window. */ }
  }
  syncHeader(w, doc, entry) {
    const title = doc.getElementById('alertTitle');
    if (!title?.before || !doc.createElementNS || !w.MutationObserver) return;
    const render = () => {
      try {
        const raw = title.getAttribute('data-l10n-args');
        const args = raw && raw.length <= 2048 ? JSON.parse(raw) : null;
        if (!Number.isSafeInteger(args?.count) || args.count < 1 || typeof args.account !== 'string') {
          entry.heading?.remove();
          entry.headingAccount?.remove();
          entry.heading=null;
          entry.headingAccount=null;
          entry.root.removeAttribute('data-y26-alert-heading');
          return;
        }
        if (!entry.heading) {
          const ns='http://www.w3.org/1999/xhtml';
          const header=doc.createElementNS(ns,'div');
          header.className='y26-alert-heading';
          header.setAttribute('aria-hidden','true');
          const label=doc.createElementNS(ns,'span');
          label.className='y26-alert-heading-label';
          const account=doc.createElementNS(ns,'span');
          account.className='y26-alert-account';
          account.setAttribute('aria-hidden','true');
          account.setAttribute('dir','auto');
          const svgNS='http://www.w3.org/2000/svg';
          const icon=doc.createElementNS(svgNS,'svg');
          icon.setAttribute('class','y26-alert-icon');
          icon.setAttribute('viewBox','0 0 20 20');
          icon.setAttribute('aria-hidden','true');
          icon.setAttribute('focusable','false');
          const box=doc.createElementNS(svgNS,'rect');
          for(const [k,v] of Object.entries({x:2.5,y:4.5,width:15,height:11,rx:2})) box.setAttribute(k,String(v));
          const flap=doc.createElementNS(svgNS,'path');
          flap.setAttribute('d','M4 7l6 5 6-5');
          icon.append(box,flap);
          const dot=doc.createElementNS(ns,'span');
          dot.className='y26-alert-dot';
          dot.textContent='·';
          entry.headingDot=dot;
          header.append(icon,label,dot,account);
          entry.heading=header;
          entry.headingLabel=label;
          entry.headingAccount=account;
          title.before(header);
        }
        entry.headingLabel.textContent=args.count+(args.count===1?' new message':' new messages');
        // Prefer the receiving account's configured address; never guess from the message's To header.
        let receiver=args.account;
        try {
          const server=w.arguments?.[0]?.server;
          if(['imap','pop3'].includes(server?.type)){
            const {MailServices}=ChromeUtils.importESModule('resource:///modules/MailServices.sys.mjs');
            const email=MailServices.accounts.findAccountForServer(server)?.defaultIdentity?.email;
            if(typeof email==='string'&&email.length<=254&&email.includes('@'))receiver=email;
          }
        } catch { /* Keep the host-supplied label where no address is available. */ }
        const account=receiver.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,254);
        entry.headingAccount.textContent=account;
        entry.headingDot.hidden=!account;
        assign(entry.root,'data-y26-alert-heading','true');
      } catch {
        try { entry.heading?.remove(); } catch {}
        try { entry.headingAccount?.remove(); } catch {}
        entry.heading=null;
        entry.headingAccount=null;
        try { entry.root.removeAttribute('data-y26-alert-heading'); } catch {}
      }
    };
    if (!entry.titleWatch) {
      const watched=new w.MutationObserver(render);
      watched.observe(title,{attributes:true,attributeFilter:['data-l10n-args']});
      entry.titleWatch=watched;
    }
    render();
  }
  detach(w, closed = false) {
    this.unwatch(w);
    const entry = this.open.get(w);
    if (!entry) return;
    entry.cleanupPending = true;
    if(this.imapPreviewJob?.entry===entry)this.imapPreviewJob.allowPaint=false;
    let headingRemoved=true;
    try { entry.titleWatch?.disconnect(); } catch { headingRemoved=false; }
    try { entry.previewWatch?.disconnect(); } catch { headingRemoved=false; }
    try { entry.actionWatch?.disconnect(); } catch { headingRemoved=false; }
    try { entry.actionCleanup?.(); } catch { headingRemoved=false; }
    try { entry.actions?.remove(); } catch { headingRemoved=false; }
    try { entry.preview?.remove(); } catch { headingRemoved=false; }
    try { entry.heading?.remove(); } catch { headingRemoved=false; }
    try { entry.headingAccount?.remove(); } catch { headingRemoved=false; }
    const owned = ['data-y26-alert','data-y26-alert-legacy-accent','data-y26-alert-heading','data-y26-alert-preview'];
    for (const mode of ['light','dark']) for (const key of ['kind','preset','palette','accent','selection','folder-selection','calendar-selection','keyboard-focus','seeded','classic-accent']) {
      owned.push('data-y26-'+mode+'-'+key);
    }
    try { for(const mode of ['light','dark'])y26MarkBuild(entry.root,mode,null); } catch { headingRemoved=false; }
    let markersRemoved = headingRemoved;
    for (const key of owned) {
      try { entry.root.removeAttribute(key); }
      catch { markersRemoved = false; }
    }
    if (entry.sheetLoaded) {
      try {
        entry.u.removeSheetUsingURIString(this.uri, entry.u.USER_SHEET);
        entry.sheetLoaded = false;
      } catch { /* Retain the entry for a later cleanup while the window is open. */ }
    }
    if ((!entry.sheetLoaded && markersRemoved) || closed || w?.closed) this.open.delete(w);
  }
  stop() {
    this.style = 'application';
    this.current = null;
    if (this.observing) {
      try { this.watcher.unregisterNotification(this); } catch {}
      this.observing = false;
    }
    for (const [w] of this.waiting) this.unwatch(w);
    for (const [w] of this.open) this.detach(w);
  }
}


// Read-only compatibility snapshot. No message headers, accounts, folder names,
// generic preference API or settings writes cross this boundary.
const Y26_COMPAT_PREFS = Object.freeze({
  alerts:'mail.biff.show_alert',
  systemAlerts:'mail.biff.use_system_alert',
  previewText:'mail.biff.alert.show_preview',
  globalIndex:'mailnews.database.global.indexer.enabled'
});
function y26CompatibilitySnapshot(owner, rememberedTab, prefs) {
  const result={alerts:null,systemAlerts:null,previewText:null,globalIndex:null,
    view:null,unified:null,threaded:null,grouped:null,indexed:null,readerVisible:null,contrast:null};
  for(const [key,pref] of Object.entries(Y26_COMPAT_PREFS)){
    try{if(prefs.getPrefType(pref)===prefs.PREF_BOOL)result[key]=prefs.getBoolPref(pref);}
    catch{}
  }
  if(!owner||owner.closed||owner.document?.documentURI!=='chrome://messenger/content/messenger.xhtml')return result;
  try{
    if(owner.matchMedia('(forced-colors: active)').matches)result.contrast='forced';
    else if(['more','less','custom'].some(v=>owner.matchMedia('(prefers-contrast: '+v+')').matches))result.contrast='limited';
    else if(owner.matchMedia('(forced-colors: none) and (prefers-contrast: no-preference)').matches)result.contrast='normal';
  }catch{}
  try{
    const tabs=owner.document.getElementById('tabmail');
    const mailTabs=Array.from(tabs?.tabInfo||[]).filter(t=>t.mode?.name==='mail3PaneTab');
    const tab=mailTabs.includes(tabs?.currentTabInfo)?tabs.currentTabInfo:
      mailTabs.includes(rememberedTab)?rememberedTab:mailTabs.length===1?mailTabs[0]:null;
    const w=tab?.chromeBrowser?.contentWindow;
    if(!w||w.closed||w.document?.documentURI!=='about:3pane')return result;
    const tree=w.document.getElementById('threadTree'),wrapper=w.gViewWrapper;
    if(!tree||!tree.isConnected)return result;
    const rows=tree.getAttribute('rows');
    if(rows==='thread-row')result.view='table';
    else if(rows==='thread-card')result.view=tree.classList.contains('cards-row-compact')?'cards-two':'cards-three';
    // Only an actual initialized folder or synthetic view can establish scope.
    if(wrapper?.dbView){
      if(w.gFolder||wrapper.isSynthetic===true)result.unified=tree.classList.contains('is-unified');
      if(typeof wrapper.showThreaded==='boolean')result.threaded=wrapper.showThreaded;
      if(typeof wrapper.showGroupedBySort==='boolean')result.grouped=wrapper.showGroupedBySort;
      if(typeof wrapper.isSynthetic==='boolean')result.indexed=isIndexedConversationView(wrapper);
    }
    const collapsed=w.paneLayout?.messagePaneSplitter?.isCollapsed;
    if(typeof collapsed==='boolean')result.readerVisible=!collapsed;
  }catch{}
  return result;
}
function y26ObserveCompatibilityPrefs(prefs,notify) {
  const installed=[];
  const observer={observe(_subject,topic){if(topic==='nsPref:changed')notify();}};
  for(const pref of Object.values(Y26_COMPAT_PREFS)){
    try{prefs.addObserver(pref,observer);installed.push(pref);}catch{}
  }
  return ()=>{for(const pref of installed)try{prefs.removeObserver(pref,observer);}catch{}};
}

class Controller {
  constructor(extension) { this.extension=extension; this.alertAppearance=new AlertAppearance(extension,typeof Services === 'undefined' ? null : Services.ww,typeof Services === 'undefined' ? null : Services.wm,hdr=>this.server?.peekReady(hdr)); this.docs=new Map(); this.panes=new Map(); this.timer=null; this.settings=null; this.refreshTimer=null; this.server=new MimeReader(extension,()=>this.scheduleRefresh()); this.logos=new OnlineLogos(()=>this.scheduleRefresh(),()=>{for(const root of [...this.panes.keys(),...this.docs.keys()])for(const img of root.querySelectorAll('.y26-contact-photo'))if(img.getAttribute('src')?.startsWith('data:image/png;'))img.remove();}); this.photos=new LocalContactPhotos(()=>this.scheduleRefresh(),()=>{for(const root of [...this.panes.keys(),...this.docs.keys()])for(const img of root.querySelectorAll('.y26-contact-photo'))if(img.getAttribute('src')?.startsWith('data:image/jpeg;'))img.remove();}); }
  configure(s) {
    const next={logoProvider:s.avatars===true&&onlineLogoProviders(s.logoProvider).length>0?s.logoProvider:'none',logoSubdomainFallback:s.logoSubdomainFallback===true,notificationStyle:s.notificationStyle==='application'?'application':'custom',notificationPreview:s.notificationPreview!==false,notificationImapPreview:s.notificationImapPreview===true,localContactPhotos:s.avatars===true&&s.localContactPhotos===true,includeDrafts:s.includeDrafts===true,height:Math.min(105,Math.max(70,s.height)),accent:s.accent,timeMode:normalizeTimeMode(s.timeMode),readerActionsMode:['icon','iconText'].includes(s.readerActionsMode)?s.readerActionsMode:'iconText',readerSenderAddress:s.readerSenderAddress===true,avatars:s.avatars,senderNameOnly:s.senderNameOnly===true,shortNames:s.shortNames,accountLabelMode:accountLabelMode(s),previews:s.previews,mimePreviews:s.previews&&s.mimePreviews===true,actionRead:s.actionRead===true,actionReply:s.actionReply===true,actionReplyAll:s.actionReplyAll===true,actionForward:s.actionForward===true,actionArchive:s.actionArchive===true,actionSpam:s.actionSpam===true,actionDelete:s.actionDelete===true};
    this.themeSelections = y26Selections(s);
    const isolated = s.themeOnly === true && this.settings &&
      Object.keys(next).every(key => next[key] === this.settings[key]);
    for (const [doc, entry] of this.docs) {
      try {
        if (!entry.w.closed && entry.w.document === doc && doc.documentURI === entry.url &&
            doc.readyState !== 'loading') y26MarkThemes(doc.documentElement, this.themeSelections);
      } catch { /* A closing window must not prevent updates to other documents. */ }
    }
    this.alertAppearance?.configure(next.notificationStyle,this.themeSelections,next.accent,next.notificationPreview,next.notificationImapPreview);
    if (isolated) return;
    for(const state of this.panes.values()){state.lastForegroundPreview=null;state.lastSelectedPreview=null;state.lastSelectedUpdate=null;closeLeftConversation(state);if(state.includeDrafts!==(s.includeDrafts===true)){cancelLocalLookup(state);state.leftIndexCache=null;}state.includeDrafts=s.includeDrafts===true;}
    this.settings=next;
    this.server.configure(this.settings.mimePreviews);
    this.photos.configure(this.settings.localContactPhotos);
    this.logos.configure(this.settings.logoProvider,this.settings.logoSubdomainFallback);
    if(!s.previews || !this.settings.mimePreviews) for(const [tree] of this.panes){for(const el of tree.querySelectorAll('.y26-excerpt'))el.remove();for(const el of tree.querySelectorAll('[data-y26-preview-slot]'))el.removeAttribute('data-y26-preview-slot');}
    this.discover();
    if (this.timer===null) this.timer=setInterval(()=>this.discover(),1000);
  }
  scheduleRefresh() {
    if(!this.settings||this.refreshTimer!==null)return;
    this.refreshTimer=setTimeout(()=>{this.refreshTimer=null;if(!this.settings)return;for(const state of this.panes.values())if(state.tree.isConnected&&this.canReadVisibleRows(state))state.schedule?.();for(const [doc,entry] of this.docs)if(doc.documentURI==='about:message'&&this.canReadReader(entry.w))this.style(entry.w);},0);
  }
  style(w) {
    if (!w || w.closed || !w.document) return;
    const d=w.document;
    const url=d.documentURI;
    if (!['chrome://messenger/content/messenger.xhtml','chrome://messenger/content/messengercompose/messengercompose.xhtml','chrome://calendar/content/calendar-event-dialog.xhtml','chrome://calendar/content/calendar-item-iframe.xhtml','chrome://calendar/content/calendar-event-dialog-attendees.xhtml','about:3pane','about:message','about:addressbook','chrome://messenger/content/addressbook/abMailListDialog.xhtml','chrome://messenger/content/multimessageview.xhtml'].includes(url)) return;
    if (d.readyState==='loading') return;
    if (!this.docs.has(d)) {
      const u=w.windowUtils;
      const uri=this.extension.rootURI.resolve('theme.css');
      u.loadSheetUsingURIString(uri,u.USER_SHEET);
      this.docs.set(d,{w,u,uri,url});
    }
    if (url === 'chrome://calendar/content/calendar-item-iframe.xhtml') {
      const entry = this.docs.get(d);
      if (!entry.calendarAuthorURI) {
        try {
          const uri = this.extension.rootURI.resolve('calendar-item-author.css');
          entry.u.loadSheetUsingURIString(uri, entry.u.AUTHOR_SHEET);
          entry.calendarAuthorURI = uri;
        } catch { /* Retry on a later existing style pass. */ }
      }
    }
    if (url === 'chrome://messenger/content/messenger.xhtml') installCalendarPrototype(d, this.docs.get(d));
    assign(d.documentElement,'data-y26-accent',this.settings.accent);
    y26MarkThemes(d.documentElement, this.themeSelections);
    assign(d.documentElement,'data-y26-reader-actions',this.settings.readerActionsMode);
    if(url==='chrome://messenger/content/messengercompose/messengercompose.xhtml')applyComposeIndicator(w,this.docs.get(d));
    // Event and task dialogs share this native chrome iframe. Never inspect its description editor.
    if(url==='chrome://calendar/content/calendar-event-dialog.xhtml'){
      try{this.styleCalendarEditorFrame(d.getElementById('calendar-item-panel-iframe'));}catch{}
    }
    if(url==='about:addressbook'){
      const entry=this.docs.get(d);
      try{applyAddressBookCardHeight(w,entry);}catch{}
      // Native search-bar has an open shadow root with no exposed input part.
      // Style only its existing input; do not read the search term or change handlers.
      try{
        const host=d.getElementById('searchInput');
        const root=host?.localName==='search-bar'?host.shadowRoot:null;
        if(root&&entry.searchStyle?.getRootNode()!==root){
          entry.searchStyle?.remove();
          const st=d.createElement('style');
          st.textContent='@media (forced-colors: none) and (prefers-contrast: no-preference) { input:not(:disabled,[readonly],[aria-invalid="true"],:user-invalid) { border-color: transparent !important; border-block-end-color: var(--search-bar-border-color) !important; box-shadow: none !important; } input:not(:disabled,[readonly],[aria-invalid="true"],:user-invalid):focus { outline: none !important; border-block-end-color: var(--focus-outline-color) !important; } }';
          root.append(st);entry.searchStyle=st;
        }
      }catch{}
      // The mailing-list UI is an in-content SubDialog, not a top-level window.
      // Restrict to the known stack and exact chrome URI before accessing contentWindow.
      try{
        for(const frame of d.querySelectorAll('#dialogStack > .dialogOverlay .dialogFrame')){
          if(frame.currentURI?.spec==='chrome://messenger/content/addressbook/abMailListDialog.xhtml')this.style(frame.contentWindow);
        }
      }catch{}
    }
    if(url==='about:message'){applyMessageHeaderChrome(w,this.settings,this.docs.get(d));try{paintReaderAvatar(w,this.settings,{photoProvider:this.photos,logoProvider:this.logos},this.canReadReader(w));}catch{}}
  }
  styleCalendarEditorFrame(frame) {
    const editorURI = 'chrome://calendar/content/calendar-item-iframe.xhtml';
    // XUL iframe exposes the loaded URI through its docShell, independent of src.
    if (frame?.namespaceURI !== 'http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul' ||
        frame.localName !== 'iframe' ||
        frame.docShell?.QueryInterface(Ci.nsIWebNavigation).currentURI?.spec !== editorURI) {
      return false;
    }

    const editorWindow = frame.contentWindow;
    const editorDocument = editorWindow?.document;
    if (editorDocument?.documentURI !== editorURI || editorDocument.readyState === 'loading') {
      return false;
    }

    this.style(editorWindow);
    return this.docs.has(editorDocument);
  }
  selectedCalendarEditorToolbar(doc, tabmail) {
    const tab = tabmail?.currentTabInfo;
    if (tab?.mode?.name !== 'calendarEvent' && tab?.mode?.name !== 'calendarTask') {
      return null;
    }

    // Match the native wrapper and numbered iframe created together in calendar-tabs.js.
    const frame = tab.iframe;
    const frameIndex = /^calendarItemTabIframe(\d+)$/.exec(frame?.id)?.[1];
    const panel = tab.panel;
    const itemPanel = panel?.firstElementChild;
    if (frameIndex === undefined || panel?.id !== 'calendarItemTabWrapper' + frameIndex ||
        itemPanel?.id !== 'calendarItemTab' + frameIndex || frame.parentNode !== itemPanel ||
        frame.ownerDocument !== doc || !tabmail.contains(panel) || !this.styleCalendarEditorFrame(frame)) {
      return null;
    }

    const toolbar = doc.getElementById('event-tab-toolbar');
    return toolbar?.parentNode?.id === 'event-toolbox' && toolbar.parentNode.parentNode === itemPanel
      ? toolbar : null;
  }
  updateCalendarEditorToolbar(doc, tabmail) {
    const entry = this.docs.get(doc);
    if (!entry) return;
    let toolbar = null;
    try { toolbar = this.selectedCalendarEditorToolbar(doc, tabmail); } catch {}
    if (entry.calendarEditorToolbar === toolbar) return;
    entry.calendarEditorToolbar?.removeAttribute('data-y26-calendar-editor');
    if (toolbar) toolbar.setAttribute('data-y26-calendar-editor', 'true');
    entry.calendarEditorToolbar = toolbar;
  }
  canReadReader(w){
    try{
      const owner=Services.wm.getMostRecentWindow('mail:3pane'), tabmail=owner?.document.getElementById('tabmail');
      if(!owner||owner.closed||!tabmail||w.document.visibilityState!=='visible'||owner.document.visibilityState==='hidden'||!(owner.document.hasFocus()||Services.focus?.activeWindow===owner))return false;
      if(typeof owner.STATE_MINIMIZED==='number'&&owner.windowState===owner.STATE_MINIMIZED)return false;
      const pane=tabmail.currentAbout3Pane?.document.getElementById('messagePane');
      return tabmail.currentAboutMessage===w||(!pane?.messageBrowser?.hidden&&pane?.messageBrowser?.contentWindow===w);
    }catch{return false;}
  }
  attach(w, owner=null) {
    if (!w || w.closed || w.document?.documentURI!=='about:3pane') return;
    this.style(w);
    const tree=w.document.getElementById('threadTree');
    if (!tree) return;
    let state=this.panes.get(tree);
    if (!state) {
      state={w,tree,owner,photoProvider:this.photos,logoProvider:this.logos,cls:null,old:null,applied:null,failed:false,raf:null,verify:null,observer:null};
      const schedule=()=>{
        if(state.raf!==null) return;
        state.raf=w.requestAnimationFrame(()=>{
          state.raf=null;
          if(!this.panes.has(tree))return;
          try{this.update(state);}catch{this.disablePane(state);return;}
          try{this.updateReaderEmpty(state);}catch{this.removeReaderEmpty(state);}
        });
      };
      state.schedule=schedule;
      state.navigationActive=()=>!!this.settings&&this.panes.has(tree)&&this.isActive(state);
      state.cancelNavigationOnInput=event=>{if(event.isTrusted)cancelLocalNavigation(state);};
      w.addEventListener('pointerdown',state.cancelNavigationOnInput,true);
      w.addEventListener('keydown',state.cancelNavigationOnInput,true);
      state.navigationOwner=owner?.document;
      state.cancelNavigationOnTab=event=>{cancelLocalNavigation(state);
        // Native TabSelect supplies the previous tab even when Settings is now selected.
        const tabs=owner?.document.getElementById('tabmail');
        const actual=tabs?.currentTabInfo?.mode?.name==='mail3PaneTab'?tabs.currentTabInfo:event?.detail?.previousTabInfo;
        if(actual?.mode?.name==='mail3PaneTab'&&tabs.tabInfo.includes(actual)){
          (this.compatibilityMailTabs??=new WeakMap()).set(owner,actual);
        }
        if(this.photos.enabled&&this.photos.index?.size===0)this.photos.index=null;if(this.selectedMailPane(state))schedule();};
      // Check the gate at the scheduled render, not during an in-progress native focus/tab transition.
      state.resumePreviewOnFocus=()=>{if(this.selectedMailPane(state))schedule();};
      state.focusOwner=owner;
      owner?.addEventListener?.('focus',state.resumePreviewOnFocus,true);
      owner?.addEventListener?.('activate',state.resumePreviewOnFocus,true);
      w.addEventListener('focus',state.resumePreviewOnFocus,true);
      w.document.addEventListener('visibilitychange',state.resumePreviewOnFocus);
      state.navigationOwner?.addEventListener('TabSelect',state.cancelNavigationOnTab,true);
      // Ignore our own text/element writes, but observe native row identity and recycling.
      const ownNode=n=>n?.nodeType===1&&n.matches(OWN_NODES);
      state.observer=new w.MutationObserver(records=>{
        if(records.some(m=>{
          if(m.target.closest?.(OWN_NODES)||m.target.parentElement?.closest(OWN_NODES))return false;
          if(m.type!=='childList')return true;
          const nodes=[...m.addedNodes,...m.removedNodes];
          // Native row rebuilds may remove our nodes; reapply in that case.
          return nodes.some(n=>!ownNode(n))||Array.from(m.removedNodes).some(ownNode);
        }))schedule();
      });
      state.observer.observe(tree,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['id','aria-label','data-row','title','data-properties','rows','class','index','hidden']});
      tree.addEventListener('scroll',schedule,{passive:true,capture:true});
      state.conversationClick=event=>{if(this.isActive(state))openClickedConversation(state,event);};
      tree.addEventListener('click',state.conversationClick);
      state.nativeUnjunkPointer=event=>rememberNativeUnjunk(state,event);
      state.nativeUnjunkClick=event=>routeNativeUnjunk(state,event,this.isActive(state));
      tree.addEventListener('pointerdown',state.nativeUnjunkPointer,true);
      tree.addEventListener('click',state.nativeUnjunkClick,true);
      state.readerSelectionChanged=()=>{this.removeReaderEmpty(state);schedule();};
      tree.addEventListener('select',state.readerSelectionChanged);
      state.folderPreviewChanged=()=>{this.removeReaderEmpty(state);state.lastForegroundPreview=null;state.lastSelectedPreview=null;state.lastSelectedUpdate=null;schedule();};
      w.addEventListener('folderURIChanged',state.folderPreviewChanged);
      this.panes.set(tree,state);
    }
    const browser=w.document.getElementById('messagePane')?.messageBrowser;
    if(state.conversationBrowser!==browser){
      state.conversationBrowser?.removeEventListener('MsgLoaded',state.schedule,true);
      state.conversationBrowser=browser;
      browser?.addEventListener('MsgLoaded',state.schedule,true);
    }
    if(owner)state.owner=owner;
    this.lastMailState=state;
    try{this.update(state);}catch{this.disablePane(state);}
    try{this.updateReaderEmpty(state);}catch{this.removeReaderEmpty(state);}
    try{this.style(w.messageBrowser?.contentWindow);}catch{}
  }
  removeReaderEmpty(state) {
    try{state.readerEmpty?.remove();}catch{}
    state.readerEmpty=null;
    state.readerEmptyPane=null;
  }
  updateReaderEmpty(state) {
    if(state.failed||!this.panes.has(state.tree)){this.removeReaderEmpty(state);return;}
    let pane=null,kind=null;
    try{
      const doc=state.w.document,tree=state.tree,view=tree.view,wrapper=state.w.gViewWrapper;
      pane=doc.documentURI==='about:3pane'?doc.getElementById('messagePane'):null;
      if(!pane||pane.hidden||pane.hasAttribute('data-y26-conversation')||pane.classList.contains('collapsed-by-splitter')||!this.selectedMailPane(state))throw 0;
      const selectionCount=view?.selection?.count,rowCount=view?.rowCount;
      if(!Number.isInteger(selectionCount)||selectionCount!==0||!Number.isInteger(rowCount)||rowCount<0)throw 0;
      if(typeof pane.isMessageBrowserVisible!=='function'||pane.isMessageBrowserVisible()||
          typeof pane.isMultiMessageBrowserVisible!=='function'||pane.isMultiMessageBrowserVisible()||
          typeof pane.isWebBrowserVisible!=='function'||pane.isWebBrowserVisible()||
          pane.querySelector(':scope > conversation-view:not([hidden])'))throw 0;
      if(!wrapper||typeof wrapper.isFolderLoading!=='function'||wrapper.isFolderLoading()||wrapper.searching!==false)throw 0;
      const notifications=doc.getElementById('threadPaneNotificationBox');
      if(notifications?.children?.length)throw 0;
      // Zero rows can represent a filter result or hidden rows rather than a truly
      // empty folder. Use neutral copy and never query folder/message data to decide.
      kind=rowCount>0?'select':'empty-view';
    }catch{kind=null;}
    if(!kind){this.removeReaderEmpty(state);return;}
    if(state.readerEmptyPane!==pane||state.readerEmpty?.parentNode!==pane)this.removeReaderEmpty(state);
    if(!state.readerEmpty){
      const node=pane.ownerDocument.createElement('div');
      node.className='y26-reader-empty';
      node.setAttribute('role','status');
      node.setAttribute('data-state',kind);
      const art=pane.ownerDocument.createElement('span');
      art.className='y26-reader-empty-art';
      art.setAttribute('aria-hidden','true');
      const envelope=pane.ownerDocument.createElement('span');
      envelope.className='y26-reader-empty-envelope';
      art.appendChild(envelope);
      const label=pane.ownerDocument.createElement('span');
      label.className='y26-reader-empty-label';
      node.append(art,label);
      pane.appendChild(node);
      state.readerEmpty=node;
      state.readerEmptyPane=pane;
    }
    if(state.readerEmpty.getAttribute('data-state')!==kind)state.readerEmpty.setAttribute('data-state',kind);
    const label=state.readerEmpty.querySelector('.y26-reader-empty-label');
    const text=kind==='empty-view'?'No message to display':'Select a message to read';
    if(label?.textContent!==text)label.textContent=text;
  }
  isActive(state) {
    try {
      const owner=state.owner, tabmail=owner?.document.getElementById('tabmail');
      return !!owner && !owner.closed && owner.document.hasFocus() &&
        Services.wm.getMostRecentWindow('mail:3pane')===owner &&
        tabmail?.currentTabInfo?.mode?.name==='mail3PaneTab' &&
        tabmail.currentTabInfo.chromeBrowser?.contentWindow===state.w &&
        state.w.document.visibilityState==='visible';
    } catch {return false;}
  }
  // The selected native mail tab and the frontmost native window are separate checks.
  // Never infer foreground from a recent click, stale event, or most-recent window.
  currentNativeMailPane(tabmail) {
    try {
      const selected=tabmail?.currentAbout3Pane;
      if(selected)return selected;
      const tab=tabmail?.currentTabInfo;
      return tab?.mode?.name==='mail3PaneTab'?tab.chromeBrowser?.contentWindow||null:null;
    }catch{return null;}
  }
  selectedMailPane(state) {
    try {
      const owner=state.owner, tabmail=owner?.document.getElementById('tabmail');
      return !!owner&&!owner.closed&&!!state.tree.isConnected&&this.currentNativeMailPane(tabmail)===state.w;
    }catch{return false;}
  }
  previewGate(state) {
    try {
      const owner=state.owner, tabmail=owner?.document.getElementById('tabmail');
      if(!owner||owner.closed||!tabmail||!state.tree.isConnected)return 'unavailable';
      if(!this.selectedMailPane(state))return 'different-tab';
      if(typeof owner.STATE_MINIMIZED==='number'&&owner.windowState===owner.STATE_MINIMIZED)return 'minimized';
      if(state.w.document.visibilityState!=='visible'||owner.document.visibilityState==='hidden')return 'hidden';
      const focus=Services.focus;
      if(focus?.activeWindow===owner)return 'foreground';
      const activeContext=focus?.activeBrowsingContext, ownerContext=owner.browsingContext;
      if(activeContext&&ownerContext&&(activeContext===ownerContext||activeContext.id!=null&&activeContext.id===ownerContext.id))return 'foreground';
      return owner.document.hasFocus()||state.w.document.hasFocus?.()?'foreground':'unfocused';
    }catch{return 'unavailable';}
  }
  canReadVisibleRows(state) {return this.previewGate(state)==='foreground';}
  renderPane(state) {
    const gate=this.previewGate(state);
    const counts=renderRows(state.tree,this.settings,this.server,gate==='foreground',state);
    state.stats=counts;
    // Preserve the last selected-pane sample even if the foreground gate rejects it.
    // Settings tab and unrelated panes must not overwrite this evidence.
    if(counts&&this.settings.previews&&this.selectedMailPane(state)){
      state.lastSelectedPreview={...counts,gate,sessionPending:this.server.jobs.size,sessionStarted:this.server.started,sessionCompleted:this.server.completed,observedAt:Date.now()};
    }
  }
  recoverVerifiedLayout(state,compact) {
    // The existing discovery pass can recover a suspended native rAF only if the
    // exact same layout has already reached the expected height. No forced reset.
    if(!this.canReadVisibleRows(state)||!Number.isFinite(state.verifyStartedAt)||Date.now()-state.verifyStartedAt<2000)return false;
    const tree=state.tree,target=this.settings.height, sample=tree.querySelector(ROW);
    if(state.compact!==compact||state.applied!==target||state.cls!==tree._rowElementClass||state.cls?.ROW_HEIGHT!==target||!tree.classList.contains('y26-roomy-cards')||!sample)return false;
    const height=sample.getBoundingClientRect().height;
    if(!Number.isFinite(height)||Math.abs(height-target)>1)return false;
    try{state.w.cancelAnimationFrame(state.verify);}catch{return false;}
    state.verify=null;state.verifyStartedAt=null;state.verifyRecovered=(state.verifyRecovered||0)+1;
    return true;
  }
  update(state) {
    const selected=this.selectedMailPane(state);
    if(selected){
      const tab=state.owner?.document.getElementById('tabmail')?.currentTabInfo;
      if(tab?.mode?.name==='mail3PaneTab')(this.compatibilityMailTabs??=new WeakMap()).set(state.owner,tab);
    }
    let stage='exception';
    try{stage=this.updatePane(state)||'complete';}
    finally{if(selected&&this.settings?.previews)state.lastSelectedUpdate={stage,gate:this.previewGate(state),verifyRecovered:state.verifyRecovered||0,observedAt:Date.now()};}
  }
  updatePane(state) {
    const {tree,w}=state;
    state.includeDrafts=this.settings.includeDrafts===true;
    advanceLocalNavigation(state);
    try{rememberSentFolder(state,()=>!!this.settings&&this.panes.has(tree)&&this.canReadVisibleRows(state));}catch{}
    // Automatic local conversation matching disabled in this stability candidate.
    try{warmLeftConversation(state,()=>!!this.settings&&this.panes.has(tree)&&this.canReadVisibleRows(state));}catch{}
    try{paintConversation(state,this.settings);}catch{removeConversation(state);}
    try{paintFullConversationButton(state);}catch{removeFullConversationButton(state);}
    try{if(paintThreadSummary(state,this.settings,w=>this.style(w)))removeLocalButton(state);else paintLocalButton(state);}catch{removeThreadSummary(state);removeLocalButton(state);}
    const cardMode=tree.getAttribute('rows')==='thread-card';
    if(w.matchMedia('(forced-colors: active)').matches) {this.restore(state);return 'forced-colors';}
    if(!cardMode) {
      state.failed=false;state.compact=undefined;
      if(state.cls || tree.classList.contains('y26-roomy-cards')) this.restore(state);
      if(tree.getAttribute('rows')==='thread-row') {
        if(!tree.classList.contains('y26-table-excerpts')) tree.classList.add('y26-table-excerpts');
        this.renderPane(state);
      } else if(tree.classList.contains('y26-table-excerpts')) this.restore(state);
      return tree.getAttribute('rows')==='thread-row'?'rendered':'unsupported-layout';
    }
    if(tree.classList.contains('y26-table-excerpts')) this.restore(state);
    const compact=tree.classList.contains('cards-row-compact');
    // Do not consume a layout transition while a native rebuild is being verified.
    if(state.verify!==null&&!this.recoverVerifiedLayout(state,compact))return 'layout-verification';
    const modeChanged=compact!==state.compact;state.compact=compact;
    if(compact!==tree.classList.contains('y26-two-row-cards')) {if(compact) tree.classList.add('y26-two-row-cards');else tree.classList.remove('y26-two-row-cards');}
    if(modeChanged)state.failed=false;
    if(state.failed) return 'layout-failed';
    const cls=tree._rowElementClass;
    if(!cls || typeof cls.ROW_HEIGHT!=='number' || typeof tree.reset!=='function' || !tree.querySelector(ROW)) return 'no-native-row';
    const target=this.settings.height;
    if (state.cls && state.cls!==cls) {this.restore(state);state.compact=compact;if(compact)tree.classList.add('y26-two-row-cards');}
    const actual=tree.querySelector(ROW)?.getBoundingClientRect().height;
    if (!actual) return 'no-row-height';
    // Native density/font changes can replace ROW_HEIGHT. Preserve the newest native value.
    if(state.cls!==cls || cls.ROW_HEIGHT!==state.applied) {state.cls=cls;state.old=cls.ROW_HEIGHT;}
    if(modeChanged || state.applied!==target || cls.ROW_HEIGHT!==target || !tree.classList.contains('y26-roomy-cards') || Math.abs(actual-target)>1) {
      cls.ROW_HEIGHT=target;
      state.applied=target;
      tree.style.setProperty('--y26-roomy-height',target+'px');
      tree.classList.add('y26-roomy-cards');
      if(target < 88) tree.classList.add('y26-compact-height');
      else tree.classList.remove('y26-compact-height');
      tree.reset();
      // The console prototype needed two animation frames for the native rebuild.
      state.verifyStartedAt=Date.now();
      state.verify=w.requestAnimationFrame(()=>{
        state.verify=w.requestAnimationFrame(()=>{
          state.verify=null;state.verifyStartedAt=null;
          if(!this.panes.has(tree) || !tree.isConnected) return;
          try {
            if(tree.getAttribute('rows')!=='thread-card') {this.restore(state);return;}
            if(tree.classList.contains('cards-row-compact')!==compact||this.settings.height!==target){this.update(state);return;}
            const sample=tree.querySelector(ROW);
            if(!sample)return;
            if(Math.abs(sample.getBoundingClientRect().height-target)>1) {this.disablePane(state);return;}
            this.renderPane(state);
          } catch {this.disablePane(state);}
        });
      });
      return 'layout-verification';
    }
    if (tree.classList.contains('y26-roomy-cards')) {this.renderPane(state);return 'rendered';}
    return 'no-card-layout';
  }
  restore(state) {
    const {tree,cls,old,applied}=state;
    if(state.verify!==null){try{state.w.cancelAnimationFrame(state.verify);}catch{};state.verify=null;}state.verifyStartedAt=null;
    closeLeftConversation(state);
    state.inlineToggleFocus=null;
    state.nativeUnjunkDown=null;state.nativeUnjunkTargets=new WeakMap();
    state.leftWarmJob=null;state.leftWarmAttempt=null;state.leftNativeMemory=null;state.leftIndexCache=null;clearUnifiedSent(state);
    clearRows(tree);
    
    tree.classList.remove('y26-roomy-cards');
    tree.classList.remove('y26-two-row-cards');
    tree.classList.remove('y26-table-excerpts');
    tree.classList.remove('y26-compact-height');
    tree.style.removeProperty('--y26-roomy-height');
    if(cls && cls.ROW_HEIGHT===applied && typeof old==='number') {
      cls.ROW_HEIGHT=old;
      if(tree._rowElementClass===cls && tree.isConnected && typeof tree.reset==='function') tree.reset();
    }
    state.cls=null;state.old=null;state.applied=null;state.stats=null;
  }
  disablePane(state) {state.failed=true;this.removeReaderEmpty(state);try{this.restore(state);}catch{};}
  discover() {
    if(!this.settings) return;
    for(const [tree,state] of this.panes) if(state.w.closed || !tree.isConnected) {this.removeReaderEmpty(state);state.observer.disconnect();closeLeftConversation(state);state.leftWarmJob=null;state.leftNativeMemory=null;state.leftIndexCache=null;clearUnifiedSent(state); state.conversationRetryCancelled=true;state.sentMemoryJob=null;state.sentMemory=null;cancelLocalNavigation(state);state.w.removeEventListener('pointerdown',state.cancelNavigationOnInput,true);state.w.removeEventListener('keydown',state.cancelNavigationOnInput,true);state.navigationOwner?.removeEventListener('TabSelect',state.cancelNavigationOnTab,true);state.focusOwner?.removeEventListener?.('focus',state.resumePreviewOnFocus,true);state.focusOwner?.removeEventListener?.('activate',state.resumePreviewOnFocus,true);state.w.removeEventListener('focus',state.resumePreviewOnFocus,true);state.w.document.removeEventListener('visibilitychange',state.resumePreviewOnFocus);removeConversation(state);removeFullConversationButton(state);cancelLocalLookup(state);removeThreadSummary(state);removeLocalButton(state);state.conversationBrowser?.removeEventListener('MsgLoaded',state.schedule,true);tree.removeEventListener('click',state.conversationClick);tree.removeEventListener('pointerdown',state.nativeUnjunkPointer,true);tree.removeEventListener('click',state.nativeUnjunkClick,true);tree.removeEventListener('select',state.readerSelectionChanged);state.w.removeEventListener('folderURIChanged',state.folderPreviewChanged); tree.removeEventListener('scroll',state.schedule,true); if(state.verify!==null)try{state.w.cancelAnimationFrame(state.verify);}catch{}; if(state.raf!==null) try{state.w.cancelAnimationFrame(state.raf);}catch{};this.panes.delete(tree);}
    for (const [d, entry] of this.docs) {
      if (entry.w.closed || entry.w.document !== d) {
        try{restoreAddressBookCardHeight(entry);}catch{}
        removeCalendarAuthorSheet(entry);
        entry.calendarEditorToolbar?.removeAttribute('data-y26-calendar-editor');
        try { y26MarkThemes(d.documentElement); } catch {}
        this.docs.delete(d);
      }
    }
    const en=Services.wm.getEnumerator(null);
    while(en.hasMoreElements()) {
      const w=en.getNext();
      try {
        this.style(w);
        if(w.document?.documentURI!=='chrome://messenger/content/messenger.xhtml') continue;
        const tabmail=w.document.getElementById('tabmail');
        this.updateCalendarEditorToolbar(w.document, tabmail);
        this.attach(this.currentNativeMailPane(tabmail),w);
        this.style(tabmail?.currentAboutMessage);
        // Only the selected native Address Book tab; never inspect other content documents.
        try{const browser=tabmail?.currentTabInfo?.browser;if(browser?.currentURI?.spec==='about:addressbook')this.style(browser.contentWindow);}catch{}
      } catch { /* Do not log message contents or addresses. */ }
    }
  }
  diagnostics() {
    const total={panes:0,...blankCounts()};
    for(const [tree,state] of this.panes) if(tree.isConnected && state.stats && this.settings?.previews) {total.panes++;for(const k of Object.keys(state.stats)) total[k]+=state.stats[k];}
    total.serverSession={started:this.server.started,completed:this.server.completed,errors:this.server.errors,empty:this.server.empty,pending:this.server.jobs.size,stalled:this.server.stalledJobs(),cache:this.server.entries.size,oldestPendingMs:Math.max(0,...Array.from(this.server.jobs.values(),j=>Date.now()-j.startedAt))};
    total.geometry=null;total.cardMode=null;
    const last=this.lastMailState;
    total.previewGate=last?this.previewGate(last):'unavailable';
    total.previewSettings={previews:this.settings?.previews===true,mimePreviews:this.settings?.mimePreviews===true};
    const foreground=last?.lastForegroundPreview;
    if(foreground&&this.settings?.previews){const {observedAt,...sample}=foreground;total.lastForegroundPreview={...sample,ageMs:Math.max(0,Date.now()-observedAt)};}
    for(const key of ['lastSelectedPreview','lastSelectedUpdate']){const saved=last?.[key];if(saved&&this.settings?.previews){const {observedAt,...sample}=saved;total[key]={...sample,ageMs:Math.max(0,Date.now()-observedAt)};}}
    try{total.avatarLogos=avatarLogoDiagnostics(last,this.settings);}catch{total.avatarLogos=null;}
    total.conversation=last?.tree.isConnected?conversationDiagnostics(last.tree,last.w):null;
    if(total.conversation){
      const target=localConversationTarget(last.tree,last.w), candidate=last.localResult;
      const r=target&&candidate?.entries.some(e=>e.key===target.key)?candidate:null;
      const entries=r?.entries||[];
      let sameFolder=null,crossFolder=null;
      if(r){sameFolder=entries.filter(e=>e.hdr.folder.URI===target.hdr.folder.URI).length;crossFolder=entries.length-sameFolder;}
      let referenceCount=null,openSentDBs=null;
      try{if(target?.hdr){referenceCount=target.hdr.numReferences;openSentDBs=localDatabases(localDbService(),target.hdr).filter(db=>!!(db.folder.flags&Ci.nsMsgFolderFlags.SentMail)).length;}}catch{}
      let emptyCards=0,emptyStateMissing=0,maxCenterError=null;
      try{for(const row of last.tree.querySelectorAll(ROW)){
        const card=row.querySelector('.card-container'),sender=row.querySelector('.sender'),subject=row.querySelector('.subject');
        if(!card||!sender||!subject?.textContent?.trim()||card.hasAttribute('data-y26-thread')||card.querySelector('.y26-excerpt')?.textContent?.trim())continue;
        const c=card.getBoundingClientRect(),a=sender.getBoundingClientRect(),b=subject.getBoundingClientRect();
        if(c.height<=0||a.height<=0||b.height<=0)continue;
        emptyCards++;if(!card.hasAttribute('data-y26-two-lines'))emptyStateMissing++;
        const actual=emptyCardCenter(card);const delta=Math.round(Math.abs(actual?.error??((a.top+b.bottom-c.top-c.bottom)/2))*10)/10;
        maxCenterError=Math.max(maxCenterError??0,delta);
      }}catch{}
      Object.assign(total.conversation,{selectedReferenceCount:referenceCount,openSentDBs,sentMemoryHeaders:last.sentMemory?.byKey.size??0,sentMemoryLimited:last.sentMemory?.limited??null,sentMemorySource:last.sentMemory?.source??null,autoSentStatus:last.autoSentStatus??null,leftInboxStatus:last.leftInboxStatus??null,leftInboxHeaders:last.leftNativeMemory?.incoming?last.leftNativeMemory.byKey.size:0,emptyCards,emptyStateMissing,maxCenterError,localBusy:!!last.localBusy,localMatches:r?.entries.length??null,localSameFolder:sameFolder,localCrossFolder:crossFolder,localScanned:r?.scanned??null,localFolders:r?.folders??null,localLimited:r?.truncated??null,localLookupErrors:r?.lookupErrors??null,localSentDatabases:r?.sentDatabases??null,localSentMatches:r?.sentMatches??null,localNavigation:last.localNavigationStatus||'idle',localStatus:last.localStatus||'idle',summaryCards:last.threadSummary?.items.length??0,unifiedSentAccounts:last.unifiedSentCache?.size??0,unifiedSentHeaders:unifiedSentUsage(last.unifiedSentCache).headers,unifiedSentAttempted:last.unifiedSentAttempts?.size??0,unifiedSentBusy:!!last.unifiedSentJob});
    }
    for(const [tree] of this.panes){if(tree.isConnected&&tree.getAttribute('rows')==='thread-card')total.cardMode=tree.classList.contains('cards-row-compact')?'two':'three';}
    for(const [tree] of this.panes){
      if(!tree.classList.contains('is-unified')||tree.classList.contains('y26-compact-height'))continue;
      for(const row of tree.querySelectorAll(ROW)){
        const card=row.querySelector('.card-container'),date=row.querySelector('.date'),tag=row.querySelector('.account-indicator');
        if(!card||!date||!tag||!tag.getBoundingClientRect().height)continue;
        const c=card.getBoundingClientRect(),d=date.getBoundingClientRect(),t=tag.getBoundingClientRect();
        if(c.height<=0)continue;
        total.geometry={height:Math.round(c.height*10)/10,top:Math.round((d.top-c.top)*10)/10,bottom:Math.round((c.bottom-t.bottom)*10)/10};break;
      }
      if(total.geometry)break;
    }
    return total;
  }
  stop() {
    let failures=0;
    const step=fn=>{try{fn();}catch{failures++;}};
    const refresh=this.refreshTimer, timer=this.timer;
    this.refreshTimer=null;this.timer=null;
    this.settings=null;this.themeSelections={};
    if(refresh!==null)step(()=>clearTimeout(refresh));
    if(timer!==null)step(()=>clearInterval(timer));
    step(()=>this.alertAppearance?.stop());
    for(const state of this.panes.values()){
      step(()=>this.removeReaderEmpty(state));
      step(()=>state.observer.disconnect());
      step(()=>closeLeftConversation(state));
      state.leftWarmJob=null;state.leftNativeMemory=null;state.leftIndexCache=null;
      state.conversationRetryCancelled=true;state.sentMemoryJob=null;state.sentMemory=null;
      step(()=>clearUnifiedSent(state));
      step(()=>cancelLocalNavigation(state));
      step(()=>cancelLocalLookup(state));
      step(()=>state.w.removeEventListener('pointerdown',state.cancelNavigationOnInput,true));
      step(()=>state.w.removeEventListener('keydown',state.cancelNavigationOnInput,true));
      step(()=>state.navigationOwner?.removeEventListener('TabSelect',state.cancelNavigationOnTab,true));
      step(()=>state.focusOwner?.removeEventListener?.('focus',state.resumePreviewOnFocus,true));
      step(()=>state.focusOwner?.removeEventListener?.('activate',state.resumePreviewOnFocus,true));
      step(()=>state.w.removeEventListener('focus',state.resumePreviewOnFocus,true));
      step(()=>state.w.document.removeEventListener('visibilitychange',state.resumePreviewOnFocus));
      step(()=>removeConversation(state));
      step(()=>removeFullConversationButton(state));
      step(()=>removeThreadSummary(state));
      step(()=>removeLocalButton(state));
      step(()=>state.conversationBrowser?.removeEventListener('MsgLoaded',state.schedule,true));
      step(()=>state.tree.removeEventListener('click',state.conversationClick));
      step(()=>state.tree.removeEventListener('pointerdown',state.nativeUnjunkPointer,true));
      step(()=>state.tree.removeEventListener('click',state.nativeUnjunkClick,true));
      step(()=>state.tree.removeEventListener('select',state.readerSelectionChanged));
      step(()=>state.w.removeEventListener('folderURIChanged',state.folderPreviewChanged));
      step(()=>state.tree.removeEventListener('scroll',state.schedule,true));
      if(state.raf!==null)step(()=>state.w.cancelAnimationFrame(state.raf));
      step(()=>this.restore(state));
    }
    step(()=>this.server.clear());
    step(()=>this.photos.configure(false));
    step(()=>this.logos.configure('none'));
    this.panes.clear();this.lastMailState=null;
    for(const [doc,s] of this.docs){
      step(()=>y26MarkThemes(doc.documentElement));
      step(()=>restoreCalendarPrototype(s));
      step(()=>removeCalendarAuthorSheet(s));
      step(()=>restoreAddressBookCardHeight(s));
      let images=[];
      step(()=>{images=doc.querySelectorAll('.recipient-avatar > .y26-contact-photo');});
      for(const img of images)step(()=>img.remove());
      step(()=>removeComposeIndicator(s));
      step(()=>s.searchStyle?.remove());
      step(()=>doc.documentElement.removeAttribute('data-y26-accent'));
      step(()=>doc.documentElement.removeAttribute('data-y26-reader-actions'));
      step(()=>doc.getElementById('messageHeader')?.removeAttribute('data-y26-reader-actions'));
      step(()=>doc.getElementById('messageHeader')?.removeAttribute('data-y26-reader-sender-address'));
      step(()=>restoreReaderDate(doc,s));
      step(()=>s.u.removeSheetUsingURIString(s.uri,s.u.USER_SHEET));
      step(()=>s.calendarEditorToolbar?.removeAttribute('data-y26-calendar-editor'));
    }
    this.docs.clear();
    if(failures)step(()=>Services.console.logStringMessage('Y26 cleanup: '+failures+' step(s) failed; remaining steps were attempted.'));
  }
}
const LOGO_RESTART_PREF = 'extensions.modernbird.onlineLogos.cleanShutdownConsent';
const LOGO_NATIVE_ORIGINS = {google:'https://t0.gstatic.com/*',ddg:'https://icons.duckduckgo.com/*'};

function logoNativeOrigins(mode) {
  return onlineLogoProviders(mode).map(provider=>LOGO_NATIVE_ORIGINS[provider]);
}

class LogoConsentGuard {
  constructor(id, permissions, prefs, addons, invalidate) {
    this.id=id;
    this.permissions=permissions;
    this.prefs=prefs;
    this.addons=addons;
    this.invalidate=invalidate;
    this.consent=null;
    this.serial=0;
    this.listeners=new Set();
    this.closed=false;
    this.permissionChanged=(_event,{extensionId,removed})=>{
      if(extensionId!==id||!removed)return;
      const sensitive=removed.permissions?.includes('sensitiveDataUpload');
      const origins=removed.origins??[];
      if(!sensitive&&!origins.some(origin=>Object.values(LOGO_NATIVE_ORIGINS).includes(origin)))return;
      this.serial++;
      if(this.consent&&(sensitive||logoNativeOrigins(this.consent.mode).some(origin=>origins.includes(origin)))){
        this.consent=null;
        this.invalidate();
      }
      this.notify();
    };
    permissions.addListener(this.permissionChanged);
    // onShutdown does not say why an extension stops. Thunderbird announces a
    // replacement with onInstalling just before it stops the installed version;
    // disabling, removal and a failed installation announce themselves too.
    this.updating=false;
    const during=updating=>addon=>{if(addon.id===id)this.updating=updating;};
    this.addonListener={onInstalling:during(true),onDisabling:during(false),onUninstalling:during(false),onOperationCancelled:during(false)};
    addons.addAddonListener(this.addonListener);
    this.ready=this.restore();
  }
  clearCheckpoint() {
    this.prefs.clearUserPref(LOGO_RESTART_PREF);
    this.prefs.savePrefFile(null);
  }
  async restore() {
    try {
      const saved=this.prefs.getStringPref(LOGO_RESTART_PREF,'');
      if(!saved)return;
      // An active session leaves no reusable proof on disk. A crash, an
      // extension disable, or a failed consent-row update cannot renew it.
      this.clearCheckpoint();
      const consent=JSON.parse(saved);
      if(!this.valid(consent.revision,consent.mode))return;
      const serial=this.serial;
      if(await this.hasGrants(consent.mode)&&!this.closed&&serial===this.serial)this.consent=consent;
    } catch {
      this.consent=null;
    }
  }
  valid(revision,mode) {
    return typeof revision==='string'&&/^[a-zA-Z0-9-]{1,64}$/.test(revision)&&logoNativeOrigins(mode).length>0;
  }
  async hasGrants(mode) {
    const {permissions,origins}=await this.permissions.get(this.id);
    return permissions.includes('sensitiveDataUpload')&&logoNativeOrigins(mode).every(origin=>origins.includes(origin));
  }
  covers(revision,mode) {
    return !!this.consent&&this.consent.revision===revision&&this.valid(revision,mode)&&
      logoNativeOrigins(mode).every(origin=>logoNativeOrigins(this.consent.mode).includes(origin));
  }
  async state() {
    await this.ready;
    return {revision:this.consent?.revision??null,mode:this.consent?.mode??'none',serial:this.serial};
  }
  async commit(revision,mode,serial) {
    await this.ready;
    if(this.closed||serial!==this.serial)return false;
    const clearing=mode==='none'&&revision==='';
    if(!clearing&&(!this.valid(revision,mode)||!await this.hasGrants(mode)))return false;
    if(this.closed||serial!==this.serial)return false;
    this.consent=clearing?null:{revision,mode};
    this.serial++;
    if(clearing)this.invalidate();
    this.notify();
    return true;
  }
  notify() {
    for(const fire of this.listeners)fire.async().catch(()=>{});
  }
  subscribe(fire) {
    this.listeners.add(fire);
    return ()=>this.listeners.delete(fire);
  }
  close(isAppShutdown) {
    this.closed=true;
    this.addons.removeAddonListener(this.addonListener);
    this.permissions.removeListener(this.permissionChanged);
    this.listeners.clear();
    // Only a normal application shutdown or an update of this extension can
    // checkpoint remaining consent.
    if((isAppShutdown||this.updating)&&this.consent){
      try{
        this.prefs.setStringPref(LOGO_RESTART_PREF,JSON.stringify(this.consent));
        this.prefs.savePrefFile(null);
      }catch{
        try{this.clearCheckpoint();}catch{}
      }
    }
    this.consent=null;
  }
}

var modernMail = class extends ExtensionCommon.ExtensionAPI {
  getAPI(context) {
    if(!this.controller) {
      this.controller=new Controller(context.extension);
      const {ExtensionPermissions}=ChromeUtils.importESModule('resource://gre/modules/ExtensionPermissions.sys.mjs');
      const {AddonManager}=ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs');
      this.logoConsent=new LogoConsentGuard(context.extension.id,ExtensionPermissions,Services.prefs,AddonManager,()=>{
        if(this.controller.settings)this.controller.settings.logoProvider='none';
        this.controller.logos.configure('none');
        this.controller.scheduleRefresh();
      });
    }
    return {modernMail:{
      getLogoConsentState:async()=>this.logoConsent.state(),
      commitLogoConsent:async(revision,mode,serial)=>this.logoConsent.commit(revision,mode,serial),
      onLogoConsentChanged:new ExtensionCommon.EventManager({context,name:'modernMail.onLogoConsentChanged',register:fire=>this.logoConsent.subscribe(fire)}).api(),
      configure:async s=>{
        if(!this.logoConsent.covers(s.logoConsentRevision,s.logoProvider))s={...s,logoProvider:'none'};
        this.controller.configure(s);
      },getHostThemeMode:async()=>{const w=Services.wm.getMostRecentWindow('mail:3pane');if(!w||w.closed||w.document?.documentURI!=='chrome://messenger/content/messenger.xhtml')return null;return w.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';},getCompatibilityState:async()=>{
      const w=Services.wm.getMostRecentWindow('mail:3pane');
      return y26CompatibilitySnapshot(w,w?this.controller.compatibilityMailTabs?.get(w):null,Services.prefs);
    },onCompatibilityChanged:new ExtensionCommon.EventManager({context,name:"modernMail.onCompatibilityChanged",register:fire=>y26ObserveCompatibilityPrefs(Services.prefs,()=>fire.async().catch(()=>{}))}).api(),diagnostics:async()=>this.controller.diagnostics(),provideLogo:async(ticket,image,status)=>this.controller?.logos.finish(ticket,image,status),onLogoRequested:new ExtensionCommon.EventManager({context,name:"modernMail.onLogoRequested",register:fire=>this.controller.logos.bind(fire)}).api(),provideExcerpt:async(ticket,ok,text)=>this.controller?.server.finish(ticket,ok,text),onExcerptRequested:new ExtensionCommon.EventManager({context,name:"modernMail.onExcerptRequested",register:fire=>this.controller.server.bind(fire)}).api()}};
  }
  onShutdown(isAppShutdown) {
    this.logoConsent?.close(isAppShutdown);
    this.controller?.stop();
    this.controller=null;
  }
};
