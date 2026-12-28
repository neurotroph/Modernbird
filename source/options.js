const defaults={height:94,accent:'indigo',timeMode:'today',readerActionsMode:'iconText',readerSenderAddress:false,avatars:true,localContactPhotos:false,logoProvider:'none',logoSubdomainFallback:false,notificationStyle:'custom',notificationPreview:true,notificationImapPreview:false,senderNameOnly:false,accountLabelMode:'short',previews:false,mimePreviews:false,includeDrafts:false,actionRead:true,actionReply:true,actionReplyAll:true,actionForward:true,actionArchive:false,actionSpam:false,actionDelete:false};
const el=id=>document.getElementById(id);
const keys=['avatars','localContactPhotos','logoSubdomainFallback','readerSenderAddress','senderNameOnly','previews','mimePreviews','includeDrafts','actionRead','actionReply','actionReplyAll','actionForward','actionArchive','actionSpam','actionDelete'];
let saved=null, busy=false, timer=null, logoPermissionCleanupPending=false;
let savedLogoConsent=null, logoGranted=null, logoGuard=null;
let logoConsentValidationAttempted=false;
// Fresh acknowledgement is intentionally independent of the rendered saved-consent checkmarks.
const freshLogoAck={logoConsentAck:false,logoSubdomainAck:false};
const LOGO_ORIGINS={ddg:'https://icons.duckduckgo.com/*',google:'https://t0.gstatic.com/*'};
const LOGO_MODES={ddg:['ddg'],google:['google'],'google-ddg':['google','ddg'],'ddg-google':['ddg','google']};
function logoProviders(mode){return Object.hasOwn(LOGO_MODES,mode)?LOGO_MODES[mode]:[];}
const LOGO_CONSENT_VERSION=1;
const LOGO_SENSITIVE_PERMISSION='sensitiveDataUpload';
function logoConsentCovers(s){
  const c=s?.logoConsentV1, providers=logoProviders(s?.logoProvider);
  return s?.avatars===true&&providers.length>0&&c?.version===LOGO_CONSENT_VERSION&&typeof c.revision==='string'&&c.revision.length>0&&c.revision.length<=64&&
    Array.isArray(c.providers)&&c.providers.length>0&&c.providers.length<=2&&
    c.providers.every(p=>p==='ddg'||p==='google')&&new Set(c.providers).size===c.providers.length&&
    providers.every(p=>c.providers.includes(p))&&typeof c.subdomains==='boolean'&&
    (s.logoSubdomainFallback!==true||c.subdomains===true);
}
function logoPermissionSpec(mode){
  return {origins:logoProviders(mode).map(p=>LOGO_ORIGINS[p]),permissions:[LOGO_SENSITIVE_PERMISSION]};
}
const onlineLogosEnabled=s=>s?.avatars===true&&logoProviders(s.logoProvider).length>0;
const withSavedConsent=s=>({...s,logoConsentV1:savedLogoConsent});
const hasLogoGrant=(g,spec)=>!!g&&spec.origins.every(o=>g.origins?.includes(o))&&spec.permissions.every(p=>g.permissions?.includes(p));
const guardCovers=(guard,s)=>!!guard&&logoConsentCovers(s)&&guard.revision===s.logoConsentV1.revision&&
  logoProviders(s.logoProvider).every(p=>logoProviders(guard.mode).includes(p));
const needsLogoConsent=s=>onlineLogosEnabled(s)&&(!guardCovers(logoGuard,withSavedConsent(s))||!hasLogoGrant(logoGranted,logoPermissionSpec(s.logoProvider)));
const logoChanged=s=>!!saved&&(s.logoProvider!==saved.logoProvider||s.logoSubdomainFallback!==saved.logoSubdomainFallback);
const logoAck=s=>freshLogoAck.logoConsentAck&&(s.logoSubdomainFallback!==true||freshLogoAck.logoSubdomainAck);
const consentRecord=(s,renewed)=>({version:LOGO_CONSENT_VERSION,revision:renewed?crypto.randomUUID():savedLogoConsent.revision,providers:logoProviders(s.logoProvider).slice().sort(),subdomains:s.logoSubdomainFallback===true});
function resetLogoAck(){for(const id of Object.keys(freshLogoAck)){freshLogoAck[id]=false;if(el(id))el(id).checked=false;}}
// Presentation only: mirror the existing blocking Save condition without changing consent or grants.
const logoConsentErrors=[
  ['logoConsentAck','logoConsentError','Confirm consent to share domain and connection information with the selected provider(s).'],
  ['logoSubdomainAck','logoSubdomainError','Confirm consent to share eligible exact subdomains.']
];
function missingLogoConsentControls(s){
  if(!needsLogoConsent(s)||!logoChanged(s)||logoAck(s))return [];
  return logoConsentErrors.filter(([id])=>
    (id!=='logoSubdomainAck'||s.logoSubdomainFallback===true)&&!freshLogoAck[id]);
}
function renderLogoConsentErrors(s,focus=false){
  const missing=logoConsentValidationAttempted?missingLogoConsentControls(s):[];
  if(!missing.length)logoConsentValidationAttempted=false;
  for(const [id,errorId,message] of logoConsentErrors){
    const input=el(id),note=el(errorId),invalid=missing.some(([key])=>key===id);
    if(input){
      if(invalid)input.setAttribute('aria-invalid','true');
      else input.removeAttribute('aria-invalid');
    }
    if(note){note.hidden=!invalid;note.textContent=invalid?message:'';}
  }
  const announcement=el('logoConsentAnnouncement');
  if(announcement){
    const text=missing.map(([, ,message])=>message).join(' ');
    if(announcement.textContent!==text)announcement.textContent=text;
  }
  if(focus&&missing.length){
    const input=el(missing[0][0]);
    if(input){
      input.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
      input.focus({preventScroll:true});
    }
  }
}
// Presentation only. Hidden controls retain their existing values and dependency rules.
function progressiveSettingsUI(s){
  const show=(id,visible)=>{const node=el(id);if(node)node.hidden=!visible;};
  const logos=onlineLogosEnabled(s);
  // The card geometry follows the displayed configuration, never the permission grant.
  const card=el('avatarsLogosCard');
  if(card)card.dataset.logoState=logos?'active':'off';
  show('logoActiveSettings',logos);
  show('logoSubdomainConsent',logos&&s.logoSubdomainFallback===true);
  show('notificationPreviewControls',s.notificationStyle!=='application');
  show('notificationImapControls',s.notificationStyle!=='application'&&s.notificationPreview===true);
  show('excerptMimeControls',s.previews===true);
  // One disclosure node per topic: in Settings when relevant to the user's decision,
  // otherwise in its existing Privacy article. Never copy an acknowledgement input.
  const place=(id,slot,privacy,link,relevant)=>{
    const node=el(id), target=el(relevant?slot:privacy);
    if(node&&target&&node.parentNode!==target)target.append(node);
    show(link,relevant);
  };
  const need=needsLogoConsent(s);
  place('logoEssentialDisclosure','logoConsentDisclosureSlot','logoPrivacyDisclosureSlot','logoConsentLocation',need);
  place('notificationPreviewNote','notificationPreviewDisclosureSlot','notificationPreviewPrivacySlot','notificationPreviewLocation',s.notificationStyle!=='application');
  place('notificationImapNote','notificationImapDisclosureSlot','notificationImapPrivacySlot','notificationImapLocation',s.notificationStyle!=='application'&&s.notificationPreview===true);
  place('mimePreviewNote','mimeDisclosureSlot','mimePrivacyDisclosureSlot','mimeDisclosureLocation',s.previews===true);
  const labels={
    logoConsentAckText:need?'I agree to share domain and connection information with the selected provider(s).':'Domain sharing consent',
    logoSubdomainAckText:need?'I also agree to share eligible exact subdomains, which may identify private organisations or customers.':'Exact subdomain consent'
  };
  for(const [id,text] of Object.entries(labels)){const node=el(id);if(node&&node.textContent!==text)node.textContent=text;}
}
// Notice state is presentation only; all grant/Save predicates stay unchanged.
function renderLogoNotices(s,enabled,need){
  const pending=!!saved&&(logoChanged(s)||(s.avatars!==saved.avatars&&(logoProviders(s.logoProvider).length>0||logoProviders(saved.logoProvider).length>0)));
  const savedEnabled=onlineLogosEnabled(saved);
  const savedAuthorised=savedEnabled&&!needsLogoConsent(saved);
  let text,kind;
  if(!enabled){
    text=pending?(savedEnabled?'Online Logos will be off after saving.':'Online Logos off. Save to apply changes.'):'Online Logos off.';
    kind=pending?'warning':'info';
  }else if(need){
    if(logoAck(s)){
      text='Consent confirmed. Save to request permission approval. No requests will be made for an unapproved configuration.';
    }else if(pending){
      text='Confirm consent, then Save to apply changes and approve permissions. No requests will be made for an unapproved configuration.';
    }else{
      text='Online Logos inactive. Renew consent and approve permissions to enable requests.';
    }
    kind='warning';
  }else if(pending){
    text='Consent granted. Save to apply changes.';
    kind='warning';
  }else if(savedAuthorised){
    text='Consent and permissions are active for the selected providers.';
    kind='saved';
  }else{
    text='Online Logos inactive. Renew consent and approve permissions to enable requests.';
    kind='warning';
  }
  const state=el('logoConsentState');
  if(state){
    if(state.textContent!==text)state.textContent=text;
    state.dataset.kind=kind;
  }
  // A cleanup failure is independent of any pending/consent notice and must stay visible.
  const notice=el('logoPendingNotice');
  if(notice){
    const error=logoPermissionCleanupPending?'Unused Online Logos permissions remain. Save to retry.':'';
    notice.hidden=!error;
    if(notice.textContent!==error)notice.textContent=error;
    notice.dataset.kind='error';
  }
}
function consentUI(s){
  progressiveSettingsUI(s);
  const enabled=onlineLogosEnabled(s), need=needsLogoConsent(s);
  const validSaved=enabled&&!need;
  for(const id of Object.keys(freshLogoAck)){
    const applicable=enabled&&(id!=='logoSubdomainAck'||s.logoSubdomainFallback===true);
    const required=applicable&&need;
    if(!required)freshLogoAck[id]=false;
    const input=el(id);
    if(input){
      input.disabled=!required;
      input.checked=applicable&&(validSaved||freshLogoAck[id]);
    }
  }
  renderLogoNotices(s,enabled,need);
  renderLogoConsentErrors(s);
}
async function readLogoPermissions(){try{return await browser.permissions.getAll();}catch{return null;}}
async function readLogoGuard(){try{return await browser.modernMail.getLogoConsentState();}catch{return null;}}
async function revokeUnusedLogoPermissions(only=null){
  const unused=async granted=>{
    const current=await browser.storage.local.get({avatars:true,logoProvider:'none',logoSubdomainFallback:false,logoConsentV1:null});
    const selected=guardCovers(await readLogoGuard(),current)?logoPermissionSpec(current.logoProvider):{origins:[],permissions:[]};
    return {origins:Object.values(LOGO_ORIGINS).filter(o=>granted.origins?.includes(o)&&!selected.origins.includes(o)&&(!only||only.origins.includes(o))),
      permissions:[LOGO_SENSITIVE_PERMISSION].filter(p=>granted.permissions?.includes(p)&&!selected.permissions.includes(p)&&(!only||only.permissions.includes(p)))};
  };
  const g=await readLogoPermissions();if(!g)return false;
  const remove=await unused(g);
  if(!remove.origins.length&&!remove.permissions.length)return true;
  await browser.permissions.remove(remove);
  const after=await readLogoPermissions();if(!after)return false;
  const remaining=await unused(after);
  return !remaining.origins.length&&!remaining.permissions.length;
}
function read(){return {height:el('height').valueAsNumber,accent:el('accent').value,timeMode:el('timeMode').value,readerActionsMode:el('readerActionsMode')?.value||defaults.readerActionsMode,accountLabelMode:el('accountLabelMode').value,logoProvider:el('logoProvider')?.value||'none',notificationStyle:el('notificationStyle')?.value==='application'?'application':'custom',notificationPreview:el('notificationPreview')?.checked??defaults.notificationPreview,notificationImapPreview:el('notificationImapPreview')?.checked===true,...Object.fromEntries(keys.map(k=>[k,el(k).checked]))};}
function same(a,b){return !!a&&!!b&&Object.keys(defaults).every(k=>a[k]===b[k]);}
function status(text,kind=''){clearTimeout(timer);timer=null;el('status').textContent=text;el('status').dataset.kind=kind;}
function valid(s){return ['none','ddg','google','google-ddg','ddg-google'].includes(s.logoProvider)&&Number.isInteger(s.height)&&s.height>=70&&s.height<=105&&['indigo','lavender'].includes(s.accent)&&['short','full','sender','color'].includes(s.accountLabelMode)&&['today','all','none'].includes(s.timeMode)&&['icon','iconText'].includes(s.readerActionsMode);}
function preview(){y26RefreshPanel();const s=read();const h=Number.isInteger(s.height)?Math.max(70,Math.min(105,s.height)):94;const sample=el('sample');document.documentElement.style.setProperty('--accent',s.accent==='lavender'?'#605a75':'#55558d');sample.style.setProperty('--h',h+'px');sample.dataset.mode=el('previewMode').value; sample.dataset.roomy=String(h>=88);for(const k of keys.filter(k=>k.startsWith('action')))sample.dataset[k]=String(s[k]);sample.dataset.avatars=String(s.avatars);sample.dataset.senderNameOnly=String(s.senderNameOnly);sample.dataset.excerpts=String(s.previews);sample.dataset.accountLabelMode=s.accountLabelMode;el('heightSlider').value=h;el('heightValue').textContent=h+' px';for(const [i,chip] of Array.from(sample.querySelectorAll('.chip')).entries()){chip.textContent=({short:['me','work'],full:['me@example.com','work@example.com'],sender:['Personal Name','Work Name'],color:['','']})[s.accountLabelMode]?.[i]||'';chip.title=['me@example.com','work@example.com'][i];};for(const [i,date] of Array.from(sample.querySelectorAll('.sample-date-text')).entries()){const label=['Today','Yesterday'][i];date.textContent=s.timeMode==='all'||(s.timeMode==='today'&&i===0)?`${label} · ${['18:10','17:16'][i]}`:label;}}
function changed(){const np=el('notificationPreview');if(np)np.disabled=el('notificationStyle')?.value==='application';const ni=el('notificationImapPreview');if(ni)ni.disabled=!np?.checked||np.disabled;if(el('logoProvider'))el('logoProvider').disabled=!el('avatars').checked;el('localContactPhotos').disabled=!el('avatars').checked;el('logoSubdomainFallback').disabled=!el('avatars').checked||!el('logoProvider')||el('logoProvider').value==='none';if(!el('previews').checked)el('mimePreviews').checked=false;el('mimePreviews').disabled=!el('previews').checked;preview();const dirty=!same(read(),saved);const snapshot=read();consentUI(snapshot);el('save').disabled=busy||(!dirty&&!logoPermissionCleanupPending&&!(needsLogoConsent(snapshot)&&logoAck(snapshot)))||!valid(snapshot);if(logoPermissionCleanupPending&&!dirty)status('Unused Online Logos permissions remain. Save to retry.','error');else status(dirty?'Unsaved changes':'',dirty?'dirty':'');}
el('previewMode').addEventListener('input',preview);
el('heightSlider').addEventListener('input',()=>{el('height').value=el('heightSlider').value;changed();});
el('reset').addEventListener('click',()=>{if(busy||!saved)return;resetLogoAck();el('height').value=defaults.height;el('timeMode').value=defaults.timeMode;if(el('readerActionsMode'))el('readerActionsMode').value=defaults.readerActionsMode;el('accountLabelMode').value=defaults.accountLabelMode;if(el('notificationStyle'))el('notificationStyle').value=defaults.notificationStyle;if(el('notificationPreview'))el('notificationPreview').checked=defaults.notificationPreview;if(el('notificationImapPreview'))el('notificationImapPreview').checked=false;if(el('logoProvider'))el('logoProvider').value='none';for(const k of keys)el(k).checked=defaults[k];changed();});
for(const k of ['height','accent','timeMode','readerActionsMode','accountLabelMode','logoProvider','notificationStyle','notificationPreview','notificationImapPreview',...keys])el(k)?.addEventListener('input',()=>{if(['logoProvider','logoSubdomainFallback','avatars'].includes(k))resetLogoAck();changed();});
for(const id of Object.keys(freshLogoAck))el(id)?.addEventListener('input',event=>{
  const s=read(), input=el(id);
  // A saved, disabled checkmark (or a script-generated event) is never an acknowledgement.
  if(event?.isTrusted===true&&!busy&&!input.disabled&&needsLogoConsent(s)&&
     (id!=='logoSubdomainAck'||s.logoSubdomainFallback===true)){
    freshLogoAck[id]=input.checked;
  }
  changed();
});
// Deep links open the existing Privacy panel, including keyboard activation; return
// links target the one disclosure currently next to its control.
const privacyLinks={privacyLogoLink:'privacy-logos',privacyNotificationLink:'privacy-notifications',privacyExcerptLink:'privacy-excerpts'};
function revealPrivacyTarget(id){
  const panel=el('privacyDetails'),target=el(id);
  if(panel)panel.open=true;
  if(target){target.focus({preventScroll:true});target.scrollIntoView({block:'start',inline:'nearest',behavior:'instant'});}
}
for(const [link,id] of Object.entries(privacyLinks))el(link)?.addEventListener('click',()=>revealPrivacyTarget(id));
for(const [link,id] of Object.entries({logoConsentReturn:'logoEssentialDisclosure',notificationPreviewReturn:'notificationPreviewNote',notificationImapReturn:'notificationImapNote',mimeDisclosureReturn:'mimePreviewNote'})){
  el(link)?.addEventListener('click',()=>{const node=el(id);if(node){node.focus({preventScroll:true});node.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});}});
}
if(Object.values(privacyLinks).includes(globalThis.location?.hash?.slice(1))){
  const panel=el('privacyDetails');if(panel)panel.open=true;
}
async function refreshLogoPermissions(){
  const [granted,guard]=await Promise.all([readLogoPermissions(),readLogoGuard()]);
  if(guard?.revision!==logoGuard?.revision)resetLogoAck();
  logoGranted=granted;logoGuard=guard;
  if(saved&&!busy)changed();
}
browser.permissions?.onAdded?.addListener(refreshLogoPermissions);
browser.permissions?.onRemoved?.addListener(refreshLogoPermissions);
browser.modernMail?.onLogoConsentChanged?.addListener(refreshLogoPermissions);
browser.storage.onChanged?.addListener((changes,area)=>{if(area==='local'&&changes.logoConsentV1&&!busy){savedLogoConsent=changes.logoConsentV1.newValue??null;resetLogoAck();changed();}});
const appearanceReady=(async()=>{try{const raw=await browser.storage.local.get({...defaults,accountLabelMode:null,shortNames:true,logoConsentV1:null});savedLogoConsent=raw.logoConsentV1;[logoGranted,logoGuard]=await Promise.all([readLogoPermissions(),readLogoGuard()]);const s={height:Number.isInteger(raw.height)&&raw.height>=70&&raw.height<=105?raw.height:94,accent:raw.accent==='lavender'?'lavender':'indigo',timeMode:['today','all','none'].includes(raw.timeMode)?raw.timeMode:'today',readerActionsMode:['icon','iconText'].includes(raw.readerActionsMode)?raw.readerActionsMode:'iconText',logoProvider:['ddg','google','google-ddg','ddg-google'].includes(raw.logoProvider)?raw.logoProvider:'none',notificationStyle:raw.notificationStyle==='application'?'application':'custom',notificationPreview:raw.notificationPreview!==false,notificationImapPreview:raw.notificationImapPreview===true,accountLabelMode:['short','full','sender','color'].includes(raw.accountLabelMode)?raw.accountLabelMode:raw.shortNames===false?'full':'short',...Object.fromEntries(keys.map(k=>[k,raw[k]===true]))};el('height').value=s.height;el('accent').value=s.accent;el('timeMode').value=s.timeMode;if(el('readerActionsMode'))el('readerActionsMode').value=s.readerActionsMode;el('accountLabelMode').value=s.accountLabelMode;if(el('notificationStyle'))el('notificationStyle').value=s.notificationStyle;if(el('notificationPreview'))el('notificationPreview').checked=s.notificationPreview;if(el('notificationImapPreview'))el('notificationImapPreview').checked=s.notificationImapPreview;if(el('logoProvider'))el('logoProvider').value=s.logoProvider;for(const k of keys)el(k).checked=s[k];saved=s;el('fields').disabled=false;changed();}catch{status('Unable to load settings.','error');}})();
el('appearance').addEventListener('submit',async event=>{
  event.preventDefault();
  const snapshot=read(), dirty=!same(snapshot,saved), need=needsLogoConsent(snapshot), approve=need&&logoAck(snapshot);
  if(busy||!saved||(!dirty&&!logoPermissionCleanupPending&&!approve)||!valid(snapshot))return;
  if(need&&logoChanged(snapshot)&&!approve){logoConsentValidationAttempted=true;renderLogoConsentErrors(snapshot,true);status('Online Logos consent is incomplete.','error');return;}
  if(approve&&(!logoGranted||!logoGuard)){status('Unable to check logo permissions. Reopen settings and try again.','error');return;}
  const guardBefore=logoGuard;
  busy=true;el('fields').disabled=true;el('save').disabled=true;status('Saving.');
  let newlyGranted=null, committed=false, denied=false;
  try{
    if(approve){
      // Invoke request directly in the user gesture, before any awaited work.
      const spec=logoPermissionSpec(snapshot.logoProvider), before=logoGranted;
      newlyGranted={origins:spec.origins.filter(o=>!before.origins?.includes(o)),permissions:spec.permissions.filter(p=>!before.permissions?.includes(p))};
      if(!await browser.permissions.request(spec)){denied=true;throw Error('permission');}
      if(!hasLogoGrant(await readLogoPermissions(),spec)){denied=true;throw Error('permission');}
    }
    // Reject stale settings tabs rather than allowing them to restore revoked details.
    const current=await browser.storage.local.get({avatars:true,logoProvider:'none',logoSubdomainFallback:false,logoConsentV1:null});
    if(current.avatars!==saved.avatars||current.logoProvider!==saved.logoProvider||current.logoSubdomainFallback!==saved.logoSubdomainFallback||
       JSON.stringify(current.logoConsentV1)!==JSON.stringify(savedLogoConsent))throw Error('stale logo settings');
    const consent=onlineLogosEnabled(snapshot)&&(approve||(!need&&logoConsentCovers(withSavedConsent(snapshot))))?consentRecord(snapshot,approve):null;
    if(consent&&!hasLogoGrant(await readLogoPermissions(),logoPermissionSpec(snapshot.logoProvider))){denied=true;throw Error('permission changed');}
    const unchangedInactive=need&&!approve&&!logoChanged(snapshot)&&snapshot.avatars===saved.avatars;
    if(dirty||approve||(!unchangedInactive&&JSON.stringify(consent)!==JSON.stringify(savedLogoConsent))){
      await browser.storage.local.set(unchangedInactive?snapshot:{...snapshot,logoConsentV1:consent});
    }
    committed=true;saved=snapshot;
    if(!unchangedInactive)savedLogoConsent=consent;
    resetLogoAck();
    let grantLost=false;
    const updateGuard=approve||(consent&&guardBefore?.mode!==snapshot.logoProvider)||(!consent&&!unchangedInactive&&guardBefore?.revision);
    const guardSaved=!updateGuard||await browser.modernMail.commitLogoConsent(consent?.revision??'',consent?snapshot.logoProvider:'none',guardBefore.serial);
    if(consent&&(!guardSaved||!hasLogoGrant(await readLogoPermissions(),logoPermissionSpec(snapshot.logoProvider)))){
      grantLost=true;
      const latest=await browser.storage.local.get({logoConsentV1:null});
      if(JSON.stringify(latest.logoConsentV1)===JSON.stringify(consent)){
        try{await browser.storage.local.set({logoConsentV1:null});}catch{}
      }
      savedLogoConsent=null;
    }
    if(!unchangedInactive||logoPermissionCleanupPending){
      logoPermissionCleanupPending=true;
      try{logoPermissionCleanupPending=!await revokeUnusedLogoPermissions();}catch{}
    }
    await refreshLogoPermissions();
    if(logoPermissionCleanupPending){status('Unused Online Logos permissions remain. Save to retry.','error');return;}
    if(grantLost){status('Logo permission changed. Renew consent to enable Online Logos.','error');return;}
    status('Settings saved','saved');
    timer=setTimeout(()=>{if(same(read(),saved))status('');},3000);
  }catch{
    if(!committed&&newlyGranted){try{logoPermissionCleanupPending=!await revokeUnusedLogoPermissions(newlyGranted);}catch{logoPermissionCleanupPending=true;}}
    await refreshLogoPermissions();
    status(logoPermissionCleanupPending?'Unused Online Logos permissions remain. Save to retry.':denied?'Logo permission not granted.':'Could not save. Try again.','error');
  }
  finally{busy=false;el('fields').disabled=false;const now=read();consentUI(now);el('save').disabled=(!logoPermissionCleanupPending&&same(now,saved)&&!(needsLogoConsent(now)&&logoAck(now)))||!valid(now);}
});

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
// Store the Ready-made recipe identity separately from explicit Custom overrides.
// Personal pre-release copies resolve the current recipe for that identity.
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

// Independent of general preferences and provider permissions.
function y26ModeKey(mode) {
  if (mode === 'light') return 'themeLightSelection';
  if (mode === 'dark') return 'themeDarkSelection';
  throw new TypeError('Invalid theme mode');
}
const y26LegacyAlertAccents={"light":{"a0":"#55558D","a1":"#605A75","a2":"#245DA8","a3":"#174A8B","a4":"#00668D","a5":"#0C536A","a6":"#11675F","a7":"#176447","a8":"#0C6534","a9":"#55501A","a10":"#526B16","a11":"#8B5B14","a13":"#8F4318","a14":"#A32957","a15":"#8E3442","a16":"#883650","a17":"#823B72","a18":"#703D75","a19":"#6040A8","a20":"#454E99","a21":"#345C83","a22":"#007A91","a23":"#3C5E2F","a24":"#62601B","a26":"#824B2C","a27":"#7A3A19","a28":"#702543","a29":"#683F68","a30":"#763D88","a31":"#8A4FA8","a32":"#153D69","a33":"#126D79","a37":"#9C4205","a38":"#6A6B0B","a39":"#454856","a40":"#6D22C9","muted-sage":"#47634B","champagne":"#735A30","muted-peach":"#875237","dusty-rose":"#82526D","dusty-crimson":"#894843","soft-graphite":"#65676B","mist-grey":"#949494","palette":"#55558D"},"dark":{"a0":"#9696D0","a1":"#A49AB9","a2":"#83B8FF","a3":"#5A96D5","a4":"#BCE5F0","a5":"#5BB8DF","a6":"#64C9AC","a7":"#68C89B","a8":"#67DB71","a9":"#C6B35B","a10":"#C3DF70","a11":"#F0C05D","a13":"#F29A66","a14":"#F58ABB","a15":"#F28B98","a16":"#E88BAA","a17":"#E99BCF","a18":"#D3A0E8","a19":"#B6A2F2","a20":"#A7B1FF","a21":"#91B8D8","a22":"#65E0E8","a23":"#89C86C","a24":"#D4D06C","a26":"#DFA878","a27":"#CE6F31","a28":"#CC5D86","a29":"#CF9FCB","a30":"#F078CF","a31":"#EAB9F2","a32":"#75A5D6","a33":"#70C8D0","a37":"#FFB33F","a38":"#E3F15F","a39":"#B9C0D2","a40":"#AD56F4","muted-sage":"#BCD1B8","champagne":"#E8D6B2","muted-peach":"#EDC1A8","dusty-rose":"#E2C1D4","dusty-crimson":"#E9B5AD","soft-graphite":"#96989C","mist-grey":"#646464","palette":"#9696D0"}};
function y26UpgradeAlerts(value,mode) {
  if(value?.kind!=='custom'||value.notificationVersion===1)return value;
  const upgraded={...value,notificationVersion:1};
  const split=!value.basePreset && ['selectionId','folderSelectionId','calendarSelectionId','focusId'].some(k=>value[k]);
  const accent=value.buildSelection||(split?y26LegacyAlertAccents[mode][value.selectionId||'palette']:null);
  if(accent&&!upgraded.buildNotificationAccent)upgraded.buildNotificationAccent=accent;
  if(value.buildAction){
    upgraded.buildNotificationButtonBackground ||= value.buildAction;
    upgraded.buildNotificationButtonText ||= y26BuildInk(value.buildAction);
  }
  return y26Selection(upgraded);
}
const y26CustomizeKeys={themeLightSelection:'themeLightCustomizeV1',themeDarkSelection:'themeDarkCustomizeV1'};
function y26StoredThemes(raw) {
  const out=y26Selections(raw);
  for(const [key,storedKey] of Object.entries(y26CustomizeKeys)){
    const state=raw[storedKey];
    if(state?.version!==1||!Object.hasOwn(state,'active'))continue;
    if(state.active==='custom'){
      const custom=y26Selection(state.lastCustom);
      if(custom?.kind==='custom')out[key]=custom;
    }else if(state.active!=='ready'){
      // Read the preceding candidate's shape without writing a migration.
      if(state.active===null)delete out[key];
      else { const active=y26Selection(state.active); if(active)out[key]=active; }
    }
  }
  for(const [key,mode] of [['themeLightSelection','light'],['themeDarkSelection','dark']]){
    if(out[key])out[key]=y26UpgradeAlerts(out[key],mode);
  }
  return out;
}
async function loadThemeState() {
  return browser.storage.local.get([...Object.keys(y26CustomizeKeys),...Object.values(y26CustomizeKeys)]);
}
async function loadThemeSelections() {
  return y26StoredThemes(await loadThemeState());
}
function y26LastCustom(raw,key) {
  const mode=key==='themeLightSelection'?'light':'dark';
  const custom=value=>{ const selection=y26Selection(value); return selection?.kind==='custom'?y26UpgradeAlerts(selection,mode):null; };
  const state=raw[y26CustomizeKeys[key]];
  if(state?.version===1){
    if(state.active==='custom'||state.active==='ready')return custom(state.lastCustom);
    const active=custom(state.active);
    if(active)return active;
    // In the preceding candidate the newest archived Custom was appended last.
    if(Array.isArray(state.previous))for(let i=state.previous.length-1;i>=0;i--){
      const saved=custom(state.previous[i]);
      if(saved)return saved;
    }
    return custom(state.plain)||custom(raw[key]);
  }
  return custom(raw[key]);
}
async function writeThemeState(mode,active) {
  const key=y26ModeKey(mode), stateKey=y26CustomizeKeys[key];
  const raw=await browser.storage.local.get([key,stateKey]);
  const state=raw[stateKey], prior=y26Selection(raw[key]);
  if(state===undefined||state===null){
    if(!active?.basePreset&&!(prior?.kind==='custom'&&active?.kind!=='custom'))return false;
  }else if(state.version!==1||!Object.hasOwn(state,'active')){
    throw new TypeError('Unrecognised theme state');
  }
  const isCustom=active?.kind==='custom';
  const base=active?.basePreset;
  const lastCustom=isCustom?active:y26LastCustom(raw,key);
  // The active marker points to the one Custom record, never a duplicate.
  // Keep the legacy slot Ready-made-compatible, with no stale Custom copy.
  const compatible=!isCustom?active:base?(base.kind==='classic'?null:{kind:base.kind,presetId:base.presetId}):
    (prior?.kind==='custom'?null:prior);
  await browser.storage.local.set({
    [key]:compatible,
    [stateKey]:{version:1,active:isCustom?'custom':'ready',lastCustom}
  });
  return true;
}
async function saveThemeSelection(mode,value) {
  const key=y26ModeKey(mode), selection=y26Selection(value?.kind==='custom'?{...value,notificationVersion:1}:value);
  if(!selection)throw new TypeError('Invalid theme selection');
  if(!await writeThemeState(mode,selection))await browser.storage.local.set({[key]:selection});
}
async function resetThemeSelections(mode) {
  if(mode===undefined){
    for(const m of ['light','dark'])await resetThemeSelections(m);
  }else if(!await writeThemeState(mode,null))await browser.storage.local.remove([y26ModeKey(mode)]);
}

// Ready-made themes offered per mode. Earlier presets stay defined: saved selections
// and Custom themes based on them keep rendering, and Build your own takes its
// colour catalogue from them.
const y26ReadyThemes = {"light":["catppuccin-latte","rose-pine-dawn"],"dark":["catppuccin-frappe","catppuccin-macchiato","catppuccin-mocha","rose-pine","rose-pine-moon"]};
// Frozen RGB values shared by the chooser and both synthetic previews.
let y26RefreshPanel = ()=>{};
const y26Samples = {"signature":{"obsidian-gold":["Obsidian Gold",""],"atelier":["Atelier",""],"nordic-mist":["Nordic Mist",""],"nocturne":["Nocturne",""],"evergreen":["Evergreen",""],"rosewood":["Rosewood",""],"marina":["Marina",""],"clay-studio":["Clay Studio",""],"bordeaux":["Bordeaux",""],"graphite-silk":["Graphite Silk",""],"sunlit-yellow":["Sunlit Yellow",""],"catppuccin-latte":["Catppuccin Latte",""],"catppuccin-frappe":["Catppuccin Frappé",""],"catppuccin-macchiato":["Catppuccin Macchiato",""],"catppuccin-mocha":["Catppuccin Mocha",""],"rose-pine-dawn":["Rosé Pine Dawn",""],"rose-pine":["Rosé Pine",""],"rose-pine-moon":["Rosé Pine Moon",""]},"mail-inspired":{"proton":["Carbon Violet",""],"gmail":["Cloudline",""],"outlook":["Harbor Blue",""],"apple":["Silver Mist",""],"yahoo":["Vivid Violet",""],"fastmail":["Quiet Slate",""],"zoho":["Navy Contrast",""],"tuta":["Warm Rose",""],"spark":["Charcoal Rail",""],"emclient":["Blue & Amber",""],"infomaniak":["Raspberry Slate",""]},"custom":{"neutral":["Neutral",""],"graphite":["Graphite",""],"oled":["OLED",""],"slate":["Slate",""],"midnight":["Midnight",""],"lavender":["Lavender",""],"tidepool":["Tidepool",""],"evergreen":["Evergreen",""],"juniper":["Juniper",""],"warm":["Warm",""],"dune":["Dune",""],"terracotta":["Terracotta",""],"burgundy":["Burgundy",""],"mulberry":["Mulberry",""],"espresso":["Espresso",""]},"accent":{"a0":"Dusty Indigo","a1":"Muted Lavender","a2":"Azure","a3":"Cobalt","a4":"Sky","a5":"Petrol","a6":"Teal","a7":"Jade","a8":"Emerald","a9":"Moss","a10":"Limeleaf","a11":"Gold","a13":"Orange","a14":"Coral","a15":"Red","a16":"Rose","a17":"Magenta","a18":"Berry","a19":"Violet","a20":"Periwinkle","a21":"Denim","a22":"Aqua","a23":"Pine","a24":"Olive","a26":"Copper","a27":"Rust","a28":"Brick","a29":"Plum","a30":"Orchid","a31":"Lilac","a32":"Sapphire","a33":"Lagoon","a37":"Tangerine","a38":"Sunflower","a39":"Graphite","a40":"Electric Iris","muted-sage":"Muted Sage","champagne":"Champagne","muted-peach":"Muted Peach","dusty-rose":"Dusty Rose","dusty-crimson":"Dusty Crimson","soft-graphite":"Soft Graphite","mist-grey":"Mist Grey"}};
const y26Roles = ["base","sidebar","list","reader","readRow","unreadRow","hoverRow","selectedRow","selectedHover","field","primaryText","secondaryText","sidebarText","sidebarMuted","sidebarSelected","sidebarSelectedText","selectedText","selectedSecondary","action","actionText","textAccent","indicator","focusMain","focusRail","divider","sidebarDivider","controlBorder","actionBorderMain","actionBorderRail","focusSelected","sidebarSelectedSecondary"];
const y26Colours = ["#F6F5F1","#242421","#FFFFFF","#F7F7F4","#EDEBE4","#ECE3CC","#E3D6B5","#292824","#5E5A51","#F1EEE8","#C2BFB4","#494438","#F9F2E2","#392E1D","#594C34","#D2B369","#2C2519","#7C5B1E","#907024","#866721","#E8C77A","#DDDAD1","#49473D","#817C6C","#141412","#10100F","#191916","#1C1C19","#22221E","#30302A","#453C2A","#514532","#242420","#F2F0E9","#C1BDB0","#F1EEE6","#BCB9AE","#383329","#F7F1DF","#F8F1E0","#E2D4B6","#E4C783","#D7B96B","#F0D38B","#36362E","#36342D","#8C8573","#F8F4ED","#41372F","#FDFBF7","#FFFFFC","#F9F5EF","#EEE5D9","#E5D7C6","#DBCCB9","#342B25","#65574C","#F8F1E8","#D6C7B7","#615042","#FFF8EE","#392B22","#5D4A39","#986038","#8B552D","#A06B42","#9B633B","#EAC59D","#E0D7CB","#6D5B4B","#8C7965","#26211E","#302720","#201C19","#2B241F","#24201C","#3A3028","#63452F","#6D4E36","#332923","#F6EFE6","#CDBFB0","#F6EDE2","#D2C0B0","#564030","#F9F0DE","#FFF6E8","#F1DDC8","#C08858","#282017","#EBB887","#D7A578","#F1C398","#40352B","#4D3D31","#987F6A","#F2F5F6","#E8EEF0","#F3F6F7","#E7EEF2","#D3E2E8","#C6D9E1","#26353F","#50636E","#283B46","#526776","#D0DFE4","#243C49","#203945","#425964","#376F87","#40778D","#3C718B","#D7E0E4","#D0DBDF","#718794","#20282D","#273239","#1B2227","#222C32","#222B31","#28363D","#36454D","#304A59","#3B5767","#2D3A41","#EDF3F5","#B7C7CF","#BDCAD1","#394F5C","#F1F8FA","#D1E3EA","#83B7C9","#18323E","#98C7D5","#89BECD","#9BD3E4","#3D4B54","#465861","#8299A6","#F2F2F8","#252A47","#F9F9FD","#F3F3F9","#E8E7F3","#DFDDF0","#D4D3EB","#282A40","#565871","#F0EFFA","#BFC3D8","#40456B","#FBF9FF","#343450","#515478","#6757AA","#59499D","#6657A5","#A9A5F4","#DDDEEB","#454B6E","#7C809D","#171A2C","#1D223D","#131626","#1B1E31","#1B1E32","#242944","#303651","#3B3A61","#484772","#282C45","#EDECF7","#B9BED6","#EFEFFA","#C3C6DA","#353A62","#F7F5FF","#D9D7F1","#A99BE9","#25213B","#B6A9F4","#A89BE8","#C3B6FF","#34394E","#414868","#8589AD","#F3F6F0","#273B30","#FBFCF9","#FFFFFD","#F4F7F1","#FCFEFB","#E8EEE4","#D8E7D6","#CADDC8","#26392C","#556658","#EEF5ED","#BECDC0","#445D4A","#F2F7EE","#273D2C","#45604A","#39704E","#2E6746","#39764F","#39704F","#ACD4B5","#D9E2D7","#4B604D","#768B78","#1C2821","#202E25","#171F19","#222D25","#222B25","#2A382D","#34453A","#365441","#405F4B","#29372E","#ECF4EC","#BBCBBC","#BDCDBD","#394D3C","#F1F8EF","#D3E7D2","#8CC39A","#203B29","#A0D2AC","#93CBA0","#A9DBB4","#35463A","#415344","#829A85","#FAF4F5","#44313E","#FFFFFE","#F9F4F5","#F1E5E9","#EAD8E1","#E1CDD8","#392C36","#685661","#F6EBF1","#D6BCCB","#624659","#FFF4FA","#492D40","#654758","#A05076","#854364","#944C70","#E9B0CE","#E3D7DE","#685260","#967E8C","#2B2027","#342631","#241B21","#2D232A","#362932","#43343F","#5A3B4E","#654358","#3C2D38","#F5EAF0","#CEBEC8","#D0BCC8","#513747","#FCF1F7","#E6D1DD","#D28EB1","#372330","#E7AAC9","#D89BBB","#ECC0D8","#47343F","#523C49","#9D8192","#EFF6F6","#203B40","#FCFFFF","#F1F7F7","#E1EEEE","#CDE5E5","#BDDADA","#233B40","#50666A","#EAF5F5","#B8CFD0","#35565C","#F1FAFA","#214248","#3E5B62","#256E78","#2B747C","#2A707B","#95D4D6","#D2E1E2","#3E5C60","#758C90","#10282A","#164144","#0B2122","#122C2E","#11282A","#1C393A","#255153","#226365","#2D6F71","#214244","#EBF7F5","#B7D4D1","#EEF9F6","#C0DED8","#286267","#F2FBF8","#F3FCF9","#D7F0EA","#7DD4C9","#133A37","#A4E0CF","#84D2C1","#B0E8DA","#ACE6D5","#315254","#3C6464","#83AAA4","#F9EAE1","#E9BCA7","#FFF5EF","#FFFAF6","#F7E9DF","#FFF8F3","#EFD9CA","#E8C2AA","#DCB095","#42291F","#67493B","#462A20","#614032","#DDA88D","#452B20","#55382A","#A74C29","#924625","#B8542E","#9B4C2E","#914429","#E7CFC1","#D2A58D","#9C705E","#38251E","#5C3326","#2E211C","#392820","#35251F","#432D24","#57382B","#6B3A28","#784631","#4A3228","#F8EDE4","#DDC5B5","#FFF0E6","#EACAB8","#75412D","#FFF3E8","#F1DBCE","#ECA07A","#45251A","#F6B895","#F2AA85","#F8C3A4","#F9C8AC","#5D4032","#794B36","#A78977","#FAF0EB","#60282B","#FFF8F4","#FFFDFB","#F9EFEA","#F3DDD7","#EAC6C1","#E0B5B0","#402927","#6A514B","#FCEFEB","#E5C2BE","#803A3A","#FFF4F1","#4D292A","#67403C","#9D3F39","#8F3732","#A34741","#993F39","#EBB8AE","#E9D3CD","#874746","#98756E","#2E1919","#4F2224","#251414","#341C1C","#301919","#3E2222","#542F2F","#713D3D","#834D4D","#452929","#FBECEB","#D9BDBB","#FCECEB","#E4C6C3","#733637","#FFF3F0","#FFF2F0","#F1D4D1","#D9948E","#3B1D1D","#EBAEAA","#E1A09B","#F2C0BB","#6A3637","#AA8987","#F2F3F4","#3C4045","#FDFDFE","#F4F5F6","#E7E9EB","#D5D9DD","#C8CDD2","#292D32","#5A6067","#F0F2F4","#C6CBD1","#565D65","#2C3239","#495058","#626B75","#424C56","#58636D","#4F5963","#D5DCE4","#D9DDE1","#60666E","#7C848D","#2B2B2D","#323336","#242426","#2D2D30","#2A2A2C","#333336","#3E3E42","#46484B","#53565A","#393A3D","#F0F1F2","#C3C5CA","#F0F1F3","#C6C9CD","#4A4D52","#F7F8F9","#F8F9FA","#DDE0E3","#BCC0C6","#25282D","#C9CDD3","#C5CAD0","#DCE0E6","#444447","#505156","#999DA4","#F5F6F8","#4E5061","#F2F3F5","#E6E8F0","#9295C4","#898DBD","#262838","#565A6A","#F1F2F5","#D4D5E0","#696B7E","#202237","#23253A","#50568D","#585D9B","#555B9A","#D7D9FF","#DDE0E8","#656777","#767A8C","#000000","#15141A","#19181F","#111016","#1D1C24","#282732","#6B4CE0","#5E40CF","#1C1B23","#ECEAF2","#B2AFBE","#B5B2C2","#292831","#F5F3FA","#F5F2FF","#9A88F8","#A89AFB","#2E2C36","#34323E","#777385","#F3F6FA","#EFF3F9","#E2EAF5","#D6E5FA","#C9DDF7","#243141","#515E6F","#536071","#D1E2F8","#20354C","#42566D","#C8E5F9","#18334C","#245DA8","#326FBA","#2D67B2","#D8E0EB","#738296","#252525","#121212","#181818","#202020","#303030","#434343","#505050","#353535","#E9E9E9","#B7B7B7","#EDEDED","#444444","#F5F5F5","#F2F2F2","#83B8FF","#82B3EF","#8AB9F0","#383838","#343434","#8A8A8A","#F3F5F7","#EEF1F4","#F3F8FD","#E8F0F8","#D9E9F9","#CDE2F6","#242B34","#526171","#26323F","#516171","#DCEAF8","#20364D","#43576D","#2269B2","#205EAA","#286CB4","#245EAA","#D9DFE6","#D5DCE5","#768397","#242424","#161616","#222222","#292929","#2B2B2B","#163451","#204361","#BFC0C3","#F0F0F0","#BBBCC1","#193650","#ECF4FF","#F2F7FF","#C4DCF1","#4C92E3","#142034","#79B4FA","#71AAEE","#85B9F2","#3A3A3A","#818181","#F3F4F6","#E8EAEF","#F7F8FA","#EEF2F6","#1166CC","#0D5CB9","#232730","#555C68","#2B303B","#555D69","#D5E3F6","#233B5A","#E7F0FF","#E7EBF0","#27303B","#155DA8","#1769C3","#E0E3E8","#CFD4DB","#78818F","#25272C","#25272E","#1C1E22","#202124","#282B31","#34383F","#1C60AE","#195499","#292C32","#ECEEF2","#B6BCC6","#BBC0CA","#343C4C","#EEF3FF","#E3EEFF","#373A42","#F0F2F6","#82B7FF","#77ADF5","#83B5FA","#3B3E45","#3D414B","#808796","#F4F4F5","#F0F0F3","#F0F0F2","#EBE8F2","#E9DDFB","#DFCFF6","#252331","#5B5668","#2D2838","#5A5367","#E6DAFA","#472C74","#452A70","#5B437D","#7725D3","#7025BB","#7725C5","#7926C7","#DEDEE4","#D9D7E0","#827890","#1C1B20","#212026","#18171B","#25222B","#322C3B","#492B66","#57337A","#2A2730","#F0ECF4","#C2BACA","#C1B9CB","#382A4B","#F2EBFC","#F8F1FF","#E5D6F7","#7737D0","#C6A0FF","#BB8EFA","#C7A8FF","#36313D","#41384B","#8A799C","#EAF0F1","#CBD8DA","#F2F6F6","#E9F0F1","#D8E5E6","#BFD5D5","#B0C9C9","#24363B","#51656A","#263B40","#465C61","#B8CDCF","#263F43","#244044","#3E5356","#537B87","#386777","#407785","#3E6F7A","#426E78","#D0DEDF","#B5C6C9","#6F858B","#24272D","#272B31","#1D2025","#22262B","#2A3037","#343B44","#333C48","#404B59","#2D333A","#ECF0F4","#BAC4CE","#EAF0F5","#BCC5D0","#414954","#F5F7FA","#D6DFE9","#75ADDD","#172C40","#91C0ED","#8EBDE9","#94C4F1","#3D434C","#424851","#828E9C","#F4F6F9","#232A38","#F1F5FB","#E8EFF9","#DAE6F9","#CDDDF7","#253041","#536174","#ECF1F8","#BDC9D9","#354866","#F1F6FF","#263B60","#455A79","#285DBB","#326AC3","#2E64BE","#92B7FF","#D9E0EB","#3C4961","#7787A1","#212835","#212A3B","#161C26","#19202B","#222C3D","#2D394D","#293F63","#324D75","#252F40","#ECEDF4","#BDCADE","#ECF0F8","#B7C5D9","#384C6B","#F5F8FF","#F3F7FF","#D2E0F8","#2D65C2","#91B8FF","#82ACF6","#9BC0FF","#344053","#3F4E66","#7A8FA9","#F8F5F1","#FBF7F4","#F3EBE7","#F0E3E3","#EAD6D8","#332B2A","#625453","#382E2D","#645654","#EEE0E0","#632E38","#67434A","#EBCDD0","#843C49","#8B4250","#E7DEDA","#E8DEDA","#927D79","#242021","#282124","#1F1B1C","#2F2528","#3A2E32","#4E343A","#5C3D45","#302629","#F2E9EB","#CDBFC3","#D2C3C7","#3D2C32","#F8EEF1","#E6CFD5","#974552","#EAA1AE","#E39AAA","#ECA9B5","#3E3235","#49363D","#987B84","#282A2E","#F4F8FC","#EDF4FA","#E1F1FC","#D2E9FA","#262D36","#56616F","#BFC5CE","#1169B3","#173D65","#385971","#1170BD","#2065A5","#2577BE","#266CAE","#93C5FF","#E1E5EA","#41464E","#738398","#202328","#15171B","#282D33","#323840","#214963","#2B5876","#2B3037","#B9C2CE","#BFC6CF","#214D75","#F4F8FD","#F3F9FF","#D5E8F9","#1973BD","#80B9F0","#75AFE4","#91C5F4","#373D45","#40454C","#84909E","#F4F4F6","#D3E6FA","#C4DFF7","#242B35","#576475","#293541","#566274","#E0E2E7","#243548","#405A76","#D97714","#2F6EB6","#2861AB","#DBDFE5","#D6DBE2","#798597","#252629","#25262B","#1D1D20","#242529","#202125","#2A2D33","#363A41","#203D5A","#2B4C6C","#2D3035","#BEC5CF","#EBF0F4","#BBC4CF","#363F4A","#D6E5F5","#E29339","#21190F","#82B7F6","#79AFE9","#8BBFFC","#3B3E43","#444952","#858D99","#FAFAFB","#282D3A","#F8F9FB","#EDF0F5","#46485E","#51546D","#262A34","#575F6D","#C1C7D3","#DDE0ED","#D51C60","#A91F55","#B1275B","#F19ABE","#E0E2E9","#3F4655","#7A8394","#1E1E1E","#1B1C1E","#252529","#303034","#323232","#C1C3CA","#F28DB6","#EB80AD","#363638","#393B3F","#858992","#F6F5FA","#EFEDF8","#E8E4F5","#55558D","#605A75","#DCDCEB","#646397","#6E6882","#D4D4E5","#252330","#615D70","#E5E5F2","#29283B","#48485E","#245da8","#174a8b","#00668d","#0c536a","#11675f","#176447","#0c6534","#55501a","#526b16","#8b5b14","#8f4318","#a32957","#8e3442","#883650","#823b72","#703d75","#6040a8","#454e99","#345c83","#007a91","#3c5e2f","#62601b","#824b2c","#7a3a19","#702543","#683f68","#763d88","#8a4fa8","#153d69","#126d79","#9c4205","#6a6b0b","#454856","#6d22c9","#A9BCA6","#DCC8A4","#E3B89D","#C9A9BE","#CC9891","#55558d","#605a75","#47634B","#735A30","#875237","#82526D","#894843","#E2DFEA","#818191","#18171D","#22212B","#2C2937","#353449","#515184","#5B556F","#403E55","#A29FAD","#303047","#F5F2FA","#CFCADD","#83b8ff","#5a96d5","#bce5f0","#5bb8df","#64c9ac","#68c89b","#67db71","#c6b35b","#c3df70","#f0c05d","#f29a66","#f58abb","#f28b98","#e88baa","#e99bcf","#d3a0e8","#b6a2f2","#a7b1ff","#91b8d8","#65e0e8","#89c86c","#d4d06c","#dfa878","#ce6f31","#cc5d86","#cf9fcb","#f078cf","#eab9f2","#75a5d6","#70c8d0","#ffb33f","#e3f15f","#b9c0d2","#819A83","#B7A17C","#BC907B","#B58EA7","#B47D78","#9696d0","#a49ab9","#ad56f4","#BCD1B8","#E8D6B2","#EDC1A8","#E2C1D4","#E9B5AD","#81808E","#E7E7E8","#B8B9BB","#EBEBEC","#F4F4F4","#EAEAEA","#D9DADB","#CBCDD0","#BFC1C4","#F1F1F1","#2A2C30","#50545A","#43464B","#A8AAAD","#252A30","#43494F","#D0D1D3","#A3A5A8","#6E737A","#2D2D2D","#393A3A","#272727","#363636","#414243","#484A4C","#535659","#353638","#F1F1F2","#C6C7C8","#F0F0F1","#C9CACC","#525557","#F8F8F9","#F9F9FA","#DDE0E1","#474849","#535456","#96999C","#111112","#F6F6F6","#E2E2E2","#D8D8D8","#565656","#F8F8F8","#BDBDBD","#D9D9D9","#3D3D3D","#777777","#0C0C0C","#050505","#090909","#080808","#131313","#101010","#BABABA","#F7F7F7","#C0C0C0","#D7D7D7","#F1F5F9","#CCD9E7","#F7FAFD","#D0DCE9","#C7D7E8","#B9CCDF","#E6EDF4","#23313F","#4E6071","#23384E","#405467","#B7CADC","#25384D","#263A51","#41576E","#D3DDE7","#B5C7DA","#77889A","#111A25","#1B2A3D","#101B29","#172230","#162130","#1C2A3C","#25354A","#304258","#3B4D63","#19283B","#EDF1F7","#B9C6D7","#ECF1F6","#BFCBDD","#354B64","#F7FAFF","#F5F8FC","#D2DFED","#2C3B50","#3B4D62","#7A90AA","#F1F4FD","#16264C","#F7F9FE","#F0F3FB","#E1E8F8","#D3DFF5","#C2D1F1","#263753","#50617D","#E9EFFF","#BECBED","#334A82","#233B69","#405985","#D2DEF0","#425684","#7285A9","#080D20","#0E1A3D","#0B1126","#10182D","#10172B","#172243","#202D53","#27396B","#314779","#15213E","#EEF1FD","#B5C1DF","#EDF1FF","#B9C6E7","#273D75","#F4F7FF","#F5F7FF","#D4E0F9","#293554","#354774","#8294BF","#FAF4FC","#E9D8F2","#FDF9FF","#F7EFFB","#EFE3F5","#E5CFF0","#DBC1E9","#382B41","#63536C","#392C45","#594466","#E0C7EF","#412950","#3E2B4C","#584066","#E5D8EC","#D5BCE7","#967DA4","#21182A","#35243D","#1F1726","#251C30","#271C30","#35243E","#423052","#513760","#60426E","#30223A","#F4EBF8","#CCBBD6","#F5EDF9","#D5BDDF","#533960","#F8F0FB","#FBF4FE","#E8D6EF","#463452","#573C63","#A28CAD","#E9F7F5","#AFDCD3","#F2FCFA","#EAF7F4","#D5EFE9","#C5E5DE","#B5DCD4","#F5FCFA","#203D3A","#476661","#23413D","#3B5A55","#99CFC6","#173B35","#21423B","#3B5A53","#D0E5E2","#92C7BD","#668B82","#102627","#1B4445","#102325","#162E30","#152E2F","#1D3C3F","#295253","#2E5C5C","#3A6A69","#1F3C3E","#EDF9F6","#B4D0CB","#C1DDD7","#2A6060","#F3FAF8","#D8ECE8","#2A4B4D","#396464","#7EAAA2","#F0F7F1","#234733","#F8FCF8","#EEF7F0","#DCEFE1","#C9E7D1","#B8DDC3","#233B2A","#4D6651","#F0F9F0","#BED9C5","#37664B","#F6FBF6","#254630","#41634C","#D3E5D6","#416B50","#6D8F77","#121F16","#1C3D27","#111B14","#182B1E","#17271B","#243B2A","#304B36","#315A3C","#3B6A47","#22382A","#EEF7EE","#BED2BF","#EDF7ED","#C1D8C3","#34583D","#F5FBF5","#F6FBF7","#D5EBD8","#2E4635","#3F5D46","#83A388","#F1F3E6","#BFCC9B","#FBFCF6","#EEF2E2","#DCE5C4","#D1DFB4","#C4D49F","#303B22","#586645","#2D3C20","#46532F","#B3C387","#2B3C21","#2D4021","#4B5D39","#D6E0C5","#A5B67F","#7B8A5B","#171E0D","#31431E","#141B0C","#202910","#1D2710","#293718","#39491F","#445728","#506530","#28391A","#F3F6E8","#C9D2B5","#F4F7EA","#D0D9BC","#485D2B","#F9FCEF","#E4EDCF","#38472B","#4D6133","#96A678","#FFF6DD","#F0D28C","#FFFBF0","#FFFFFB","#FFF5D9","#F1D593","#ECD082","#E1C16E","#FFFCF2","#3B3020","#68563B","#594A2F","#E5C274","#3B2B13","#493815","#5B4825","#EADAB4","#D5B76E","#9C8354","#211A0B","#4E3506","#1D160A","#2B210F","#28200E","#38280D","#594014","#684E1E","#33250C","#F7F2E2","#D6C8AA","#FBF2D9","#E9D4A3","#654712","#FFF7DF","#FFF6DC","#EFE0B9","#43331A","#76551C","#B19D6A","#FBF5E6","#E5D6BC","#FFFBF4","#F7F0E3","#EBDBBD","#E4D3B0","#D9C59E","#3A3026","#655646","#5F5041","#DBC6A2","#3B2F20","#3D3021","#5D4B37","#E5DBC8","#D3BFA1","#9A876A","#21180F","#3E2E1B","#1E170F","#2B2116","#282015","#332719","#443322","#4F3A25","#5B442D","#302419","#F6F0E8","#D5C6B2","#D9C7AC","#533D29","#FBF3E6","#FDF4E8","#EBDDC6","#412F20","#5B452D","#A08A6E","#F9EAE0","#E7B7A2","#FFF7F0","#FFFBF8","#F8E9DC","#EED1BD","#E5BEA6","#D8AD95","#FFFBF7","#432C23","#684A3B","#472C21","#624031","#D9A387","#42281E","#472D21","#583B2C","#E6CBB9","#CE9F88","#9C705C","#382017","#5E3728","#301C14","#3A261D","#39241A","#492A1E","#613B29","#70432F","#80523D","#4A2D22","#F8EEE5","#DEC5B4","#F9EBDF","#EBCFBC","#78462F","#FFF5EC","#FFF6ED","#F3DBCA","#593B2E","#7C503D","#B08B77","#F7E9E8","#672D3A","#FFF7F6","#F6EBE9","#EEDADD","#E3C1C7","#D9B1BA","#42282D","#6C4D53","#FBEFF2","#E1BBC4","#844354","#FFF4F6","#4B2B33","#5D3944","#E5D0D2","#8B4D5C","#9D7881","#301517","#552125","#281113","#351A1B","#311719","#412022","#55292C","#713437","#81474A","#452325","#FCEDEB","#DDC1C0","#FDECEB","#E8C6C4","#723436","#FFF3F1","#FFF4F3","#F1D5D3","#532B2D","#6F383A","#B18B8B","#FBE9ED","#ECC0D0","#FFF0F4","#FFF7F9","#FBE7ED","#F3D2DD","#EABACB","#DFA9BE","#422A34","#684854","#442632","#5D3B49","#DB9BB5","#462536","#452B39","#5D3C4C","#EACDD6","#D39DB2","#9A7685","#291923","#493043","#241620","#30202C","#2B1E28","#382632","#4C3447","#57394D","#69455D","#392638","#F7ECF3","#D5BDCE","#F9EEF5","#E0C5D8","#67455D","#FFF1F9","#FFF3F9","#E9D3E2","#4B3546","#62455A","#AE8BA4","#F3E9DD","#513528","#FBF4EB","#FFFDF9","#F1E7DB","#FFFCF7","#E5D6C6","#D9C4AE","#CBB59D","#3B2B22","#665345","#F9F0E4","#DBC6B3","#74513D","#3E2D22","#564333","#E4D6C5","#825D47","#9C826B","#100C0A","#684331","#150E0A","#1F140E","#170F0B","#261A13","#3A291D","#5B3829","#694637","#2D2018","#F7EFE6","#D7C2AE","#FFF3E7","#F0D5C1","#734C39","#FFF5E9","#FFF6E9","#EBD8C3","#412D21","#815A45","#A1846D","#302746","#EBE6F5","#E2D9FB","#D7CBF5","#F5F0FF","#D9D1F4","#54416F","#31264B","#51426F","#6948E8","#6244CB","#CFBFFF","#504461","#AF9BFF","#241E1E","#292223","#1C1718","#562B32","#F4EDE7","#EADDD2","#F8F0E9","#EEE2D8","#E9D0BC","#DDBDA6","#DFC5B1","#D3BFAF","#322820","#48362E","#2B2420","#352A24","#3C3028","#49372F","#644633","#72523D","#42332A","#624636","#514036","#644E40","#F5F4EF","#FAF9F6","#F0EEE6","#F8EDB8","#F2E3A2","#28251C","#625D4F","#EEE5C6","#30291C","#5C502E","#F1C83D","#765A12","#AE8C19","#80640D","#E1DFD5","#837B67","#1D1D1D","#191919","#4F4320","#5C4E25","#F3F1E8","#C6C3B7","#403B29","#F7E9AE","#FFF4CE","#E6D5A2","#E8BD35","#858176","#1C1442","#F8F8F7","#6443E5","#593BD5","#F6F4F3","#2A1E59","#6D4BFC","#16141B","#0F0D13","#6D49FD","#2A2733","#26222C","#312F36","#F9FAFD","#F2F6FB","#EAF0F7","#D3E3FA","#C9DBF5","#EAEFF6","#D4E4FC","#C4E7FE","#111111","#2C2C2C","#333333","#152D50","#203B60","#474747","#585858","#969696","#F5F5F6","#7B2CF4","#F4F5F5","#F6F7F7","#F6F9FC","#E7F0F8","#DDEAF5","#202428","#58636B","#333E48","#55616A","#E9ECEE","#27313C","#0769B6","#176BAD","#4565C9","#518FC0","#4A88B9","#E9EBEE","#D6D8DA","#8D9194","#4987B8","#151719","#1E2022","#1C1E20","#24282C","#2E3236","#2B3D48","#354956","#1B1E20","#E0E3E6","#A0A5AA","#AAB2B9","#EFF2F4","#B6BBC0","#6DB1E2","#78B6E1","#8EA3F2","#5683A3","#2D3236","#373C41","#646D75","#6E9BBB","#242934","#ECF2FF","#DDE8FC","#3E414A","#2B65DE","#E4E6E8","#242627","#101117","#2A2C2F","#2D2F33","#283344","#344153","#303236","#33343A","#2B65DC","#393B3C","#F3D1D2","#733337","#743438","#FFDADA","#1B1C1F","#21476B","#2B557C","#FAFAFA","#F7F3ED","#EBF4FE","#E1EDFB","#282828","#6B6B6B","#EBEBEB","#465468","#FE9303","#A45600","#242524","#121312","#2476CC","#2168B4","#393939","#62ADF9","#292D3C","#E4EEFC","#D8E6F9","#F6F6F5","#41445A","#4D5D73","#1D1C1E","#1B1B1B","#343435","#3C3C3E","#F8F5F4","#483437","#FCF9F8","#FFFDFC","#F7F3F2","#F0E5E3","#E9D5D2","#E0C8C5","#654549","#91454A","#E5BCB9","#E4D8D6","#654B4E","#997C7A","#231D1D","#342729","#1E1A1A","#272120","#302626","#3C2D2D","#593739","#674244","#332829","#4E3436","#D69B96","#DFAAA5","#E6BEB7","#403132","#4D383A","#F6F6F7","#EDF3FC","#D0E5FA","#E8E8E9","#106CB9","#151515","#0D3C5B","#0B2F4A","#10619F","#469EF4","#2F6CD5","#F4F8FF","#29292B","#131314","#141415","#151516","#29282B","#A065EF","#141414","#27292D","#F4F6F7","#E6F1FD","#B6DBFD","#0757C8","#202225","#292B2F","#30343A","#1A3451","#173D67","#898D90","#EFF1F5","#E6E9EF","#DCE0E8","#CCD0DA","#C6CAD4","#4C4F69","#5C5F77","#8839EF","#853AE8","#7C7F93","#555871","#303446","#292C3C","#3A3E51","#414559","#51576D","#4D5268","#C6D0F5","#B5BFE2","#A5ADCE","#C3CDF1","#CA9EE6","#232634","#BABBF1","#838BA7","#24273A","#1E2030","#2F3247","#363A4F","#494D64","#44485F","#CAD3F5","#A5ADCB","#B8C0E0","#C6A0F6","#181926","#B7BDF8","#8087A2","#1E1E2E","#181825","#292A3B","#313244","#45475A","#404254","#CDD6F4","#A6ADC8","#BAC2DE","#CBA6F7","#11111B","#B4BEFE","#7F849C","#FAF4ED","#FFFAF3","#F4EDE8","#E8E2DD","#D6D2D3","#CECACD","#464261","#65617F","#716D8C","#DFDAD9","#555170","#286983","#907AA9","#797593","#605C7A","#191724","#1F1D2E","#26233A","#302D44","#403D52","#47445A","#E0DEF4","#9894B1","#908CAA","#B4B1CB","#EBBCBA","#C4A7E7","#6E6A86","#ACA9C4","#232136","#2A273F","#302D47","#393552","#44415A","#4B4862","#A4A0BC","#9490AE","#BCB9D3","#EA9A97"];
const y26PreviewData = {"signature":{"obsidian-gold":[[0,1,2,2,3,2,4,5,6,2,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,23,15,19,12],[24,25,26,27,26,28,29,30,31,32,33,34,35,36,37,38,39,40,15,16,41,42,43,20,44,45,46,15,15,43,38]],"atelier":[[47,48,49,50,51,50,52,53,54,50,55,56,57,58,59,60,61,62,63,2,64,65,66,67,68,69,70,63,67,66,60],[71,72,73,74,75,72,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90,91,92,92,93,94,95,88,88,92,85]],"nordic-mist":[[96,97,2,2,98,2,99,100,101,2,102,103,104,105,106,107,108,109,110,2,110,111,112,112,113,114,115,110,110,112,107],[116,117,118,119,120,121,122,123,124,125,126,127,126,128,129,130,130,131,132,133,134,135,136,136,137,138,139,132,132,136,130]],"nocturne":[[140,141,142,2,143,2,144,145,146,2,147,148,149,150,151,152,153,154,155,2,156,155,157,158,159,160,161,155,161,157,152],[162,163,164,165,166,167,168,169,170,171,172,173,174,175,176,177,177,178,179,180,181,182,183,183,184,185,186,179,179,183,177]],"evergreen":[[187,188,189,190,191,192,193,194,195,190,196,197,198,199,200,201,202,203,204,2,205,206,207,208,209,210,211,204,211,207,201],[212,213,214,215,216,217,218,219,220,221,222,223,222,224,225,226,226,227,228,229,230,231,232,232,233,234,235,228,228,232,226]],"rosewood":[[236,237,238,2,239,2,240,241,242,2,243,244,245,246,247,248,249,250,251,2,252,251,253,254,255,256,257,251,257,253,248],[258,259,260,261,261,262,263,264,265,266,267,268,267,269,270,271,271,272,273,274,275,276,277,277,278,279,280,273,273,277,271]],"marina":[[281,282,283,2,284,2,285,286,287,2,288,289,290,291,292,293,294,295,296,2,296,297,298,299,300,301,302,296,302,298,293],[303,304,305,306,307,308,309,310,311,312,313,314,315,316,317,318,319,320,321,322,323,324,325,326,327,328,329,321,321,325,318]],"clay-studio":[[1581,1582,333,333,1583,335,1584,1585,1586,333,339,340,341,342,1587,339,344,345,346,2,347,348,349,350,351,1588,353,346,346,349,339],[1589,1590,1591,1592,1589,1593,1594,1595,1596,1597,364,365,366,367,1598,369,369,370,371,372,373,374,375,376,1599,1600,379,371,371,375,369]],"bordeaux":[[1750,1751,1752,1753,1754,1753,1755,1756,1757,1753,388,389,390,391,1758,393,394,395,1759,2,1759,1759,1759,1760,1761,1762,1763,1759,1760,1759,393],[1764,1765,1766,1767,1767,1768,1769,1770,1771,1772,414,415,416,417,1773,419,420,421,1774,423,1775,1774,1776,1776,1777,1778,428,1774,1774,1776,419]],"graphite-silk":[[429,430,431,2,432,2,433,434,435,2,436,437,438,439,440,2,441,442,443,2,444,445,446,447,448,449,450,443,447,446,2],[451,452,453,454,455,456,457,458,459,460,461,462,463,464,465,466,467,468,469,470,471,472,473,473,474,475,476,469,469,473,466]],"sunlit-yellow":[[1601,1601,2,2,1602,2,1603,1604,1605,2,1606,1607,1606,1607,1608,1609,1609,1610,1611,1609,1612,1613,1614,1614,1615,1615,1616,1613,1613,1614,1609],[1617,575,1618,538,1618,575,539,1619,1620,575,1621,1622,1621,1622,1623,1624,1625,1626,1627,1609,1627,1627,1627,1627,1060,1060,1628,1627,1627,1627,1624]],"catppuccin-latte":[[1809,1810,1809,1809,1809,1810,1811,1812,1813,1809,1814,1815,1814,1815,1812,1814,1814,896,1816,1809,1817,1816,1816,1816,1812,1812,1818,1816,1816,1816,1819],[1809,1810,1809,1809,1809,1810,1811,1812,1813,1809,1814,1815,1814,1815,1812,1814,1814,896,1816,1809,1817,1816,1816,1816,1812,1812,1818,1816,1816,1816,1819]],"catppuccin-frappe":[[1820,1821,1820,1820,1820,1822,1823,1824,1825,1821,1826,1827,1826,1828,1823,1826,1826,1829,1830,1831,1830,1830,1832,1832,1823,1823,1833,1830,1830,1832,1827],[1820,1821,1820,1820,1820,1822,1823,1824,1825,1821,1826,1827,1826,1828,1823,1826,1826,1829,1830,1831,1830,1830,1832,1832,1823,1823,1833,1830,1830,1832,1827]],"catppuccin-macchiato":[[1834,1835,1834,1834,1834,1836,1837,1838,1839,1835,1840,1841,1840,1841,1837,1840,1840,1842,1843,1844,1843,1843,1845,1845,1837,1837,1846,1843,1843,1845,1841],[1834,1835,1834,1834,1834,1836,1837,1838,1839,1835,1840,1841,1840,1841,1837,1840,1840,1842,1843,1844,1843,1843,1845,1845,1837,1837,1846,1843,1843,1845,1841]],"catppuccin-mocha":[[1847,1848,1847,1847,1847,1849,1850,1851,1852,1848,1853,1854,1853,1854,1850,1853,1853,1855,1856,1857,1856,1856,1858,1858,1850,1850,1859,1856,1856,1858,1854],[1847,1848,1847,1847,1847,1849,1850,1851,1852,1848,1853,1854,1853,1854,1850,1853,1853,1855,1856,1857,1856,1856,1858,1858,1850,1850,1859,1856,1856,1858,1854]],"rose-pine-dawn":[[1860,1860,1861,1861,1861,1862,1863,1864,1865,1861,1866,1867,1866,1868,1869,1866,1866,1870,1871,1860,1871,1871,1872,1872,1869,1869,1873,1871,1871,1871,1874],[1860,1860,1861,1861,1861,1862,1863,1864,1865,1861,1866,1867,1866,1868,1869,1866,1866,1870,1871,1860,1871,1871,1872,1872,1869,1869,1873,1871,1871,1871,1874]],"rose-pine":[[1875,1876,1875,1875,1875,1877,1878,1879,1880,1876,1881,1882,1881,1883,1879,1881,1881,1884,1885,1875,1885,1885,1886,1886,1877,1877,1887,1885,1885,1886,1888],[1875,1876,1875,1875,1875,1877,1878,1879,1880,1876,1881,1882,1881,1883,1879,1881,1881,1884,1885,1875,1885,1885,1886,1886,1877,1877,1887,1885,1885,1886,1888]],"rose-pine-moon":[[1889,1890,1889,1889,1889,1891,1892,1893,1894,1890,1881,1895,1881,1896,1893,1881,1881,1897,1898,1889,1898,1898,1886,1886,1893,1893,1883,1898,1898,1886,1884],[1889,1890,1889,1889,1889,1891,1892,1893,1894,1890,1881,1895,1881,1896,1893,1881,1881,1897,1898,1889,1898,1898,1886,1886,1893,1893,1883,1898,1898,1886,1884]]},"mail-inspired":{"proton":[[477,1629,1630,2,1630,2,1564,1631,1632,1633,483,484,1567,1568,1634,2,2,511,1635,2,1573,1573,1572,1574,494,1575,496,1635,1576,2,2],[498,1636,1637,1636,1637,501,502,1638,504,1639,506,507,506,508,1640,510,2,511,1638,2,512,512,513,513,514,1641,516,1638,1638,2,510]],"gmail":[[1642,1642,2,2,1643,2,1644,1645,1646,1647,522,523,522,524,1648,526,526,527,1649,529,530,531,532,532,533,533,534,534,534,532,526],[1650,1650,576,537,576,1651,1652,1653,1654,1655,543,544,545,544,1656,547,2,543,2,535,549,550,551,551,553,553,1657,2,2,551,547]],"outlook":[[1779,1779,1779,2,1081,2,1780,1781,1781,2,561,562,563,564,1782,563,566,567,1783,2,1783,1783,1783,1783,572,573,574,1783,1783,1783,563],[578,1784,1784,578,1784,578,1785,1786,1786,578,548,582,583,584,553,583,587,588,1787,2,1788,1788,1788,1788,594,542,595,1787,1787,1788,1078]],"apple":[[596,597,2,2,2,598,599,1789,601,2,602,603,604,605,606,607,2,1790,609,610,611,612,612,612,613,614,615,615,615,2,607],[616,617,618,1791,619,620,621,622,623,624,625,626,625,627,628,629,2,630,631,632,633,634,635,635,636,637,638,638,638,2,629]],"yahoo":[[639,1658,2,2,1067,2,642,643,644,2,645,646,647,648,649,650,651,652,1659,2,654,655,656,656,657,658,659,1659,1659,656,650],[660,1792,1793,660,1794,1795,664,665,666,667,668,669,668,670,671,672,673,674,1796,1797,676,677,678,678,679,680,681,681,681,678,672]],"fastmail":[[1660,1661,2,2,2,1662,1660,1663,1664,2,1665,1666,1667,1668,1669,1670,1665,1666,1671,2,1672,1673,1674,1675,1676,1677,1808,1671,1671,1679,1670],[1680,1681,1682,1681,1682,1683,1684,1685,1686,1687,1688,1689,1677,1690,1684,1691,1688,1692,1693,722,1694,1695,1696,1696,1697,1698,1699,1693,1693,1700,1691]],"zoho":[[729,1701,2,2,2,731,1093,1702,1703,2,735,736,737,738,1704,740,741,742,1705,2,743,744,745,746,1706,748,749,1705,749,745,740],[1707,1708,1707,1707,1707,1709,1710,1711,1712,1713,759,760,761,762,1714,764,765,766,1715,2,768,769,770,770,1716,1714,773,773,773,770,764]],"tuta":[[774,774,2,2,2,775,776,777,778,2,779,780,781,782,783,784,784,785,1717,1718,787,787,788,788,789,790,791,791,791,788,784],[1577,1578,1579,1577,1577,795,796,797,798,799,800,801,800,802,803,804,804,805,1719,1720,807,808,809,809,810,811,812,809,809,809,804]],"spark":[[598,1798,2,2,2,814,1799,1800,1801,2,818,819,625,820,1802,2,822,823,824,2,825,826,827,828,829,830,831,824,831,827,2],[1803,616,1804,1803,1804,1805,1803,1806,1807,838,714,839,714,840,1802,842,843,844,845,2,846,847,848,848,849,850,851,845,845,848,842]],"emclient":[[2,1724,2,2,2,1725,558,1726,1727,2,1728,1729,1728,858,1730,1728,1728,1731,1732,576,530,863,864,864,865,866,867,1733,1733,864,1728],[1057,1057,1057,1734,1057,1735,1084,1736,1737,877,1077,1082,1042,880,1738,2,2,2,1732,884,1739,886,887,887,888,889,890,1732,1732,2,2]],"infomaniak":[[1071,1740,2,2,2,893,894,1741,1742,1743,897,898,485,899,1744,485,897,1745,901,2,902,902,903,904,905,906,907,901,907,902,485],[1746,1747,1746,1746,1746,910,911,1748,1749,912,485,913,485,913,1744,485,485,900,901,2,914,915,904,904,916,917,918,901,901,904,485]]},"custom":{"neutral":[[2,919,2,2,2,920,921,[922,923,924,924,924,924,924,924,924,924,924,924,924,924,924,924,924,924,924,924,924,924,924,924,924,924,924,924,924,924,924,924,924,924,924,924,924,924,924,924,924],[925,926,927,927,927,927,927,927,927,927,927,927,927,927,927,927,927,927,927,927,927,927,927,927,927,927,927,927,927,927,927,927,927,927,927,927,927,927,927,927,927],2,928,929,928,929,930,928,[2,2,931,931,931,931,931,931,931,931,931,931,931,931,931,931,931,931,931,931,931,931,931,931,931,931,931,931,931,931,931,931,931,931,931,931,931,931,931,931,931],[2,2,932,932,932,932,932,932,932,932,932,932,932,932,932,932,932,932,932,932,932,932,932,932,932,932,932,932,932,932,932,932,932,932,932,932,932,932,932,932,932],[922,923,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,967,968,969,970,971],[2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,576,576,576,576,576],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],979,979,980,[922,923,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,980,980,980,980,980],[922,923,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,980,980,980,980,980],[2,2,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],928],[498,499,981,981,981,982,983,[922,923,984,984,984,984,984,984,984,984,984,984,984,984,984,984,984,984,984,984,984,984,984,984,984,984,984,984,984,984,984,984,984,984,984,984,984,984,984,984,984],[985,986,987,987,987,987,987,987,987,987,987,987,987,987,987,987,987,987,987,987,987,987,987,987,987,987,987,987,987,987,987,987,987,987,987,987,987,987,987,987,987],981,506,988,506,988,989,506,[2,2,990,990,990,990,990,990,990,990,990,990,990,990,990,990,990,990,990,990,990,990,990,990,990,990,990,990,990,990,990,990,990,990,990,990,990,990,990,990,990],[2,2,991,991,991,991,991,991,991,991,991,991,991,991,991,991,991,991,991,991,991,991,991,991,991,991,991,991,991,991,991,991,991,991,991,991,991,991,991,991,991],[922,923,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[2,2,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,2,576,576,576,576,576],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1033,1034,1035,1036,1037],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],514,515,1038,[1038,1038,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[1038,1038,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[2,2,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],506]],"graphite":[[1039,1040,1041,1042,1043,1042,1044,1045,1046,1047,1048,1049,470,1050,1051,708,1052,1053,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,967,968,969,970,971],[2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,576,576,576,576,576],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,1048,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[470,470,470,934,470,936,470,938,939,940,470,470,943,470,945,946,947,948,949,950,951,470,953,470,955,956,957,958,959,470,961,470,470,470,965,966,470,470,470,470,470],1054,1055,1056,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,1056,1056,1056,1056,1056],[972,973,933,934,935,936,937,938,939,940,941,470,943,944,945,946,947,948,949,950,951,470,953,954,955,956,957,958,959,470,961,962,963,470,965,966,470,470,470,470,470],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],708],[1057,1058,1059,539,1057,1060,1061,1062,1063,1064,1065,1066,1067,1068,1069,1070,1071,1072,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,2,576,576,576,576,576],[1030,1031,992,1065,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1065,1065,1017,1018,1019,1020,1021,1022,1023,1024,1065,1033,1034,1035,1036,1037],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1067,1067,992,1067,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1067,1067,1017,1067,1019,1067,1021,1022,1023,1024,1067,1033,1026,1035,1036,1037],1073,1074,1075,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1075,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1075,1017,1018,1019,1020,1021,1022,1023,1024,1075,1025,1026,1027,1028,1029],[1030,1031,992,1071,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1071,1071,1017,1018,1019,1020,1021,1022,1023,1024,1071,1033,1026,1027,1028,1037],1070]],"oled":[[2,1076,2,2,1077,2,545,1078,1079,2,576,1080,1081,1082,542,2,538,541,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,967,968,969,970,971],[2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,576,576,576,576,576],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,967,968,969,970,971],1083,1084,1085,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,1085,1085,1085,1085,1085],[1085,1085,1085,1085,1085,1085,1085,1085,1085,1085,941,942,1085,1085,1085,1085,1085,1085,1085,1085,1085,952,1085,1085,1085,1085,1085,1085,1085,960,1085,962,1085,964,1085,1085,967,968,969,970,971],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],2],[497,1086,1087,1088,1089,1090,538,578,1060,1091,1081,1092,1093,1094,1059,2,2,1095,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,2,576,576,576,576,576],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1033,1034,1035,1036,1037],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],578,539,1085,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],2]],"slate":[[1096,1097,1098,2,1096,2,1099,1100,1101,1102,1103,1104,1105,1106,1107,1108,1109,1110,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,967,968,969,970,971],[2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,576,576,576,576,576],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,1105,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],1111,1112,1113,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,1113,1113,1113,1113,1113],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],1108],[1114,1115,1116,1117,1118,1119,1120,1121,1122,1123,1124,1125,1126,1127,1128,1129,1130,1131,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,2,576,576,576,576,576],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1124,1017,1018,1019,1020,1021,1022,1023,1024,1124,1033,1034,1035,1036,1037],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1030,1031,992,1126,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1126,1126,1017,1018,1019,1020,1021,1022,1023,1024,1126,1033,1026,1027,1028,1037],1132,1133,1134,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1134,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1130,1130,1017,1018,1019,1020,1021,1022,1023,1024,1130,1025,1026,1027,1028,1029],1129]],"midnight":[[1135,1136,1137,2,1138,2,1139,1140,1141,2,1142,1143,1144,1145,1146,1129,1147,1148,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,967,968,969,970,971],[2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,576,576,576,576,576],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[1030,1031,992,1144,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1144,1144,1017,1018,1019,1020,1021,1022,1023,1024,1144,967,968,969,970,971],1149,1150,1151,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,1151,1151,1151,1151,1151],[1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,1151,967,968,969,970,971],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],1129],[1152,1153,1154,1155,1156,1157,1158,1159,1160,1161,1162,1163,1164,1165,1166,1167,1168,1169,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,2,576,576,576,576,576],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1033,1034,1035,1036,1037],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1164,1164,1017,1018,1019,1020,1021,1022,1023,1024,1164,1025,1026,1027,1028,1029],1170,1171,1172,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1168,1017,1018,1019,1020,1021,1022,1023,1024,1168,1025,1026,1027,1028,1029],1167]],"lavender":[[1173,1174,1175,2,1176,2,1177,1178,1179,2,1180,1181,1182,1183,1184,1185,1186,1187,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,967,968,969,970,971],[2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,576,576,576,576,576],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],1188,1189,1190,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,1190,1190,1190,1190,1190],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],1185],[1191,1192,1193,1194,1195,1196,1197,1198,1199,1200,1201,1202,1203,1204,1205,1206,1207,1208,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,2,576,576,576,576,576],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1201,1017,1018,1019,1020,1021,1022,1023,1024,1201,1033,1034,1035,1036,1037],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1203,1203,1017,1018,1019,1020,1021,1022,1023,1024,1203,1025,1026,1027,1028,1037],1209,1210,1211,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1211,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1207,1207,1017,1018,1019,1020,1021,1022,1023,1024,1207,1025,1026,1027,1028,1037],1206]],"tidepool":[[1212,1213,1214,2,1215,2,1216,1217,1218,1219,1220,1221,1222,1223,1224,1225,1226,1227,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,967,968,969,970,971],[2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,576,576,576,576,576],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,1222,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],1228,1229,1230,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,1230,1230,1230,1230,1230],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],1225],[1231,1232,1233,1234,1235,1236,1237,1238,1239,1240,1241,1242,1241,1243,1244,1245,1219,1246,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,2,576,576,576,576,576],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1241,1241,1017,1018,1019,1020,1021,1022,1023,1024,1241,1033,1034,1035,1036,1037],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1241,1241,992,1241,994,995,996,997,998,999,1000,1001,1002,1003,1004,1241,1006,1007,1008,1009,1010,1011,1012,1013,1014,1241,1241,1017,1241,1019,1241,1021,1022,1023,1024,1241,1033,1034,1035,1036,1037],1247,1248,1249,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1249,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1249,1017,1018,1019,1020,1021,1022,1023,1024,1249,1025,1026,1027,1028,1029],[1219,1219,992,1219,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1219,1219,1017,1219,1019,1219,1021,1022,1023,1024,1219,1033,1034,1035,1036,1037],1245]],"evergreen":[[1250,1251,1252,2,1253,2,1254,1255,1256,2,1257,1258,1259,1260,1261,1262,1263,1264,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,967,968,969,970,971],[2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,576,576,576,576,576],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[1259,1259,992,1259,994,1259,996,997,998,999,1000,1001,1002,1259,1259,1259,1006,1007,1259,1009,1010,1011,1012,1013,1014,1259,1259,1259,1259,1019,1259,1021,1022,1023,1024,1259,967,968,969,970,1259],1265,1266,1267,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,1267,1267,1267,1267,1267],[1259,1259,992,1259,994,1259,996,997,998,999,1000,1001,1002,1259,1259,1259,1006,1007,1259,1009,1010,1011,1012,1013,1014,1259,1259,1259,1259,1019,1259,1021,1022,1023,1024,1259,967,968,969,970,971],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],1262],[1268,1269,1270,1271,1272,1273,1274,1275,1276,1277,1278,1279,1280,1281,1282,1283,1284,1285,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,2,576,576,576,576,576],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1278,1278,1017,1018,1019,1020,1021,1022,1023,1024,1278,1033,1034,1035,1036,1037],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1280,1031,992,1280,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1280,1280,1017,1018,1019,1020,1021,1022,1023,1024,1280,1033,1026,1035,1036,1037],1286,1287,1288,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1288,1025,1026,1027,1028,1029],[1284,1284,992,1284,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1284,1284,1017,1018,1019,1020,1021,1022,1023,1024,1284,1033,1026,1035,1036,1037],1283]],"juniper":[[1289,1290,1291,238,1292,2,1293,1294,1295,238,1296,1297,1298,1299,1300,1301,1302,1303,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,967,968,969,970,971],[2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,576,576,576,576,576],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,1296,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,1298,953,954,955,956,957,958,959,1298,961,962,963,1298,965,966,974,975,976,977,978],1304,1305,1306,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,1306,1306,1306,1306,1306],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,1298,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],1301],[1307,1308,1309,1310,1311,1312,1313,1314,1315,1316,1317,1318,1319,1320,1321,1322,1322,1323,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,2,576,576,576,576,576],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1317,1317,1017,1018,1019,1020,1021,1022,1023,1024,1317,1033,1034,1035,1036,1037],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1319,1319,992,1319,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1319,1319,1017,1319,1019,1319,1021,1022,1023,1024,1319,1033,1034,1035,1036,1037],1324,1325,1326,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1326,1017,1018,1019,1020,1021,1022,1023,1024,1326,1025,1026,1027,1028,1029],[1322,1322,992,1322,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1322,1322,1017,1018,1019,1020,1021,1022,1023,1024,1322,1033,1026,1035,1036,1037],1322]],"warm":[[1327,1328,1329,1330,1331,1330,1332,1333,1334,1335,1336,1337,1336,1338,1339,1340,1341,1342,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,967,968,969,970,971],[2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,576,576,576,576,576],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,1336,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],1343,1344,1345,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,1345,1345,1345,1345,1345],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],1340],[1346,1347,1348,1349,1350,1351,1347,1352,1353,1354,1355,1356,1357,1358,1359,1360,1361,1362,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,2,576,576,576,576,576],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1355,1355,1017,1018,1019,1020,1021,1022,1023,1024,1355,1033,1034,1035,1036,1037],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1030,1031,992,1357,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1357,1357,1017,1018,1019,1020,1021,1022,1023,1024,1357,1033,1026,1027,1028,1037],1363,1364,1365,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1365,1017,1018,1019,1020,1021,1022,1023,1024,1365,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1361,1361,1017,1018,1019,1020,1021,1022,1023,1024,1361,1025,1026,1027,1028,1037],1360]],"dune":[[1366,1367,1368,1330,1369,1330,1370,1371,1372,1330,1373,1374,1373,1375,1376,1377,1378,1379,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,967,968,969,970,971],[2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,576,576,576,576,576],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],1380,1381,1382,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,1382,1382,1382,1382,1382],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],1377],[1383,1384,1385,1386,1387,1388,1389,1390,1391,1392,1393,1394,80,1395,1396,1397,1398,1399,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,2,576,576,576,576,576],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1393,1393,1017,1018,1019,1020,1021,1022,1023,1024,1393,1033,1034,1035,1036,1037],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,80,80,1017,1018,1019,1020,1021,1022,1023,1024,80,1025,1026,1027,1028,1037],1400,1401,1402,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1402,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1398,1017,1018,1019,1020,1021,1022,1023,1024,1398,1025,1026,1027,1028,1029],1397]],"terracotta":[[1403,1404,1405,1406,1407,1406,1408,1409,1410,1411,1412,1413,1414,1415,1416,1417,1418,1419,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,967,968,969,970,971],[2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,576,576,576,576,576],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,1412,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,1414,1414,934,1414,936,937,938,939,940,1414,1414,943,944,945,946,947,948,949,950,951,1414,953,1414,955,956,957,958,959,1414,961,1414,1414,1414,965,966,974,1414,1414,1414,978],1420,1421,1422,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,1422,1422,1422,1422,1422],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,1414,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,1414,1414,1414,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,1418,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],1417],[1423,1424,1425,1426,1427,1428,1429,1430,1431,1432,1433,1434,1435,1436,1437,1438,1439,1440,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,2,576,576,576,576,576],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1433,1433,1017,1018,1019,1020,1021,1022,1023,1024,1433,1033,1034,1035,1036,1037],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1435,1435,992,1435,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1435,1435,1017,1018,1019,1435,1021,1022,1023,1024,1435,1033,1026,1035,1036,1037],1441,1442,1443,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1443,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1443,1443,1017,1018,1019,1020,1021,1022,1023,1024,1443,1025,1026,1027,1028,1443],[1439,1031,992,1439,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1439,1439,1017,1018,1019,1020,1021,1022,1023,1024,1439,1033,1026,1035,1036,1037],1438]],"burgundy":[[1444,1445,1446,2,1447,2,1448,1449,1450,2,1451,1452,1453,1454,1455,1456,1457,1458,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,967,968,969,970,971],[2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,576,576,576,576,576],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,1451,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[1453,1453,992,1453,994,995,996,997,998,999,1000,1001,1002,1003,1004,1453,1006,1007,1008,1009,1010,1011,1012,1013,1014,1453,1453,1017,1453,1019,1453,1021,1022,1023,1024,1453,967,968,969,970,1453],1459,1460,1461,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,1461,1461,1461,1461,1461],[1453,1453,992,1453,994,995,996,997,998,999,1000,1001,1002,1003,1004,1453,1006,1007,1008,1009,1010,1011,1012,1013,1014,1453,1453,1017,1453,1019,1453,1021,1022,1023,1024,1453,967,968,969,970,971],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],1456],[1462,1463,1464,1465,1466,1467,1468,1469,1470,1471,1472,1473,1474,1475,1476,1477,1478,1479,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,2,576,576,576,576,576],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1472,1017,1018,1019,1020,1021,1022,1023,1024,1472,1033,1034,1035,1036,1037],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1030,1031,992,1474,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1474,1474,1017,1018,1019,1020,1021,1022,1023,1024,1474,1025,1026,1027,1028,1037],1480,1481,1482,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1482,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1482,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1478,1478,1017,1018,1019,1020,1021,1022,1023,1024,1478,1025,1026,1027,1028,1037],1477]],"mulberry":[[1483,1484,1485,1486,1487,1486,1488,1489,1490,1486,1491,1492,1493,1494,1495,1496,1497,1498,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,967,968,969,970,971],[2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,576,576,576,576,576],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,1491,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,1493,1493,934,1493,936,1493,938,939,940,1493,1493,943,944,945,946,947,948,949,950,951,1493,953,1493,955,956,957,958,959,1493,961,1493,1493,1493,965,966,1493,1493,1493,1493,978],1499,1500,1501,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,1501,1501,1501,1501,1501],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,1493,1493,1493,1493,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,1497,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],1496],[1502,1503,1504,1505,1506,1507,1508,1509,1510,1511,1512,1513,1514,1515,1516,1517,1518,1519,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,2,576,576,576,576,576],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1512,1512,1017,1018,1019,1020,1021,1022,1023,1024,1512,1033,1034,1035,1036,1037],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1514,1031,992,1514,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1514,1514,1017,1018,1019,1020,1021,1022,1023,1024,1514,1033,1026,1035,1036,1037],1520,1521,1522,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1522,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1522,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1518,1518,1017,1018,1019,1020,1021,1022,1023,1024,1518,1025,1026,1027,1028,1037],1517]],"espresso":[[1523,1524,1525,1526,1527,1528,1529,1530,1531,1528,1532,1533,1534,1535,1536,86,1537,1538,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,967,968,969,970,971],[2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,576,576,576,576,576],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,1532,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],[1534,1534,992,1534,994,995,996,997,998,999,1000,1001,1002,1003,1534,1534,1006,1007,1008,1009,1010,1011,1012,1013,1014,1534,1534,1017,1534,1019,1534,1021,1022,1023,1024,1534,967,968,969,970,1534],1539,1540,1541,[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,952,953,954,955,956,957,958,959,960,961,962,963,964,965,966,1541,1541,1541,1541,1541],[1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,1541,967,968,969,970,971],[972,973,933,934,935,936,937,938,939,940,941,942,943,944,945,946,947,948,949,950,951,1537,953,954,955,956,957,958,959,960,961,962,963,964,965,966,974,975,976,977,978],86],[1542,1543,1544,1545,1546,1547,1548,1549,1550,1551,1552,1553,1554,1555,1556,1557,1558,1559,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,576,2,576,576,576,576,576],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1033,1034,1035,1036,1037],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,1032,1025,1026,1027,1028,1029],[1554,1554,992,1554,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1554,1554,1017,1554,1019,1554,1021,1022,1023,1024,1554,1033,1034,1035,1036,1037],1560,1561,1562,[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1015,1016,1017,1018,1019,1020,1021,1022,1023,1024,503,1025,1026,1027,1028,1029],[1030,1031,992,1554,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1554,1554,1017,1018,1019,1020,1021,1022,1023,1024,1554,1033,1026,1027,1028,1037],[1030,1031,992,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,1007,1008,1009,1010,1011,1012,1013,1014,1558,1558,1017,1018,1019,1020,1021,1022,1023,1024,1558,1025,1026,1027,1028,1029],1557]]}};
const y26Legacy = {"indigo":[{"base":"#ffffff","sidebar":"#f6f5fa","list":"#ffffff","reader":"#f6f5fa","readRow":"#ffffff","unreadRow":"#efedf8","hoverRow":"#f7f5fb","selectedRow":"#55558d","selectedHover":"#55558d","field":"#ffffff","primaryText":"#252330","secondaryText":"#615d70","sidebarText":"#252330","sidebarMuted":"#615d70","sidebarSelected":"#e5e5f2","sidebarSelectedText":"#252330","selectedText":"#ffffff","selectedSecondary":"#d5d2e8","divider":"#e1dfe7","sidebarDivider":"#e1dfe7","controlBorder":"#8D8A98","action":"#55558d","actionText":"#ffffff","textAccent":"#55558d","indicator":"#55558d","focusMain":"#55558d","focusRail":"#55558d","focusSelected":"#e4e0f4","sidebarSelectedSecondary":"#615d70","actionBorderMain":"#55558d","actionBorderRail":"#55558d"},{"base":"#15141a","sidebar":"#19181f","list":"#15141a","reader":"#19181f","readRow":"#100f14","unreadRow":"#25232c","hoverRow":"#1d1b24","selectedRow":"#55558d","selectedHover":"#55558d","field":"#15141a","primaryText":"#eceaf2","secondaryText":"#a29fad","sidebarText":"#eceaf2","sidebarMuted":"#a29fad","sidebarSelected":"#303047","sidebarSelectedText":"#eceaf2","selectedText":"#ffffff","selectedSecondary":"#d5d2e8","divider":"#35323e","sidebarDivider":"#35323e","controlBorder":"#686672","action":"#55558d","actionText":"#ffffff","textAccent":"#9696d0","indicator":"#9696d0","focusMain":"#9696d0","focusRail":"#9696d0","focusSelected":"#e4e0f4","sidebarSelectedSecondary":"#a29fad","actionBorderMain":"#55558d","actionBorderRail":"#55558d"}],"lavender":[{"base":"#ffffff","sidebar":"#f6f5fa","list":"#ffffff","reader":"#f6f5fa","readRow":"#ffffff","unreadRow":"#efedf8","hoverRow":"#f7f5fb","selectedRow":"#605a75","selectedHover":"#605a75","field":"#ffffff","primaryText":"#252330","secondaryText":"#615d70","sidebarText":"#252330","sidebarMuted":"#615d70","sidebarSelected":"#e5e5f2","sidebarSelectedText":"#252330","selectedText":"#ffffff","selectedSecondary":"#d9d6eb","divider":"#e1dfe7","sidebarDivider":"#e1dfe7","controlBorder":"#8D8A98","action":"#605a75","actionText":"#ffffff","textAccent":"#605a75","indicator":"#605a75","focusMain":"#605a75","focusRail":"#605a75","focusSelected":"#e4e0f4","sidebarSelectedSecondary":"#615d70","actionBorderMain":"#605a75","actionBorderRail":"#605a75"},{"base":"#15141a","sidebar":"#19181f","list":"#15141a","reader":"#19181f","readRow":"#100f14","unreadRow":"#25232c","hoverRow":"#1d1b24","selectedRow":"#605a75","selectedHover":"#605a75","field":"#15141a","primaryText":"#eceaf2","secondaryText":"#a29fad","sidebarText":"#eceaf2","sidebarMuted":"#a29fad","sidebarSelected":"#303047","sidebarSelectedText":"#eceaf2","selectedText":"#ffffff","selectedSecondary":"#d9d6eb","divider":"#35323e","sidebarDivider":"#35323e","controlBorder":"#686672","action":"#605a75","actionText":"#ffffff","textAccent":"#a49ab9","indicator":"#a49ab9","focusMain":"#a49ab9","focusRail":"#a49ab9","focusSelected":"#e4e0f4","sidebarSelectedSecondary":"#a29fad","actionBorderMain":"#605a75","actionBorderRail":"#605a75"}]};
// The approved addition has independent mode/role groups; these aliases never rewrite stored HEX.
const y26ExtraSlots={"Unread":["unreadRow"],"Hover":["hoverRow"],"SecondaryText":["secondaryText"],"SelectedText":["selectedText","selectedSecondary"],"FolderText":["sidebarSelectedText","sidebarSelectedSecondary"],"ActionText":["actionText"],"SidebarDivider":["sidebarDivider"],"Field":["field"],"ControlBorder":["controlBorder"],"SidebarFocus":["focusRail"]};
const y26ExtraDefaultRoles=Object.values(y26ExtraSlots).flat();
// Exact current native role values for Customize v1. They are not catalogue representatives.
const y26ExtraPresetDefaults={"dark:apple":"282B31 34383F B6BCC6 FFFFFF E3EEFF EEF3FF EEF3FF F0F2F6 3D414B 292C32 808796 83B5FA","dark:atelier":"302720 3A3028 CDBFB0 FFF6E8 F1DDC8 F9F0DE F9F0DE 282017 4D3D31 332923 987F6A F1C398","dark:bordeaux":"302626 3C2D2D D9BDBB FFF2F0 F1D4D1 FFF3F0 FFF3F0 3B1D1D 4D383A 332829 AA8987 E6BEB7","dark:clay-studio":"3C3028 49372F DDC5B5 FFF3E8 F1DBCE FFF3E8 FFF3E8 45251A 644E40 42332A A78977 F9C8AC","dark:emclient":"121312 3D3D3D BDBDBD FFFFFF FFFFFF FFFFFF FFFFFF 21190F 444952 2D3035 858D99 8BBFFC","dark:evergreen":"2A382D 34453A BBCBBC F1F8EF D3E7D2 F1F8EF F1F8EF 203B29 415344 29372E 829A85 A9DBB4","dark:fastmail":"24282C 2E3236 A0A5AA E0E3E6 B6BBC0 EFF2F4 EFF2F4 172C40 373C41 1B1E20 646D75 5683A3","dark:gmail":"2C2C2C 333333 B7B7B7 FFFFFF E9E9E9 F5F5F5 F5F5F5 252525 343434 474747 969696 8AB9F0","dark:graphite-silk":"333336 3E3E42 C3C5CA F8F9FA DDE0E3 F7F8F9 F7F8F9 25282D 505156 393A3D 999DA4 DCE0E6","dark:indigo":"25232C 1D1B24 A29FAD FFFFFF D5D2E8 ECEAF2 A29FAD FFFFFF 2E2C36 15141A 686672 9696D0","dark:infomaniak":"252529 303034 C1C3CA F1F2F5 DDE0ED F1F2F5 F1F2F5 FFFFFF 393B3F 323232 858992 F19ABE","dark:lavender":"25232C 1D1B24 A29FAD FFFFFF D9D6EB ECEAF2 A29FAD FFFFFF 2E2C36 15141A 686672 A49AB9","dark:marina":"1C393A 255153 B7D4D1 F3FCF9 D7F0EA F2FBF8 F2FBF8 133A37 3C6464 214244 83AAA4 ACE6D5","dark:nocturne":"242944 303651 B9BED6 F7F5FF D9D7F1 F7F5FF F7F5FF 25213B 414868 282C45 8589AD C3B6FF","dark:nordic-mist":"28363D 36454D B7C7CF F1F8FA D1E3EA F1F8FA F1F8FA 18323E 465861 2D3A41 8299A6 9BD3E4","dark:obsidian-gold":"22221E 30302A C1BDB0 F8F1E0 E2D4B6 F7F1DF F7F1DF 2C2519 36342D 242420 8C8573 E8C77A","dark:outlook":"292929 0D3C5B BFC0C3 F2F7FF C4DCF1 F0F0F0 E2E2E2 FFFFFF 353535 292929 818181 469EF4","dark:proton":"1D1C24 282732 B2AFBE FFFFFF F5F2FF F5F3FA F5F3FA FFFFFF 312F36 2A2733 777385 A89AFB","dark:rosewood":"362932 43343F CEBEC8 FCF1F7 E6D1DD FCF1F7 FCF1F7 372330 523C49 3C2D38 9D8192 ECC0D8","dark:spark":"30343A 202225 B9C2CE F3F9FF D5E8F9 F4F8FD F4F8FD FFFFFF 40454C 2B3037 84909E 91C5F4","dark:tuta":"2F2528 3A2E32 CDBFC3 F8EEF1 E6CFD5 F8EEF1 F8EEF1 FFDADA 49363D 302629 987B84 ECA9B5","dark:yahoo":"29282B 322C3B C2BACA F8F1FF E5D6F7 F2EBFC F2EBFC 141414 41384B 2A2730 8A799C C7A8FF","dark:zoho":"2A2C2F 2D2F33 BDCADE F3F7FF D2E0F8 F5F8FF F5F8FF FFFFFF 33343A 303236 7A8FA9 9BC0FF","light:apple":"F7F8FA EEF2F6 555C68 FFFFFF F4F8FF 233B5A 233B5A 27303B CFD4DB FFFFFF 78818F 1769C3","light:atelier":"FFFFFC EEE5D9 65574C 392B22 5D4A39 FFF8EE FFF8EE FFFFFF 6D5B4B FFFFFC 8C7965 EAC59D","light:bordeaux":"FFFDFC F0E5E3 6A514B 4D292A 67403C FFF4F1 FFF4F1 FFFFFF 654B4E FFFDFC 997C7A E5BCB9","light:clay-studio":"FFF8F3 EEE2D8 67493B 452B20 55382A 42291F 42291F FFFFFF D3BFAF FFFAF6 9C705E 914429","light:emclient":"F7F3ED E8F0F8 6B6B6B 282828 465468 282828 282828 161616 D6DBE2 FFFFFF 798597 2861AB","light:evergreen":"FCFEFB E8EEE4 556658 273D2C 45604A F2F7EE F2F7EE FFFFFF 4B604D FFFFFD 768B78 ACD4B5","light:fastmail":"F6F9FC F4F5F5 58636B 202428 58636B 27313C 27313C FFFFFF D6D8DA FFFFFF 898D90 4A88B9","light:gmail":"FFFFFF EAF0F7 515E6F 20354C 42566D 20354C 20354C 18334C D8E0EB EAEFF6 738296 2D67B2","light:graphite-silk":"FFFFFF E7E9EB 5A6067 2C3239 495058 FFFFFF FFFFFF FFFFFF 60666E FFFFFF 7C848D D5DCE4","light:indigo":"EFEDF8 F7F5FB 615D70 FFFFFF D5D2E8 252330 615D70 FFFFFF E2DFEA FFFFFF 8D8A98 55558D","light:infomaniak":"F8F9FB EDF0F5 575F6D 262A34 4D5D73 F1F2F5 F1F2F5 FFFFFF 3F4655 F6F6F5 7A8394 F19ABE","light:lavender":"EFEDF8 F7F5FB 615D70 FFFFFF D9D6EB 252330 615D70 FFFFFF E2DFEA FFFFFF 8D8A98 605A75","light:marina":"FFFFFF E1EEEE 50666A 214248 3E5B62 F1FAFA F1FAFA FFFFFF 3E5C60 FFFFFF 758C90 95D4D6","light:nocturne":"FFFFFF E8E7F3 565871 343450 515478 FBF9FF FBF9FF FFFFFF 454B6E FFFFFF 7C809D A9A5F4","light:nordic-mist":"FFFFFF E7EEF2 50636E 203945 425964 243C49 243C49 FFFFFF D0DBDF FFFFFF 718794 3C718B","light:obsidian-gold":"FFFFFF EDEBE4 5E5A51 392E1D 594C34 F9F2E2 F9F2E2 2C2519 49473D FFFFFF 817C6C E8C77A","light:outlook":"FFFFFF EDF3FC 526171 20364D 43576D 26323F 26323F FFFFFF D5DCE5 FFFFFF 768397 106CB9","light:proton":"FFFFFF EBE6F5 565A6A FFFFFF F5F2FF FFFFFF FFFFFF FFFFFF 504461 F6F4F3 767A8C CFBFFF","light:rosewood":"FFFFFF F1E5E9 685661 492D40 654758 FFF4FA FFF4FA FFFFFF 685260 FFFFFF 967E8C E9B0CE","light:spark":"F4F8FC F4F6F7 56616F 173D65 385971 FFFFFF FFFFFF FFFFFF 41464E FFFFFF 738398 93C5FF","light:tuta":"FBF7F4 F3EBE7 625453 632E38 67434A 632E38 632E38 733337 E8DEDA FFFFFF 927D79 8B4250","light:yahoo":"FFFFFF EBE8F2 5B5668 452A70 5B437D 472C74 472C74 FFFFFF D9D7E0 FFFFFF 827890 7926C7","light:zoho":"F1F5FB F7F7F7 536174 263B60 455A79 F1F6FF F1F6FF FFFFFF 3C4961 FFFFFF 7787A1 92B7FF","light:sunlit-yellow":"FFFFFF F0EEE6 625D4F 30291C 5C502E 30291C 30291C 30291C E1DFD5 FFFFFF 837B67 80640D","dark:sunlit-yellow":"242424 303030 C6C3B7 FFF4CE E6D5A2 F7E9AE F7E9AE 30291C 363636 242424 858176 E8BD35","light:catppuccin-latte":"E6E9EF DCE0E8 5C5F77 4C4F69 51546D 4C4F69 555871 EFF1F5 CCD0DA EFF1F5 7C7F93 8839EF","dark:catppuccin-frappe":"3A3E51 414559 B5BFE2 C6D0F5 C3CDF1 C6D0F5 B5BFE2 232634 414559 292C3C 838BA7 BABBF1","dark:catppuccin-macchiato":"2F3247 363A4F A5ADCB CAD3F5 B8C0E0 CAD3F5 A5ADCB 181926 363A4F 1E2030 8087A2 B7BDF8","dark:catppuccin-mocha":"292A3B 313244 A6ADC8 CDD6F4 BAC2DE CDD6F4 A6ADC8 11111B 313244 181825 7F849C B4BEFE","light:rose-pine-dawn":"F4EDE8 E8E2DD 65617F 464261 555170 464261 605C7A FAF4ED DFDAD9 FFFAF3 797593 907AA9","dark:rose-pine":"26233A 302D44 9894B1 E0DEF4 B4B1CB E0DEF4 ACA9C4 191724 26233A 1F1D2E 6E6A86 C4A7E7","dark:rose-pine-moon":"302D47 393552 A4A0BC E0DEF4 BCB9D3 E0DEF4 B4B1CB 232136 44415A 2A273F 908CAA C4A7E7"};
// Approved proposal SHA-256: a8742514c7f32f88ec55a74d631d353c5198157ffa5784a9712aac3a6984e654.
const y26ExtraCatalogue={
  "dark:ActionText":{"#000000":"","#133A37":"Marina","#142034":"Harbor Blue | outlook","#161616":"","#172C40":"Quiet Slate | fastmail","#18323E":"Nordic Mist","#203B29":"Evergreen","#21190F":"Blue & Amber | emclient","#25213B":"Nocturne","#252525":"Cloudline | gmail","#25282D":"Graphite Silk","#282017":"Atelier","#2C2519":"Obsidian Gold","#372330":"Rosewood","#3B1D1D":"Bordeaux","#45251A":"Clay Studio","#F0F2F6":"Silver Mist | apple","#FFFFFF":"Carbon Violet | Charcoal Rail | Modernbird Classic · indigo | Modernbird Classic · lavender | Navy Contrast | Raspberry Slate | Vivid Violet | Warm Rose | infomaniak | proton | spark | tuta | yahoo | zoho"},
  "dark:ControlBorder":{"#2E2C36":"Modernbird Classic · indigo | Modernbird Classic · lavender","#777385":"Carbon Violet | proton","#777777":"","#7A8FA9":"#7A90AA | Navy Contrast | Washed Sapphire | zoho","#808796":"Silver Mist | apple","#81808E":"","#818181":"Harbor Blue | outlook","#828E9C":"#84909E | #858D99 | Blue & Amber | Charcoal Rail | Mellow Rain Blue | Quiet Slate | Soft Steel Blue | emclient | fastmail | spark","#8294BF":"","#8299A6":"Nordic Mist","#829A85":"Evergreen","#83A388":"","#83AAA4":"#7EAAA2 | Marina | Washed Teal","#858992":"Raspberry Slate | infomaniak","#8589AD":"Nocturne","#8A799C":"Vivid Violet | yahoo","#8A8A8A":"Cloudline | gmail","#8C8573":"Obsidian Gold","#96999C":"","#96A678":"","#987B84":"Warm Rose | tuta","#987F6A":"Atelier","#999DA4":"Graphite Silk","#9D8192":"Rosewood","#A08A6E":"","#A1846D":"","#A28CAD":"","#A78977":"Clay Studio","#AA8987":"Bordeaux","#AE8BA4":"","#B08B77":"","#B18B8B":"","#B19D6A":""},
  "dark:Field":{"#101010":"","#15141A":"#18171D | Blackened Indigo Slate | Modernbird Classic · indigo | Modernbird Classic · lavender","#15213E":"","#19283B":"","#1C1B23":"Carbon Violet | proton","#1F3C3E":"","#214244":"Marina","#22382A":"","#242420":"Obsidian Gold","#252F40":"Navy Contrast | zoho","#282C45":"Nocturne","#28391A":"","#292C32":"#2D3035 | Blue & Amber | Dusky Marine Blue | Silver Mist | apple | emclient","#29372E":"Evergreen","#2A2730":"Vivid Violet | yahoo","#2B3037":"#2D333A | Charcoal Rail | Dusky Blue Steel | Quiet Slate | fastmail | spark","#2D2018":"","#2D3A41":"Nordic Mist","#30223A":"","#302419":"","#302629":"Warm Rose | tuta","#303030":"#323232 | Deep Pewter | Harbor Blue | Raspberry Slate | infomaniak | outlook","#33250C":"","#332923":"Atelier","#353535":"#353638 | Cloudline | Midnight Stone | gmail","#392638":"","#393A3D":"Graphite Silk","#3C2D38":"Rosewood","#452325":"","#452929":"Bordeaux","#4A2D22":"","#4A3228":"Clay Studio"},
  "dark:FolderText":{"#000000":"","#A29FAD":"Modernbird Classic · indigo | Modernbird Classic · lavender","#ECEAF2":"Modernbird Classic · indigo | Modernbird Classic · lavender","#ECF4FF":"#EEF3FF | Frosted Steel Blue | Harbor Blue | Silver Mist | apple | outlook","#F1F8EF":"#F5FBF5 | Evergreen | Frosted Mint","#F1F8FA":"Nordic Mist","#F2EBFC":"Vivid Violet | yahoo","#F2FBF8":"#F3FAF8 | Iced Mint Grey | Marina","#F3F6FA":"#F4F8FD | #F5F7FA | #F7FAFF | Blue & Amber | Charcoal Rail | Iced Steel Blue | Pearled Ash | Pearled Denim | Quiet Slate | emclient | fastmail | spark","#F5F3FA":"#F7F5FF | Carbon Violet | Frosted Periwinkle | Nocturne | proton","#F5F8FF":"#F4F7FF | Milky Cobalt | Navy Contrast | zoho","#F7F1DF":"#F9F0DE | Atelier | Obsidian Gold | Pearled Oat Cream","#F7F8F9":"#F1F2F5 | #F5F5F5 | #F8F8F9 | Cloudline | Frosted Stone | Graphite Silk | Iced Pewter | Raspberry Slate | Snowy Charcoal | gmail | infomaniak","#F8EEF1":"Warm Rose | tuta","#F8F0FB":"","#F9FCEF":"","#FBF3E6":"#FFF5E9 | Iced Taupe","#FCF1F7":"#FFF1F9 | Iced Plum Grey | Rosewood","#FFF3E8":"#FFF5EC | Clay Studio | Frosted Sand","#FFF3F0":"#FFF3F1 | Bordeaux | Milky Rose Pink","#FFF7DF":"","#FFFFFF":""},
  "dark:Hover":{"#040404":"","#091C1D":"","#0E0E13":"","#101320":"","#11170A":"","#120C09":"","#131820":"","#141414":"","#141A15":"","#171D21":"","#181A1D":"","#1A140D":"","#1A1420":"","#1A1718":"","#1D1D1D":"#202020 | Dark Flint","#1F1111":"","#1F131B":"","#1F171C":"","#202D53":"","#25354A":"","#255153":"#295253 | Marina | Muted Blue Spruce","#271C18":"","#282732":"Carbon Violet | proton","#291811":"","#2C2937":"Modernbird Classic · indigo | Modernbird Classic · lavender","#2D394D":"Navy Contrast | zoho","#30302A":"Obsidian Gold","#303030":"#343434 | Cloudline | Harbor Blue | Shadow Smoke | gmail | outlook","#303034":"Raspberry Slate | infomaniak","#303651":"Nocturne","#304B36":"","#322C3B":"Vivid Violet | yahoo","#323840":"#343B44 | Charcoal Rail | Nightshade Denim | Quiet Slate | fastmail | spark","#34383F":"#363A41 | Blue & Amber | Silver Mist | Smoky Marine Blue | apple | emclient","#34453A":"Evergreen","#36454D":"Nordic Mist","#39491F":"","#3A291D":"","#3A2E32":"Warm Rose | tuta","#3A3028":"Atelier","#3E3E42":"Graphite Silk","#414243":"","#423052":"","#43343F":"Rosewood","#443322":"","#4C3447":"","#4E3506":"","#542F2F":"Bordeaux","#55292C":"","#57382B":"Clay Studio","#613B29":""},
  "dark:SecondaryText":{"#000000":"","#A29FAD":"Modernbird Classic · indigo | Modernbird Classic · lavender","#B2AFBE":"Carbon Violet | proton","#B5C1DF":"","#B6BCC6":"Silver Mist | apple","#B7B7B7":"#BABABA | Cloudline | Faded Grey | gmail","#B7C7CF":"Nordic Mist","#B7D4D1":"#B4D0CB | Dusty Eucalyptus Mist | Marina","#B9BED6":"Nocturne","#B9C2CE":"#BAC4CE | #BEC5CF | Blue & Amber | Charcoal Rail | Faded Denim | Quiet Slate | Soft Cobalt | emclient | fastmail | spark","#BBCBBC":"Evergreen","#BDCADE":"#B9C6D7 | Navy Contrast | Pale Denim | zoho","#BED2BF":"","#C1BDB0":"Obsidian Gold","#C2BACA":"Vivid Violet | yahoo","#C3C5CA":"#BFC0C3 | #C1C3CA | Faded Stone | Graphite Silk | Harbor Blue | Pearl Slate Grey | Raspberry Slate | infomaniak | outlook","#C6C7C8":"","#C9D2B5":"","#CCBBD6":"","#CDBFB0":"Atelier","#CDBFC3":"Warm Rose | tuta","#CEBEC8":"Rosewood","#D5BDCE":"","#D5C6B2":"","#D6C8AA":"","#D7C2AE":"","#D9BDBB":"#DDC1C0 | Bordeaux | Mist Coral Clay","#DDC5B5":"#DEC5B4 | Clay Studio | Mist Camel","#E9E9E9":"","#EBF7F5":"","#ECEDF4":"","#F2F0E9":"","#F5EAF0":"","#F8EDE4":"","#FBECEB":"","#FFFFFF":""},
  "dark:SelectedText":{"#000000":"","#C4DCF1":"Harbor Blue | outlook","#D1E3EA":"Nordic Mist","#D2CFE5":"#CFCADD | Dusty Heather Violet | Modernbird Classic · indigo | Modernbird Classic · lavender","#D2E0F8":"#D4E0F9 | Misty Steel Blue | Navy Contrast | zoho","#D3E7D2":"#D5EBD8 | Evergreen | Misty Seafoam","#D5E8F9":"#D6E5F5 | Blue & Amber | Charcoal Rail | Silken Rain Blue | emclient | spark","#D6DFE9":"#D2DFED | Pearled Sapphire | Quiet Slate | fastmail","#D7D7D7":"","#D7F0EA":"#D8ECE8 | Marina | Pale Mint Leaf","#D9D7F1":"Nocturne","#DDE0E3":"#DDE0E1 | Graphite Silk | Powdered Flint","#DDE0ED":"Raspberry Slate | infomaniak","#E2D4B6":"Obsidian Gold","#E3EEFF":"Silver Mist | apple","#E4EDCF":"","#E5D6F7":"Vivid Violet | yahoo","#E6CFD5":"Warm Rose | tuta","#E6D1DD":"#E9D3E2 | Airy Orchid | Rosewood","#E8D6EF":"","#E9E9E9":"Cloudline | gmail","#EBDDC6":"","#EFE0B9":"","#F1D4D1":"#F1D5D3 | Bordeaux | Iced Salmon","#F1DBCE":"#F3DBCA | Clay Studio | Iced Oat","#F1DDC8":"#EBD8C3 | Atelier | Iced Tan","#F1F2F5":"#F5F7FA | Pearled Ash | Quiet Slate | Raspberry Slate | fastmail | infomaniak","#F1F8EF":"Evergreen","#F1F8FA":"Nordic Mist","#F3F7FF":"#F2F7FF | #F5F7FF | Frosted Blue Steel | Frosted Marine Blue | Harbor Blue | Navy Contrast | outlook | zoho","#F3FCF9":"#F5FCFA | #F6FBF7 | Marina | Opal Celadon | Snowy Mint Leaf","#F4F8FD":"#F3F9FF | #F5F8FC | Blue & Amber | Charcoal Rail | Opal Cobalt | Porcelain Flint | emclient | spark","#F7F5FF":"#F5F2FA | Iced Lavender | Nocturne","#F8F1E0":"Obsidian Gold","#F8F1FF":"#F5F2FF | #FBF4FE | Carbon Violet | Porcelain Iris | Snowy Indigo | Vivid Violet | proton | yahoo","#F8F9FA":"#F9F9FA | #FFFFFF | Carbon Violet | Cloudline | Graphite Silk | Modernbird Classic · indigo | Modernbird Classic · lavender | Porcelain Stone | Silver Mist | White | apple | gmail | proton","#F9FCEF":"","#FCF1F7":"#F8EEF1 | #FFF3F9 | Frosted Berry Mauve | Pale Rose Pink | Rosewood | Warm Rose | tuta","#FFF2F0":"#FFF4F3 | Bordeaux | Frosted Rose Quartz","#FFF3E8":"#FFF6ED | Clay Studio | Milky Beige","#FFF6DC":"","#FFF6E8":"#FDF4E8 | #FFF6E9 | Atelier | Frosted Oat Cream | Opal Almond Cream"},
  "dark:SidebarDivider":{"#292929":"","#2E2C36":"Modernbird Classic · indigo | Modernbird Classic · lavender","#303030":"","#315254":"","#34323E":"Carbon Violet | proton","#343434":"#353535 | #383838 | Carbon Grey | Cloudline | Harbor Blue | Slate Charcoal | gmail | outlook","#34394E":"","#344053":"","#35463A":"","#354774":"","#36342D":"#36362E | Dark Olive Grey | Obsidian Gold","#373D45":"","#38472B":"","#393B3F":"Raspberry Slate | infomaniak","#3B4D62":"","#3C6464":"#396464 | Marina | Weathered Ocean Teal","#3D414B":"Silver Mist | apple","#3D4B54":"","#3E3235":"","#3F4E66":"Navy Contrast | zoho","#3F5D46":"","#40352B":"","#412D21":"","#41384B":"Vivid Violet | yahoo","#414868":"Nocturne","#415344":"Evergreen","#424851":"#40454C | #444952 | Blue & Amber | Charcoal Rail | Earthy Cobalt | Muted Blue Steel | Quiet Slate | emclient | fastmail | spark","#43331A":"","#444447":"","#463452":"","#465861":"Nordic Mist","#49363D":"#47343F | Mulberry Grey | Warm Rose | tuta","#4D3D31":"Atelier","#4D6133":"","#505156":"Graphite Silk","#523C49":"Rosewood","#535456":"","#542F2F":"","#573C63":"","#5B452D":"","#5D4032":"","#62455A":"","#6A3637":"#6F383A | Bordeaux | Smoked Brick","#76551C":"","#794B36":"#7C503D | Clay Studio | Muted Coffee","#815A45":""},
  "dark:SidebarFocus":{"#5A96D5":"","#5BB8DF":"","#5D5D5D":"","#5E5E5E":"","#64C9AC":"","#656565":"","#65E0E8":"","#67DB71":"","#68C89B":"","#6B6B6B":"#676767 | Dusk Charcoal","#70C8D0":"","#727272":"","#737373":"","#75A5D6":"","#797979":"","#7A7A7A":"","#7F7F7F":"","#818181":"","#819A83":"","#838383":"","#85B9F2":"#83B5FA | #83B8FF | #8AB9F0 | Bright Sky Blue | Cloudline | Harbor Blue | Mist Cobalt | Silver Mist | Summer Sky | apple | gmail | outlook","#888888":"","#89C86C":"","#8B8B8B":"","#8BBFFC":"Blue & Amber | emclient","#91B8D8":"","#91C5F4":"#94C4F1 | Charcoal Rail | Dusty Slate Blue | Quiet Slate | fastmail | spark","#9696D0":"Modernbird Classic · indigo","#96989C":"","#999999":"","#9BC0FF":"Navy Contrast | zoho","#9BD3E4":"Nordic Mist","#A49AB9":"Modernbird Classic · lavender","#A7B1FF":"","#A89AFB":"Carbon Violet | proton","#A9DBB4":"Evergreen","#ACE6D5":"#B0E8DA | Marina | Mint Foam","#AD56F4":"","#B47D78":"","#B58EA7":"","#B6A2F2":"","#B7A17C":"","#B9C0D2":"","#BC907B":"","#BCD1B8":"","#BCE5F0":"","#C3B6FF":"Nocturne","#C3DF70":"","#C6B35B":"","#C7A8FF":"Vivid Violet | yahoo","#CC5D86":"","#CE6F31":"","#CF9FCB":"","#D3A0E8":"","#D4D06C":"","#DCE0E6":"#DADCE0 | Graphite Silk | Misty Ash","#DFA878":"","#E2C1D4":"","#E3F15F":"","#E88BAA":"","#E8C77A":"Obsidian Gold","#E8D6B2":"","#E99BCF":"","#E9B5AD":"","#EAB9F2":"","#ECA9B5":"Warm Rose | tuta","#ECC0D8":"Rosewood","#ECF1F6":"","#EDC1A8":"","#EDF1FF":"","#EDF7ED":"","#EDF9F6":"","#F078CF":"","#F0C05D":"","#F0D38B":"","#F0F0F1":"","#F19ABE":"Raspberry Slate | infomaniak","#F1C398":"Atelier","#F28B98":"","#F29A66":"","#F2C0BB":"Bordeaux","#F4F7EA":"","#F58ABB":"","#F5EDF9":"","#F6EFE6":"","#F9C8AC":"#F8C3A4 | Clay Studio | Fresh Peach","#F9EBDF":"","#F9EEF5":"","#FBF2D9":"","#FDECEB":"","#FFB33F":"","#FFF3E7":""},
  "dark:Unread":{"#050505":"","#0A1E1F":"","#100F14":"","#111423":"","#12190B":"","#130D09":"","#141A23":"","#151D17":"","#161616":"#131313 | Blackened Smoke","#172243":"","#191F24":"","#1A1C1F":"","#1C150E":"","#1C393A":"#1D3C3F | Deep Sea Green | Marina","#1D1523":"","#1D191A":"","#1D1C24":"Carbon Violet | proton","#202020":"#1F1F1F | Cloudline | Shadow Graphite | gmail","#21141D":"","#21191E":"","#221212":"","#22221E":"Obsidian Gold","#222C3D":"#1C2A3C | Dusky Denim | Navy Contrast | zoho","#242944":"Nocturne","#243B2A":"","#25232C":"#22212B | #25222B | Midnight Blue Grey | Midnight Orchid Violet | Modernbird Classic · indigo | Modernbird Classic · lavender | Vivid Violet | yahoo","#252529":"Raspberry Slate | infomaniak","#261A13":"","#282B31":"#2A2D33 | Blue & Amber | Dusky Cobalt | Silver Mist | apple | emclient","#282D33":"#2A3037 | Charcoal Rail | Dark Blue Steel | Quiet Slate | fastmail | spark","#28363D":"Nordic Mist","#293718":"","#2A1E1A":"","#2A382D":"Evergreen","#2B2B2B":"Harbor Blue | outlook","#2C1A12":"","#2F2528":"Warm Rose | tuta","#302720":"Atelier","#332719":"","#333336":"Graphite Silk","#35243E":"","#362932":"Rosewood","#363636":"","#382632":"","#38280D":"","#3E2222":"Bordeaux","#412022":"","#432D24":"Clay Studio","#492A1E":""},
  "light:ActionText":{"#000000":"","#161616":"Blue & Amber | emclient","#18334C":"Cloudline | gmail","#202237":"Carbon Violet | proton","#27303B":"Silver Mist | apple","#2C2519":"Obsidian Gold","#632E38":"Warm Rose | tuta","#FFFFFF":"Atelier | Bordeaux | Charcoal Rail | Clay Studio | Evergreen | Graphite Silk | Harbor Blue | Marina | Modernbird Classic · indigo | Modernbird Classic · lavender | Navy Contrast | Nocturne | Nordic Mist | Quiet Slate | Raspberry Slate | Rosewood | Vivid Violet | fastmail | infomaniak | outlook | spark | yahoo | zoho"},
  "light:ControlBorder":{"#668B82":"","#6D8F77":"","#6E737A":"","#6F858B":"Quiet Slate | fastmail","#718794":"Nordic Mist","#7285A9":"","#758C90":"Marina","#767A8C":"Carbon Violet | proton","#768397":"#738296 | #738398 | #798597 | Blue & Amber | Charcoal Rail | Cloudline | Dusty Cobalt | Harbor Blue | Mellow Ocean Blue | Soft Slate Blue | emclient | gmail | outlook | spark","#768B78":"Evergreen","#777777":"","#7787A1":"Navy Contrast | zoho","#77889A":"","#78818F":"#7A8394 | Raspberry Slate | Silver Mist | Soft Ocean Blue | apple | infomaniak","#7B8A5B":"","#7C809D":"Nocturne","#7C848D":"Graphite Silk","#817C6C":"Obsidian Gold","#818191":"","#827890":"Vivid Violet | yahoo","#8C7965":"Atelier","#927D79":"Warm Rose | tuta","#967DA4":"","#967E8C":"Rosewood","#98756E":"Bordeaux","#9A7685":"","#9A876A":"","#9C705E":"#9C705C | Clay Studio | Washed Cinnamon","#9C826B":"","#9C8354":"","#9D7881":"","#E2DFEA":"Modernbird Classic · indigo | Modernbird Classic · lavender"},
  "light:Field":{"#E6EDF4":"","#F1F1F1":"","#F5FCFA":"","#FFF7F9":"","#FFFAF6":"#FFFBF7 | #FFFCF7 | Clay Studio | Milky Ivory | Porcelain Silver","#FFFCF2":"","#FFFFFC":"#FFFFFB | Atelier | Frosted Ash","#FFFFFD":"#FFFDFB | #FFFFFE | #FFFFFF | Blue & Amber | Bordeaux | Carbon Violet | Charcoal Rail | Cloudline | Evergreen | Frosted Grey | Graphite Silk | Harbor Blue | Iced Graphite | Marina | Modernbird Classic · indigo | Modernbird Classic · lavender | Navy Contrast | Nocturne | Nordic Mist | Obsidian Gold | Quiet Slate | Raspberry Slate | Rosewood | Silver Mist | Vivid Violet | Warm Rose | White | apple | emclient | fastmail | gmail | infomaniak | outlook | proton | spark | tuta | yahoo | zoho"},
  "light:FolderText":{"#000000":"","#173B35":"","#20364D":"#20354C | #243548 | #25384D | Blue & Amber | Cloudline | Dusky Rain Blue | Harbor Blue | Midnight Ocean Blue | Nightshade Sapphire | emclient | gmail | outlook","#22262B":"","#233B5A":"Silver Mist | apple","#243C49":"Nordic Mist","#252330":"Modernbird Classic · indigo | Modernbird Classic · lavender","#263F43":"Quiet Slate | fastmail","#2B3C21":"","#3B2B13":"","#3B2F20":"","#412950":"","#42291F":"#42281E | Clay Studio | Dusk Coffee Bark","#462536":"","#472C74":"Vivid Violet | yahoo","#615D70":"Modernbird Classic · indigo | Modernbird Classic · lavender","#632E38":"Warm Rose | tuta","#F1F2F5":"Raspberry Slate | infomaniak","#F1F6FF":"#F7FAFF | Navy Contrast | Pearled Denim | zoho","#F1FAFA":"Marina","#F2F7EE":"#F6FBF6 | Evergreen | Frosted Mint Leaf","#F9F2E2":"Obsidian Gold","#FBF9FF":"Nocturne","#FFF4F1":"Bordeaux","#FFF4FA":"#FFF4F6 | Frosted Blush | Rosewood","#FFF8EE":"#FFF6E8 | Atelier | Pearled Almond Cream","#FFFFFF":"Carbon Violet | Charcoal Rail | Graphite Silk | proton | spark"},
  "light:Hover":{"#D0DCE9":"","#D5EFE9":"","#D8E5E6":"Quiet Slate | fastmail","#D9DADB":"","#DCE5C4":"","#DCEFE1":"","#E1E8F8":"","#E1EEEE":"Marina","#E2EAF5":"#E8EFF9 | Cloudline | Navy Contrast | Powdered Denim | gmail | zoho","#E5D6C6":"","#E6E8F0":"Carbon Violet | proton","#E7E9EB":"#EDEDED | Graphite Silk | Iced Grey","#E7EEF2":"Nordic Mist","#E8E4F5":"Modernbird Classic · indigo | Modernbird Classic · lavender","#E8E7F3":"#EBE8F2 | Frosted Iris | Nocturne | Vivid Violet | yahoo","#E8EEE4":"Evergreen","#E8F0F8":"#EDF4FA | Blue & Amber | Charcoal Rail | Harbor Blue | Iced Aqua | emclient | outlook | spark","#EBDBBD":"","#EDEBE4":"Obsidian Gold","#EDF0F5":"#EEF2F6 | Opal Charcoal | Raspberry Slate | Silver Mist | apple | infomaniak","#EED1BD":"","#EEDADD":"","#EEE5D9":"Atelier","#EFD9CA":"Clay Studio","#EFE3F5":"","#F1D593":"","#F1E5E9":"Rosewood","#F3D2DD":"","#F3DDD7":"Bordeaux","#F3EBE7":"Warm Rose | tuta","#F4F5F7":"#F4F7F7 | Pearled Graphite","#F4FCFB":"","#FDFAFF":"","#FDFCF8":"","#FFF2F6":"","#FFF7F1":"","#FFFFFF":""},
  "light:SecondaryText":{"#000000":"","#161616":"","#203D3A":"","#233B40":"","#252331":"","#253041":"","#26353F":"","#263753":"","#26392C":"","#292824":"","#292D32":"","#303B22":"","#332B2A":"","#382B41":"","#392C36":"","#3A3026":"","#402927":"","#42291F":"","#476661":"","#4D6651":"","#50545A":"","#50617D":"","#50636E":"Nordic Mist","#50666A":"#51656A | Marina | Quiet Slate | Smoked Ocean Teal | fastmail","#515E6F":"#536174 | Cloudline | Muted Storm Blue | Navy Contrast | gmail | zoho","#526171":"#4E6071 | Earthy Slate Blue | Harbor Blue | outlook","#555C68":"#575F6D | Muted Fjord Blue | Raspberry Slate | Silver Mist | apple | infomaniak","#556658":"Evergreen","#565656":"","#565871":"Nocturne","#565A6A":"Carbon Violet | proton","#56616F":"#576475 | Blue & Amber | Charcoal Rail | Deep Blue Steel | emclient | spark","#586645":"","#5A6067":"Graphite Silk","#5B5668":"Vivid Violet | yahoo","#5E5A51":"Obsidian Gold","#615D70":"Modernbird Classic · indigo | Modernbird Classic · lavender","#625453":"Warm Rose | tuta","#63536C":"","#655646":"","#65574C":"Atelier","#665345":"","#67493B":"#684A3B | Clay Studio | Earthy Chestnut","#684854":"","#68563B":"","#685661":"Rosewood","#6A514B":"Bordeaux","#6C4D53":"","#FFFFFF":""},
  "light:SelectedText":{"#000000":"","#173D65":"Blue & Amber | Charcoal Rail | emclient | spark","#202020":"","#202237":"#23253A | Carbon Violet | Dusky Iris Blue | proton","#20354C":"#20364D | Cloudline | Deep Marine Blue | Harbor Blue | gmail | outlook","#203945":"Nordic Mist","#21423B":"","#214248":"#244044 | Marina | Quiet Slate | Weathered Lagoon | fastmail","#252A30":"","#254630":"","#263A51":"","#263B60":"#233B69 | Muted Steel Blue | Navy Contrast | zoho","#273D2C":"Evergreen","#29283B":"","#2C3239":"Graphite Silk","#2D4021":"","#343450":"Nocturne","#385971":"Charcoal Rail | spark","#392B22":"#3E2D22 | Atelier | Nightshade Chestnut","#392E1D":"#3D3021 | Obsidian Gold | Shadow Walnut Bark","#3B5A53":"","#3E2B4C":"","#3E5356":"Quiet Slate | fastmail","#3E5B62":"Marina","#405985":"","#405A76":"Blue & Amber | emclient","#42566D":"#41576E | #43576D | Cloudline | Dusk Storm Blue | Harbor Blue | Weathered Blue Steel | gmail | outlook","#425964":"Nordic Mist","#43494F":"","#452A70":"Vivid Violet | yahoo","#452B20":"#472D21 | Clay Studio | Dusky Coffee Bark","#452B39":"","#455A79":"Navy Contrast | zoho","#45604A":"#41634C | Evergreen | Muted Forest Green","#48485E":"","#492D40":"Rosewood","#493815":"","#495058":"Graphite Silk","#4B2B33":"","#4B5D39":"","#4D292A":"Bordeaux","#505050":"","#515478":"Nocturne","#55382A":"#583B2C | Clay Studio | Deep Chestnut","#564333":"","#584066":"","#594C34":"Obsidian Gold","#5B437D":"Vivid Violet | yahoo","#5B4825":"","#5D3944":"","#5D3C4C":"","#5D4A39":"#5D4B37 | Atelier | Dusk Umber","#632E38":"Warm Rose | tuta","#654758":"Rosewood","#67403C":"Bordeaux","#67434A":"Warm Rose | tuta","#D2CFE5":"Modernbird Classic · indigo | Modernbird Classic · lavender","#DDE0ED":"Raspberry Slate | infomaniak","#E7F0FF":"Silver Mist | apple","#F1F2F5":"Raspberry Slate | infomaniak","#FFFFFF":"Modernbird Classic · indigo | Modernbird Classic · lavender | Silver Mist | apple"},
  "light:SidebarDivider":{"#3C4961":"Navy Contrast | zoho","#3D3D3D":"","#3E5C60":"Marina","#3F4655":"Raspberry Slate | infomaniak","#41464E":"Charcoal Rail | spark","#416B50":"","#425684":"","#454B6E":"Nocturne","#49473D":"Obsidian Gold","#4B604D":"Evergreen","#60666E":"Graphite Silk","#656777":"Carbon Violet | proton","#685260":"Rosewood","#6D5B4B":"Atelier","#825D47":"","#874746":"Bordeaux","#8B4D5C":"","#92C7BD":"","#A3A5A8":"","#A5B67F":"","#B5C6C9":"Quiet Slate | fastmail","#B5C7DA":"","#CFD4DB":"Silver Mist | apple","#D0DBDF":"Nordic Mist","#D2A58D":"#CE9F88 | Clay Studio | Hazy Salmon","#D2E1E2":"","#D39DB2":"","#D3BFA1":"","#D5B76E":"","#D5BCE7":"","#D5DCE5":"#D6DBE2 | Blue & Amber | Harbor Blue | Misty Sapphire | emclient | outlook","#D6E0C5":"","#D8E0EB":"Cloudline | gmail","#D9D7E0":"Vivid Violet | yahoo","#D9DDE1":"","#D9E2D7":"","#E0D7CB":"","#E2DFEA":"#DDDEEB | Modernbird Classic · indigo | Modernbird Classic · lavender | Pale Violet","#E3D7DE":"","#E5D8EC":"","#E7CFC1":"","#E8DEDA":"#E7DEDA | Warm Rose | Warm Shell Grey | tuta","#E9D3CD":"","#EACDD6":"","#EADAB4":""},
  "light:SidebarFocus":{"#00668D":"","#007A91":"","#0C536A":"","#0C6534":"","#11675F":"","#126D79":"","#153D69":"","#174A8B":"","#176447":"","#1769C3":"Silver Mist | apple","#23384E":"","#23413D":"","#245EAA":"#245DA8 | #2861AB | Blue & Amber | Cobalt Denim | Harbor Blue | Muted Cobalt | emclient | outlook","#25282D":"#292A2D | Dusky Pewter","#2A707B":"","#2D3C20":"","#2D67B2":"Cloudline | gmail","#345C83":"","#39704F":"","#3B3020":"","#3C5E2F":"","#3C718B":"Nordic Mist","#426E78":"#3E6F7A | Petrol Blue | Quiet Slate | fastmail","#442632":"","#454856":"","#454E99":"","#472C21":"","#47634B":"","#4F5963":"","#526B16":"","#55501A":"","#55558D":"Modernbird Classic · indigo","#555B9A":"","#5A96D5":"","#5BB8DF":"","#6040A8":"","#605A75":"Modernbird Classic · lavender","#62601B":"","#646464":"","#64C9AC":"","#65676B":"","#65E0E8":"","#6657A5":"","#67DB71":"","#683F68":"","#68C89B":"","#6A6A6A":"","#6A6B0B":"","#6D22C9":"","#6D6D6D":"","#702543":"","#703D75":"","#70C8D0":"","#717171":"","#735A30":"","#75A5D6":"","#763D88":"","#767676":"","#787878":"","#7926C7":"Vivid Violet | yahoo","#797979":"","#7A3A19":"","#7E7E7E":"","#823B72":"","#824B2C":"","#82526D":"","#83B8FF":"","#866721":"","#875237":"","#883650":"","#894843":"","#89C86C":"","#8A4FA8":"","#8B4250":"Warm Rose | tuta","#8B5B14":"","#8E3442":"","#8E8E8E":"","#8F4318":"","#914429":"Clay Studio","#91B8D8":"","#929292":"","#92B7FF":"Navy Contrast | zoho","#93C5FF":"Charcoal Rail | spark","#944C70":"","#95D4D6":"Marina","#9696D0":"","#993F39":"","#9B4C2E":"","#9B633B":"","#9C4205":"","#A32957":"","#A49AB9":"","#A7B1FF":"","#A9A5F4":"Nocturne","#A9BCA6":"","#ACD4B5":"Evergreen","#AD56F4":"","#B1275B":"","#B2B4B8":"","#B6A2F2":"","#B9C0D2":"","#BCE5F0":"","#C3DF70":"","#C6B35B":"","#C9A9BE":"","#CC5D86":"","#CC9891":"","#CE6F31":"","#CF9FCB":"","#D3A0E8":"","#D4D06C":"","#D5DCE4":"Graphite Silk","#D7D9FF":"Carbon Violet | proton","#DADCE0":"","#DCC8A4":"","#DFA878":"","#E3B89D":"","#E3F15F":"","#E88BAA":"","#E8C77A":"Obsidian Gold","#E99BCF":"","#E9B0CE":"Rosewood","#E9EFFF":"","#EAB9F2":"","#EAC59D":"Atelier","#EBB8AE":"Bordeaux","#F078CF":"","#F0C05D":"","#F0F9F0":"","#F19ABE":"Raspberry Slate | infomaniak","#F28B98":"","#F29A66":"","#F58ABB":"","#F9F0E4":"","#FBEFF2":"","#FFB33F":""},
  "light:Unread":{"#EFEDF8":"Modernbird Classic · indigo | Modernbird Classic · lavender","#F3F7F7":"","#F3F8FD":"#F1F5FB | #F4F8FC | Charcoal Rail | Harbor Blue | Navy Contrast | Opal Steel Blue | Snowy Pewter | outlook | spark | zoho","#F3FCFA":"","#F4F4F4":"","#F7F8FA":"#F3F4F6 | #F5F7FA | #F8F9FB | Blue & Amber | Milky Smoke | Opal Stone | Pearled Ash | Raspberry Slate | Silver Mist | apple | emclient | infomaniak","#FDF9FF":"","#FFF1F5":"","#FFF7F9":"","#FFF8F3":"#FFF6F0 | Clay Studio | Milky Taupe","#FFFDFB":"#FBF7F4 | #FDFBF8 | #FFFBF8 | #FFFCF7 | Bordeaux | Milky Ivory | Milky Stone | Pearled Pewter | Porcelain Pewter | Warm Rose | tuta","#FFFFFC":"#FCFEFB | #FFFFFB | Atelier | Evergreen | Frosted Ash | Milky Pewter","#FFFFFF":"Carbon Violet | Cloudline | Graphite Silk | Marina | Nocturne | Nordic Mist | Obsidian Gold | Quiet Slate | Rosewood | Vivid Violet | fastmail | gmail | proton | yahoo"},
};
const y26NewColourNames={
  "#040404":"Shadowed Smoke",
  "#091C1D":"Midnight Petrol",
  "#0A1E1F":"Shadowed Turquoise Slate",
  "#0E0E13":"Smoked Indigo Slate",
  "#100F14":"Midnight Lavender Blue",
  "#101010":"Obsidian Smoke",
  "#101320":"Shadowed Sapphire",
  "#111423":"Smoked Ink Blue",
  "#11170A":"Blackened Forest Green",
  "#120C09":"Smoked Ash",
  "#12190B":"Near-black Green",
  "#130D09":"Midnight Chestnut",
  "#131820":"Midnight Rain Blue",
  "#133A37":"Dusky Blue Spruce",
  "#141414":"Blackened Flint",
  "#141A15":"Blackened Leaf Green",
  "#141A23":"Midnight Denim",
  "#142034":"Dark Sapphire",
  "#151D17":"Obsidian Leaf Green",
  "#15213E":"Midnight Sapphire",
  "#171D21":"Shadowed Steel Blue",
  "#172243":"Dusky Sapphire",
  "#172C40":"Dusky Ocean Blue",
  "#173B35":"Dusky Turquoise Slate",
  "#173D65":"Weathered Slate Blue",
  "#181A1D":"Shadowed Charcoal",
  "#18323E":"Dusky Blue",
  "#18334C":"Shadow Ocean Blue",
  "#191F24":"Deep Blue",
  "#19283B":"Dusk Steel Blue",
  "#1A140D":"Ink-dark Brown",
  "#1A1420":"Blackened Violet",
  "#1A1718":"Ink-dark Charcoal",
  "#1A1C1F":"Ink-dark Ash",
  "#1C150E":"Near-black Umber",
  "#1C1B23":"Smoked Blue Grey",
  "#1C393A":"Dark Turquoise Slate",
  "#1D1523":"Smoked Lavender",
  "#1D191A":"Shadowed Graphite",
  "#1D1C24":"Smoked Navy",
  "#1D1D1D":"Blackened Pewter",
  "#1F1111":"Midnight Rosewood Pink",
  "#1F131B":"Shadowed Plum Grey",
  "#1F171C":"Smoked Heather",
  "#1F3C3E":"Smoky Turquoise Slate",
  "#202020":"Dark Flint",
  "#202237":"Dark Iris Blue",
  "#202D53":"Deep Denim",
  "#20354C":"Dusky Rain Blue",
  "#20364D":"Deep Marine Blue",
  "#203945":"Dusky Steel Blue",
  "#203B29":"Dark Jade",
  "#21141D":"Ink-dark Mauve",
  "#21190F":"Near-black Coffee Bark",
  "#21191E":"Shadowed Plum",
  "#21423B":"Smoked Blue Spruce",
  "#214244":"Smoked Turquoise Slate",
  "#214248":"Dusk Eucalyptus Teal",
  "#221212":"Smoked Rose Pink",
  "#22221E":"Deep Avocado",
  "#22262B":"Deep Steel Blue",
  "#222C3D":"Dusk Ocean Blue",
  "#22382A":"Dusky Forest Green",
  "#23384E":"Smoky Rain Blue",
  "#233B5A":"Smoky Slate Blue",
  "#242420":"Dark Moss",
  "#242944":"Deep Iris Blue",
  "#243B2A":"Dark Pine Green",
  "#243C49":"Smoky Steel Blue",
  "#25213B":"Dusk Wisteria Blue",
  "#25232C":"Smoky Periwinkle",
  "#252330":"Dark Periwinkle",
  "#252525":"Dusk Smoke",
  "#252529":"Shadow Periwinkle",
  "#25282D":"Dusk Blue",
  "#252A30":"Deep Sapphire",
  "#252F40":"Deep Ocean Blue",
  "#25354A":"Shadow Sapphire",
  "#254630":"Weathered Sage Green",
  "#255153":"Dusk Turquoise Slate",
  "#261A13":"Blackened Brown",
  "#263A51":"Dusk Denim",
  "#263B60":"Smoky Ocean Blue",
  "#263F43":"Midnight Sea Green",
  "#271C18":"Dusky Chestnut",
  "#27303B":"Dusk Rain Blue",
  "#273D2C":"Shadow Fern",
  "#282017":"Dark Walnut",
  "#282732":"Dark Indigo Slate",
  "#282B31":"Midnight Blue",
  "#282C45":"Dark Blue Grey",
  "#282D33":"Dark Ocean Blue",
  "#28363D":"Dusk Sapphire",
  "#28391A":"Shadow Jade",
  "#291811":"Blackened Umber",
  "#29283B":"Shadow Indigo Slate",
  "#292C32":"Shadow Steel Blue",
  "#293718":"Smoky Moss Green",
  "#29372E":"Midnight Moss Green",
  "#2A1E1A":"Midnight Walnut",
  "#2A2730":"Smoky Wisteria",
  "#2A382D":"Smoky Fern",
  "#2B2B2B":"Dark Smoke",
  "#2B3037":"Dark Cobalt",
  "#2B3C21":"Smoky Forest Green",
  "#2C1A12":"Dusky Brown",
  "#2C2519":"Shadow Espresso",
  "#2C2937":"Smoky Ink Blue",
  "#2C3239":"Dusky Slate Blue",
  "#2D2018":"Smoky Brown",
  "#2D394D":"Nightshade Blue",
  "#2D3A41":"Dusk Cobalt",
  "#2D4021":"Dusky Moss Green",
  "#2D67B2":"Smoked Sapphire",
  "#2F2528":"Shadow Rose Pink",
  "#30223A":"Dusky Lilac",
  "#302419":"Dusky Coffee",
  "#302629":"Dark Rose Clay",
  "#30302A":"Dusk Lichen",
  "#303030":"Smoky Grey",
  "#303034":"Shadow Lavender Blue",
  "#303651":"Dusk Lavender Blue",
  "#304B36":"Smoked Green",
  "#322C3B":"Midnight Iris",
  "#323840":"Midnight Slate Blue",
  "#33250C":"Dark Chestnut",
  "#332719":"Smoky Coffee",
  "#332923":"Dusky Espresso",
  "#333336":"Shadow Pewter",
  "#34323E":"Midnight Indigo",
  "#343434":"Shadow Smoke",
  "#343450":"Dusk Ink Blue",
  "#34383F":"Midnight Steel Blue",
  "#34453A":"Weathered Jade",
  "#35243E":"Midnight Amethyst",
  "#354774":"Earthy Steel Blue",
  "#362932":"Dusky Mauve",
  "#36342D":"Shadow Coffee",
  "#363636":"Midnight Grey",
  "#36454D":"Smoked Rain Blue",
  "#372330":"Smoky Mauve",
  "#382632":"Dusky Plum",
  "#38280D":"Shadow Coffee Bark",
  "#385971":"Earthy Rain Blue",
  "#392638":"Dark Berry Mauve",
  "#392B22":"Dark Coffee Bark",
  "#392E1D":"Deep Umber",
  "#393A3D":"Shadow Ash",
  "#393B3F":"Deep Rain Blue",
  "#39491F":"Deep Olive Green",
  "#3A291D":"Deep Cocoa",
  "#3A2E32":"Dusk Rose Pink",
  "#3A3028":"Dusky Cocoa",
  "#3B1D1D":"Dark Oxide Red",
  "#3B2B13":"Midnight Coffee",
  "#3B2F20":"Dark Cocoa",
  "#3B3020":"Midnight Coffee Bark",
  "#3B4D62":"Weathered Sapphire",
  "#3B5A53":"Deep Blue Spruce",
  "#3C2D38":"Deep Heather",
  "#3C4961":"Muted Denim",
  "#3C6464":"Weathered Petrol",
  "#3D3D3D":"Weathered Smoke",
  "#3D414B":"Dusk Slate Blue",
  "#3E2222":"Dusky Ruby",
  "#3E2B4C":"Smoky Amethyst",
  "#3E3E42":"Deep Indigo Slate",
  "#3E5356":"Earthy Ocean Teal",
  "#3E5B62":"Earthy Teal",
  "#3E5C60":"Weathered Blue Spruce",
  "#3F4655":"Weathered Rain Blue",
  "#3F4E66":"Dusk Marine Blue",
  "#3F5D46":"Muted Fern",
  "#405985":"Earthy Sapphire",
  "#405A76":"Earthy Ocean Blue",
  "#412022":"Dark Brick",
  "#412950":"Smoky Lilac Grey",
  "#41384B":"Smoked Amethyst",
  "#414243":"Dusk Stone",
  "#41464E":"Dark Marine Blue",
  "#414868":"Deep Blue Grey",
  "#415344":"Deep Sage Green",
  "#416B50":"Dusk Green",
  "#423052":"Deep Lavender",
  "#424851":"Smoked Ocean Blue",
  "#42566D":"Dark Rain Blue",
  "#425684":"Smoked Steel Blue",
  "#425964":"Earthy Denim",
  "#426E78":"Smoked Lagoon",
  "#432D24":"Dusk Cocoa",
  "#43343F":"Dusky Berry Mauve",
  "#43494F":"Earthy Blue",
  "#443322":"Dark Espresso",
  "#452325":"Shadow Brick",
  "#45251A":"Dusk Espresso",
  "#452929":"Shadow Oxide Red",
  "#452A70":"Midnight Wisteria",
  "#452B20":"Midnight Espresso",
  "#452B39":"Smoky Orchid",
  "#454B6E":"Earthy Iris Blue",
  "#455A79":"Weathered Steel Blue",
  "#45604A":"Deep Green",
  "#462536":"Smoky Heather",
  "#465861":"Weathered Cobalt",
  "#472C21":"Shadow Walnut",
  "#472C74":"Midnight Lilac",
  "#476661":"Dark Petrol",
  "#48485E":"Earthy Ink Blue",
  "#492A1E":"Shadow Chestnut",
  "#492D40":"Deep Mauve",
  "#49363D":"Deep Rosewood Pink",
  "#493815":"Dusk Chestnut",
  "#49473D":"Muted Walnut",
  "#495058":"Dark Slate Blue",
  "#4A2D22":"Smoky Chestnut",
  "#4A3228":"Shadow Umber",
  "#4B2B33":"Dusk Coral Rose",
  "#4B5D39":"Dusk Moss Green",
  "#4B604D":"Dark Leaf Green",
  "#4C3447":"Weathered Aubergine",
  "#4D292A":"Dusk Oxide Red",
  "#4D3D31":"Dusk Walnut Bark",
  "#4D6133":"Muted Jade",
  "#4D6651":"Smoked Fern",
  "#505050":"Muted Flint",
  "#505156":"Weathered Lavender Blue",
  "#50545A":"Smoked Cobalt",
  "#50617D":"Weathered Marine Blue",
  "#50636E":"Dark Steel Blue",
  "#50666A":"Dusk Sea Green",
  "#515478":"Earthy Periwinkle",
  "#515E6F":"Dusty Rain Blue",
  "#523C49":"Deep Mulberry",
  "#526171":"Dusty Sapphire",
  "#535456":"Dark Stone",
  "#55292C":"Dusky Brick",
  "#55382A":"Smoked Umber",
  "#555C68":"Dusty Blue",
  "#556658":"Dark Moss Green",
  "#564333":"Smoked Walnut",
  "#565656":"Deep Flint",
  "#565871":"Muted Periwinkle",
  "#565A6A":"Smoked Denim",
  "#56616F":"Dusk Blue Steel",
  "#57382B":"Weathered Umber",
  "#573C63":"Earthy Violet",
  "#584066":"Smoked Heather Violet",
  "#586645":"Smoked Pine Green",
  "#594C34":"Smoked Chestnut",
  "#5A6067":"Muted Sapphire",
  "#5B437D":"Smoked Wisteria",
  "#5B452D":"Weathered Walnut",
  "#5B4825":"Deep Coffee",
  "#5B5668":"Smoked Lilac Grey",
  "#5D3944":"Earthy Rose Quartz",
  "#5D3C4C":"Earthy Mauve",
  "#5D4A39":"Smoked Coffee",
  "#5E5A51":"Earthy Cocoa",
  "#5E5E5E":"Dusk Graphite",
  "#60666E":"Muted Ocean Blue",
  "#613B29":"Dusk Coffee",
  "#62455A":"Earthy Plum Grey",
  "#625453":"Muted Rose",
  "#632E38":"Dusk Peony Pink",
  "#63536C":"Weathered Heather Violet",
  "#646464":"Smoked Smoke",
  "#654758":"Dusk Berry Mauve",
  "#655646":"Smoked Cocoa",
  "#65574C":"Muted Chestnut",
  "#656565":"Muted Pewter",
  "#656777":"Dark Wisteria Blue",
  "#665345":"Earthy Umber",
  "#668B82":"Weathered Sea Green",
  "#67403C":"Dusk Brick",
  "#67434A":"Dusk Rose",
  "#67493B":"Smoked Brown",
  "#683F68":"Earthy Mulberry Rose",
  "#684854":"Muted Rose Quartz",
  "#685260":"Weathered Orchid",
  "#68563B":"Muted Brown",
  "#685661":"Smoked Mauve",
  "#6A3637":"Dusk Garnet",
  "#6A514B":"Weathered Ruby",
  "#6A6A6A":"Deep Smoke",
  "#6C4D53":"Earthy Rose Clay",
  "#6D5B4B":"Dusk Walnut",
  "#6D6D6D":"Weathered Graphite",
  "#6D8F77":"Muted Leaf Green",
  "#6E737A":"Dusty Denim",
  "#6F858B":"Muted Teal",
  "#717171":"Smoky Flint",
  "#718794":"Dusty Steel Blue",
  "#727272":"Soft Grey",
  "#7285A9":"Smoky Sapphire",
  "#737373":"Mellow Smoke",
  "#758C90":"Mellow Blue Spruce",
  "#76551C":"Dark Amber",
  "#767676":"Washed Smoke",
  "#767A8C":"Dusty Lavender Blue",
  "#768397":"Mellow Sapphire",
  "#768B78":"Washed Forest Green",
  "#777385":"Smoky Indigo Slate",
  "#777777":"Weathered Flint",
  "#7787A1":"Weathered Ocean Blue",
  "#77889A":"Dusty Ocean Blue",
  "#787878":"Weathered Grey",
  "#78818F":"Washed Slate Blue",
  "#794B36":"Dusk Brown",
  "#7A7A7A":"Smoky Pewter",
  "#7A8FA9":"Mellow Steel Blue",
  "#7B8A5B":"Muted Lichen",
  "#7C809D":"Muted Iris Blue",
  "#7C848D":"Muted Rain Blue",
  "#7E7E7E":"Mellow Grey",
  "#7F7F7F":"Dusty Smoke",
  "#808796":"Muted Slate Blue",
  "#815A45":"Muted Umber",
  "#817C6C":"Smoky Sand",
  "#81808E":"Smoky Indigo",
  "#818181":"Washed Grey",
  "#818191":"Soft Periwinkle",
  "#825D47":"Earthy Brown",
  "#827890":"Dusty Lilac Grey",
  "#828E9C":"Smoky Cobalt",
  "#8294BF":"Washed Denim",
  "#8299A6":"Washed Steel Blue",
  "#829A85":"Dusty Sage Green",
  "#838383":"Soft Flint",
  "#83A388":"Soft Pine Green",
  "#83AAA4":"Dusty Turquoise Slate",
  "#858992":"Soft Denim",
  "#8589AD":"Soft Ink Blue",
  "#85B9F2":"Foggy Cobalt",
  "#874746":"Weathered Oxide Red",
  "#875237":"Dusk Sienna",
  "#888888":"Mellow Graphite",
  "#8A799C":"Weathered Amethyst",
  "#8A8A8A":"Washed Ash",
  "#8B4D5C":"Smoked Coral Rose",
  "#8B8B8B":"Washed Graphite",
  "#8BBFFC":"Pale Sapphire",
  "#8C7965":"Mellow Taupe",
  "#8C8573":"Dusty Sand",
  "#8E8E8E":"Muted Smoke",
  "#914429":"Dusk Orange",
  "#927D79":"Dusty Garnet",
  "#92B7FF":"Powdered Steel Blue",
  "#92C7BD":"Pale Jade Mist",
  "#93C5FF":"Mist Ocean Blue",
  "#95D4D6":"Mist Glacial Teal",
  "#967DA4":"Weathered Lilac Grey",
  "#967E8C":"Washed Mulberry",
  "#96999C":"Soft Stone",
  "#96A678":"Mellow Olive Leaf",
  "#98756E":"Weathered Crimson",
  "#987B84":"Muted Rose Clay",
  "#987F6A":"Dusty Rust",
  "#999999":"Smoky Ash",
  "#999DA4":"Soft Blue",
  "#9A7685":"Smoky Rose Clay",
  "#9A876A":"Weathered Beige",
  "#9BC0FF":"Hazy Cobalt",
  "#9C4205":"Muted Orange",
  "#9C705E":"Mellow Copper",
  "#9C826B":"Weathered Rust",
  "#9C8354":"Smoky Gold",
  "#9D7881":"Weathered Rose Clay",
  "#9D8192":"Washed Mauve",
  "#A08A6E":"Mellow Rust",
  "#A1846D":"Muted Copper",
  "#A28CAD":"Soft Violet",
  "#A3A5A8":"Pale Stone",
  "#A5B67F":"Soft Olive Green",
  "#A78977":"Weathered Terracotta",
  "#A9A5F4":"Mist Periwinkle",
  "#AA8987":"Soft Claret",
  "#ACD4B5":"Hazy Celadon",
  "#ACE6D5":"Iced Eucalyptus Mist",
  "#AE8BA4":"Weathered Mauve",
  "#B08B77":"Weathered Cinnamon",
  "#B18B8B":"Soft Peach Rose",
  "#B19D6A":"Smoky Golden Wheat",
  "#B2AFBE":"Faded Wisteria Blue",
  "#B5C1DF":"Hazy Marine Blue",
  "#B5C6C9":"Hazy Frosted Aqua",
  "#B5C7DA":"Hazy Steel Blue",
  "#B6BCC6":"Foggy Slate Blue",
  "#B7C7CF":"Pale Frosted Aqua",
  "#B7D4D1":"Foggy Jade Mist",
  "#B9BED6":"Dusty Periwinkle",
  "#B9C2CE":"Faded Blue",
  "#BBCBBC":"Hazy Mint Grey",
  "#BCD1B8":"Hazy Mint Leaf",
  "#BDCADE":"Faded Steel Blue",
  "#BED2BF":"Faded Mint Leaf",
  "#C1BDB0":"Mist Wheat",
  "#C2BACA":"Pale Lilac",
  "#C3C5CA":"Mist Steel Blue",
  "#C4DCF1":"Iced Slate Blue",
  "#C6C7C8":"Faded Smoke",
  "#C9D2B5":"Foggy Olive Green",
  "#CCBBD6":"Dusty Violet",
  "#CDBFB0":"Mist Beige",
  "#CDBFC3":"Soft Rose Clay",
  "#CEBEC8":"Hazy Plum Grey",
  "#CFD4DB":"Foggy Steel Blue",
  "#D0DBDF":"Misty Cyan Mist",
  "#D0DCE9":"Iced Sapphire",
  "#D1E3EA":"Airy Glacier Cyan",
  "#D2A58D":"Soft Salmon",
  "#D2CFE5":"Mist Ink Blue",
  "#D2E0F8":"Frosted Rain Blue",
  "#D39DB2":"Hazy Blush",
  "#D3BFA1":"Hazy Sand",
  "#D3E7D2":"Pearled Mint",
  "#D5B76E":"Dusty Saffron",
  "#D5BCE7":"Faded Wisteria",
  "#D5BDCE":"Pale Mauve",
  "#D5C6B2":"Faded Tan",
  "#D5DCE4":"Pale Cobalt",
  "#D5DCE5":"Frosted Cobalt",
  "#D5E8F9":"Iced Rain Blue",
  "#D5EFE9":"Pearled Celadon",
  "#D6C8AA":"Hazy Taupe",
  "#D6DFE9":"Powdered Cobalt",
  "#D7C2AE":"Pale Wheat",
  "#D7D7D7":"Frosted Flint",
  "#D7D9FF":"Airy Blue Grey",
  "#D7F0EA":"Powdered Seafoam",
  "#D8E5E6":"Powdered Glacier Cyan",
  "#D9BDBB":"Foggy Salmon",
  "#D9D7E0":"Powdered Iris Blue",
  "#D9D7F1":"Iced Indigo Slate",
  "#D9DADB":"Frosted Pewter",
  "#DADCE0":"Misty Ash",
  "#DCE5C4":"Powdered Cream",
  "#DCEFE1":"Powdered Mint Grey",
  "#DDC5B5":"Hazy Beige",
  "#DDE0E3":"Frosted Charcoal",
  "#DDE0ED":"Powdered Blue",
  "#E1E8F8":"Misty Rain Blue",
  "#E1EEEE":"Airy Ice Aqua",
  "#E2C1D4":"Mist Aubergine",
  "#E2D4B6":"Misty Vanilla",
  "#E2DFEA":"Pearled Lilac Grey",
  "#E2EAF5":"Pearled Rain Blue",
  "#E3EEFF":"Airy Rain Blue",
  "#E4EDCF":"Iced Wheat Cream",
  "#E5D6C6":"Iced Sand",
  "#E5D6F7":"Airy Amethyst",
  "#E6CFD5":"Iced Rosewood Pink",
  "#E6D1DD":"Frosted Plum",
  "#E6E8F0":"Iced Cobalt",
  "#E6EDF4":"Frosted Sapphire",
  "#E7E9EB":"Iced Charcoal",
  "#E7EEF2":"Iced Cyan",
  "#E7F0FF":"Pale Slate Blue",
  "#E8C77A":"Mist Amber",
  "#E8D6B2":"Powdered Vanilla",
  "#E8D6EF":"Frosted Lilac",
  "#E8DEDA":"Pale Sand",
  "#E8E4F5":"Misty Lilac",
  "#E8E7F3":"Powdered Indigo Slate",
  "#E8EEE4":"Frosted Moss Green",
  "#E8F0F8":"Frosted Ocean Blue",
  "#E9B0CE":"Faded Mauve",
  "#E9B5AD":"Mist Shell Pink",
  "#E9EFFF":"Airy Cobalt",
  "#EAC59D":"Mist Sienna",
  "#EBB8AE":"Dusty Shell Pink",
  "#EBDBBD":"Misty Wheat Cream",
  "#EBDDC6":"Airy Almond Cream",
  "#ECEAF2":"Airy Lilac Grey",
  "#ECF1F6":"Frosted Denim",
  "#ECF4FF":"Opal Ocean Blue",
  "#EDC1A8":"Pale Coral Blush",
  "#EDEBE4":"Airy Parchment Cream",
  "#EDF0F5":"Iced Ocean Blue",
  "#EDF1FF":"Porcelain Sapphire",
  "#EDF7ED":"Iced Jade Mist",
  "#EDF9F6":"Frosted Celadon",
  "#EED1BD":"Powdered Salmon Pink",
  "#EEDADD":"Powdered Rose Clay",
  "#EEE5D9":"Iced Oat Cream",
  "#EFD9CA":"Powdered Tan",
  "#EFE0B9":"Powdered Parchment Cream",
  "#EFE3F5":"Frosted Lilac Grey",
  "#EFEDF8":"Iced Blue Grey",
  "#F0F0F1":"Pale Silver",
  "#F0F2F6":"Porcelain Charcoal",
  "#F0F9F0":"Opal Mint Grey",
  "#F1D4D1":"Pearled Shell Pink",
  "#F1D593":"Pearled Honey",
  "#F1DBCE":"Iced Wheat",
  "#F1DDC8":"Powdered Wheat",
  "#F1E5E9":"Pearled Rose Pink",
  "#F1F1F1":"Frosted Graphite",
  "#F1F2F5":"Snowy Charcoal",
  "#F1F6FF":"Milky Rain Blue",
  "#F1F8EF":"Frosted Seafoam",
  "#F1F8FA":"Opal Glacial Teal",
  "#F1FAFA":"Frosted Ice Aqua",
  "#F2EBFC":"Powdered Wisteria",
  "#F2F7EE":"Milky Moss Green",
  "#F2FBF8":"Porcelain Jade Mist",
  "#F3D2DD":"Misty Rose Quartz",
  "#F3DDD7":"Pale Coral",
  "#F3EBE7":"Pale Camel",
  "#F3F6FA":"Opal Pewter",
  "#F3F7F7":"Milky Graphite",
  "#F3F7FF":"Iced Marine Blue",
  "#F3F8FD":"Porcelain Steel Blue",
  "#F3FCF9":"Porcelain Celadon",
  "#F3FCFA":"Pearled Seafoam",
  "#F4F5F7":"Snowy Flint",
  "#F4F7EA":"Porcelain Cream",
  "#F4F8FD":"Iced Steel Blue",
  "#F4FCFB":"Opal Mint",
  "#F5EDF9":"Pearled Heather Violet",
  "#F5F3FA":"Opal Amethyst",
  "#F5F8FF":"Porcelain Slate Blue",
  "#F5FCFA":"Opal Celadon",
  "#F6EFE6":"Airy Sand",
  "#F7F1DF":"Iced Ivory",
  "#F7F5FF":"Frosted Periwinkle",
  "#F7F8F9":"Milky Flint",
  "#F7F8FA":"Iced Flint",
  "#F8EEF1":"Pale Rose Pink",
  "#F8F0FB":"Iced Wisteria",
  "#F8F1E0":"Iced Vanilla",
  "#F8F1FF":"Milky Amethyst",
  "#F8F9FA":"Snowy Stone",
  "#F9C8AC":"Mist Coral",
  "#F9EBDF":"Airy Oat",
  "#F9EEF5":"Porcelain Plum",
  "#F9F0E4":"Pearled Parchment Cream",
  "#F9F2E2":"Porcelain Wheat Cream",
  "#F9FCEF":"Iced Parchment Cream",
  "#FBEFF2":"Pearled Rose Clay",
  "#FBF3E6":"Opal Parchment Cream",
  "#FBF9FF":"Porcelain Lilac Grey",
  "#FCF1F7":"Porcelain Mauve",
  "#FDECEB":"Pale Peony Pink",
  "#FDFAFF":"Snowy Lilac",
  "#FDFCF8":"Milky Ash",
  "#FFF1F5":"Snowy Rose Pink",
  "#FFF2F0":"Opal Peony Pink",
  "#FFF2F6":"Opal Rose Clay",
  "#FFF3E7":"Opal Wheat",
  "#FFF3E8":"Porcelain Camel",
  "#FFF3F0":"Opal Rose Pink",
  "#FFF4F1":"Milky Rose Clay",
  "#FFF4FA":"Snowy Plum",
  "#FFF6DC":"Snowy Ivory",
  "#FFF6E8":"Pearled Almond Cream",
  "#FFF7DF":"Pearled Wheat Cream",
  "#FFF7F1":"Iced Parchment",
  "#FFF8EE":"Frosted Vanilla",
  "#FFF8F3":"Snowy Oat",
  "#FFFCF2":"Opal Wheat Cream",
  "#FFFDFB":"Iced Graphite",
  "#FFFFFD":"Iced Ash",
};
// The explicit catalogue retains its approved .31 recipes and aliases.
const y26Interaction32={
  'light:infomaniak':{hoverRow:'#EAF1FA',selectedHover:'#E4EEFC',indicator:'#0069B3'},
  'dark:infomaniak':{readRow:'#1C1C1E',unreadRow:'#080808',hoverRow:'#333333',selectedRow:'#333333',selectedHover:'#333333',indicator:'#0098FF'}
};
function y26HoverEffect(value,mode) {
  if(value?.buildHover)return '';
  const id=value?.basePreset?.presetId||value?.presetId;
  return id==='proton'?'bottom-shadow':id==='gmail'?(mode==='dark'?'glow':'shadow'):'';
}
function y26PreviewRoles(value, mode, originalAccent, catalogue=false) {
  const selected = y26Selection(value);
  const slot = mode === 'dark' ? 1 : 0;
  if (!selected) return y26Legacy[originalAccent === 'lavender' ? 'lavender' : 'indigo'][slot];
  const {kind,presetId,paletteId,accentId,basePreset} = selected;
  let roles;
  if(basePreset){
    const ready=basePreset.kind==='classic'?null:{kind:basePreset.kind,presetId:basePreset.presetId};
    roles={...y26PreviewRoles(ready,mode,basePreset.classicAccent,catalogue)};
  }else{
    const record = y26PreviewData[kind][presetId || paletteId][slot];
    const indices = kind === 'custom'
      ? record.map((v,i)=>Array.isArray(v) ? v[y26SelectionIds.accent.indexOf(['soft-graphite','mist-grey'].includes(accentId)?'a39':accentId)] : v)
      : record;
    roles=Object.fromEntries(y26Roles.map((role,i)=>[role,y26Colours[indices[i]]]));
  }
  if(!catalogue&&kind==='mail-inspired'){
    Object.assign(roles,y26Interaction32[mode+':'+presetId]||{});
    if(presetId==='proton'||presetId==='gmail')roles.selectedHover=roles.selectedRow;
  }
  if(kind==='custom'&&!basePreset&&['soft-graphite','mist-grey'].includes(accentId)){
    const grey=accentId==='mist-grey'?(slot===0?'#B2B4B8':'#52545A'):(slot===0?'#65676B':'#96989C');
    const ink=(slot===0)===(accentId==='mist-grey')?'#000000':'#FFFFFF';
    const lum=h=>[1,3,5].reduce((sum,i,j)=>{const x=parseInt(h.slice(i,i+2),16)/255;return sum+([.2126,.7152,.0722][j])*(x<=.04045?x/12.92:((x+.055)/1.055)**2.4);},.05);
    const con=(a,b)=>Math.max(lum(a)/lum(b),lum(b)/lum(a));
    const edge=(bg)=>con(grey,bg)>=3?grey:(con('#FFFFFF',bg)>con('#000000',bg)?'#DADCE0':'#292A2D');
    for(const field of ['action','textAccent','indicator','actionBorderMain','actionBorderRail'])roles[field]=grey;
    roles.focusMain=edge(roles.reader);roles.focusRail=edge(roles.sidebar);
    if(accentId==='mist-grey'){
      const readableEdge=surfaces=>{
        if(surfaces.every(bg=>con(grey,bg)>=3))return grey;
        const mid=Math.round((parseInt(grey.slice(1,3),16)+parseInt(grey.slice(3,5),16)+parseInt(grey.slice(5,7),16))/3);
        for(let offset=0;offset<=255;offset++)for(const n of [mid-offset,mid+offset]){
          if(n<0||n>255)continue;
          const colour='#'+n.toString(16).padStart(2,'0').repeat(3);
          if(surfaces.every(bg=>con(colour,bg)>=3))return colour;
        }
        return edge(surfaces[0]);
      };
      roles.focusMain=readableEdge([roles.reader,roles.list]);
      roles.focusRail=readableEdge([roles.sidebar]);
      roles.textAccent=roles.actionBorderMain=roles.focusMain;
      roles.actionBorderRail=roles.focusRail;
    }
    roles.actionText=ink;
    if(paletteId==='neutral'){roles.selectedRow=roles.selectedHover=grey;roles.selectedText=roles.selectedSecondary=ink;}
    roles.focusSelected=paletteId==='neutral'?ink:roles.focusSelected;
  }
  if(kind==='custom'){
    const use=(key,targets)=>{if(selected[key])for(const target of targets)roles[target]=selected[key];};
    use('buildSidebar',['sidebar']);
    use('buildList',['list','readRow']);
    if(selected.buildList&&!basePreset){
      const base=selected.buildList,ink=y26BuildInk(base)==='#000000'?'#FFFFFF':'#000000';
      const mix=amount=>'#'+[1,3,5].map(i=>Math.round(parseInt(base.slice(i,i+2),16)*(1-amount)+parseInt(ink.slice(i,i+2),16)*amount).toString(16).padStart(2,'0')).join('');
      roles.unreadRow=mix(.08);roles.hoverRow=mix(.15);
    }
    use('buildReader',['reader']);
    use('buildDivider',['divider']);
    use('buildAction',['action']);
    use('buildSelection',['selectedRow','selectedHover']);
    if(selected.buildFolder)roles.folderFill=selected.buildFolder;
    if(selected.buildAction&&!basePreset)roles.actionText=y26BuildInk(selected.buildAction);
    if(selected.buildSelection&&!basePreset)roles.selectedText=roles.selectedSecondary=y26BuildInk(selected.buildSelection);
    if(selected.buildFolder&&!basePreset)roles.folderInk=y26BuildInk(selected.buildFolder);
    if(selected.buildIcons)roles.iconColour=selected.buildIcons;
    if(selected.buildSidebar)roles.sidebarIconContrast=y26BuildInk(roles.sidebar);
    if(selected.buildSidebar||selected.buildSidebarText)roles.sidebarContrast=selected.buildSidebarText||y26BuildInk(roles.sidebar);
    if(selected.buildList||selected.buildText)roles.listContrast=selected.buildText||y26BuildInk(roles.list);
    if(selected.buildReader||selected.buildReaderText)roles.readerContrast=selected.buildReaderText||y26BuildInk(roles.reader);
  }
  return roles;
}
function y26Sample(group,id,mode,accent) {
  const roles = y26PreviewRoles(group === 'custom' ? {kind:group,paletteId:id,accentId:accent} : {kind:group,presetId:id},mode);
  return ['sidebar','list','reader','selectedRow','action','secondaryText','sidebarSelected'].map(k=>roles[k]);
}

const y26SplitFields=['selectionId','folderSelectionId','calendarSelectionId','focusId'];
function y26SurfaceInk(value,mode,roles) {
  if(value?.kind!=='custom'||value.basePreset||!y26SplitFields.some(k=>value[k]))return {};
  // Legacy CSS chooses these palette tokens before applying scoped overrides.
  roles=y26PreviewRoles({kind:'custom',paletteId:value.paletteId,accentId:value.accentId},mode);
  const n=y26PreviewRoles({kind:'custom',paletteId:'neutral',accentId:'a0'},mode);
  const L=h=>[1,3,5].reduce((a,i)=>{const x=parseInt(h.slice(i,i+2),16)/255;return a+({1:.2126,3:.7152,5:.0722})[i]*(x<=.04045?x/12.92:((x+.055)/1.055)**2.4);},0);
  const C=(a,b)=>(Math.max(L(a),L(b))+.05)/(Math.min(L(a),L(b))+.05);
  const pick=(role,bgs,alternates=[])=>[n[role],...alternates,roles[role],'#000000','#FFFFFF'].find(ink=>bgs.every(bg=>C(ink,roles[bg])>=4.5))||roles[role];
  const main=['base','reader','field','readRow','unreadRow'];
  return {primaryText:pick('primaryText',main),secondaryText:pick('secondaryText',main,mode==='dark'?['#C5C8CC']:['#434955']),
    sidebarText:pick('sidebarText',['sidebar'],['#F4F5F7','#24262B']),sidebarMuted:pick('sidebarMuted',['sidebar'],['#CACDD3','#464A53']),
    divider:value.buildDivider||n.divider,sidebarDivider:n.sidebarDivider,controlBorder:n.controlBorder};
}
function y26SplitPreview(value,mode,roles) {
  if(value?.kind!=='custom')return {};
  if(!y26SplitFields.some(k=>value[k])){
    const built={};
    if(value.buildCalendar)Object.assign(built,{splitCalendar:value.buildCalendar,splitCalendarText:y26BuildInk(value.buildCalendar),calendarListSelected:value.buildCalendar,calendarListSelectedText:y26BuildInk(value.buildCalendar),splitCalendarLine:y26BuildInk(value.buildCalendar)});
    if(value.buildSelection)built.splitSelectionLine=value.buildSelection;
    return built;
  }
  const neutral=id=>y26PreviewRoles({kind:'custom',paletteId:'neutral',accentId:id},mode);
  const palette=y26PreviewRoles({kind:'custom',paletteId:value.paletteId,accentId:'a0'},mode);
  const L=hex=>[1,3,5].reduce((sum,i)=>{
    const s=parseInt(hex.slice(i,i+2),16)/255;
    return sum+(s<=.04045?s/12.92:((s+.055)/1.055)**2.4)*({1:.2126,3:.7152,5:.0722})[i];
  },0);
  const contrast=(a,b)=>(Math.max(L(a),L(b))+.05)/(Math.min(L(a),L(b))+.05);
  const foreground=bg=>contrast(bg,'#000000')>contrast(bg,'#FFFFFF')?'#000000':'#FFFFFF';
  const pick=(id,background,text,hover=background)=>{
    if(!id||id==='palette'){
      const bg=palette[background],fg=foreground(bg);
      return [bg,fg,contrast(palette[hover],fg)>=4.5?palette[hover]:bg];
    }
    const n=neutral(id);return [n.action,foreground(n.action),n.action];
  };
  const main=pick(value.selectionId,'selectedRow','selectedText','selectedHover');
  const folder=(!value.folderSelectionId||value.folderSelectionId==='selection')
    ? (!value.selectionId||value.selectionId==='palette'?pick('palette','sidebarSelected','sidebarSelectedText'):[...main])
    : pick(value.folderSelectionId);
  const calendar=(!value.calendarSelectionId||value.calendarSelectionId==='selection')?[...main]:pick(value.calendarSelectionId);
  const k=(!value.focusId||value.focusId==='accent')?roles:neutral(value.focusId);
  if(value.buildSelection) { main[0]=main[2]=value.buildSelection; main[1]=y26BuildInk(value.buildSelection); }
  if(value.buildCalendar) { calendar[0]=value.buildCalendar; calendar[1]=y26BuildInk(value.buildCalendar); }
  return {splitRow:main[0],splitRowText:main[1],splitRowHover:main[2],splitFolder:value.buildFolder||folder[0],splitFolderText:value.buildFolder?y26BuildInk(value.buildFolder):folder[1],
    splitCalendar:calendar[0],splitCalendarText:calendar[1],calendarListSelected:!value.buildCalendar&&(!value.calendarSelectionId||value.calendarSelectionId==='selection')?folder[0]:calendar[0],calendarListSelectedText:!value.buildCalendar&&(!value.calendarSelectionId||value.calendarSelectionId==='selection')?folder[1]:calendar[1],
    splitSelectionLine:value.buildSelection||((!value.selectionId||value.selectionId==='palette')?palette.textAccent:neutral(value.selectionId).textAccent),
    splitCalendarLine:value.buildCalendar?y26BuildInk(value.buildCalendar):(!value.calendarSelectionId||value.calendarSelectionId==='selection')?((!value.selectionId||value.selectionId==='palette')?y26SurfaceInk(value,mode,roles).sidebarMuted:neutral(value.selectionId).textAccent):neutral(value.calendarSelectionId).textAccent,splitFocus:k.focusMain,splitFocusRail:k.focusRail};
}

const y26ProviderCalendarDefaults={"light:proton":{"miniSelection":"#6D4BFC","miniSelectionText":"#FFFFFF","miniToday":"#6D4BFC","calendarSurface":"#FFFFFF","calendarSidebar":"#1C1442","calendarSidebarInk":"#F5F0FF","calendarTime":"#6D4BFC","miniTodayInk":"#FFFFFF"},"dark:proton":{"miniSelection":"#6D49FD","miniSelectionText":"#FFFFFF","miniToday":"#6D49FD","calendarSurface":"#16141B","calendarSidebar":"#16141B","calendarSidebarInk":"#ECEAF2","calendarTime":"#896FFF","miniTodayInk":"#FFFFFF"},"light:gmail":{"miniToday":"#0C58CF","miniTodayInk":"#FFFFFF","todaySurface":"#FFFFFF","calendarSurface":"#FFFFFF","calendarGrid":"#E8E8E8","calendarSidebar":"#F9FAFD","calendarSidebarInk":"#243141"},"dark:gmail":{"miniToday":"#A8C7F5","miniTodayInk":"#161616","todaySurface":"#131313","calendarSurface":"#131313","calendarGrid":"#313131","calendarSidebar":"#1C1C1C","calendarSidebarInk":"#E9E9E9"},"light:zoho":{"miniToday":"#2B65DE","miniTodayInk":"#FFFFFF","todaySurface":"#F4F7FC","calendarSurface":"#FFFFFF","calendarGrid":"#E4E4E4","calendarSidebar":"#242934","calendarSidebarInk":"#ECF1F8"},"dark:zoho":{"miniToday":"#2B65DC","miniTodayInk":"#FFFFFF","todaySurface":"#191B1D","calendarSurface":"#242627","calendarGrid":"#393B3C","calendarSidebar":"#101117","calendarSidebarInk":"#ECF0F8","calendarTime":"#A16F72"},"light:infomaniak":{"calendarSelection":"#ECF8FA","miniToday":"#0098FF","calendarSurface":"#FFFFFF","calendarSidebar":"#292D3C","calendarSidebarInk":"#F1F2F5","miniTodayInk":"#142A3B","miniSelection":"#41445A","miniSelectionText":"#F1F2F5"},"dark:infomaniak":{"calendarSelection":"#4C585E","miniToday":"#0098FF","calendarSurface":"#1D1C1E","calendarSidebar":"#1B1B1B","calendarSidebarInk":"#F1F2F5","miniTodayInk":"#142A3B","miniSelection":"#41445A","miniSelectionText":"#F1F2F5"},"light:emclient":{"todayBadge":"#1972E7","todayHeader":"#FFFFFF"},"light:tuta":{},"dark:emclient":{"todayBadge":"#1972E7","todayHeader":"#393939"},"dark:tuta":{},"light:outlook":{"calendarSurface":"#FFFFFF","calendarSelection":"#D0E5FA","calendarSidebar":"#F6F6F7","calendarSidebarInk":"#26323F","calendarOff":"#FAFAFA","miniSelection":"#D0E5FA","miniSelectionText":"#242B34","calendarTimeSelection":"#106CB9"},"dark:outlook":{"calendarSurface":"#292929","calendarSelection":"#0B2F4A","calendarSidebar":"#151515","calendarSidebarInk":"#F0F0F0","calendarOff":"#202020","miniSelection":"#0B2F4A","miniSelectionText":"#F2F2F2","calendarTimeSelection":"#469EF4","calendarViewText":"#6EB4F4"}};
const y26ProviderIconDefaults={"light:fastmail":"#495760","dark:fastmail":"#CBD2D7"};
const y26AuxiliaryDefaults={"light:gmail":{"calendarSidebar":"#F9FAFD","calendarSidebarInk":"#243141","todaySurface":"#FFFFFF","calendarSurface":"#FFFFFF","calendarAction":"#FFFFFF","calendarActionInk":"#243141","composeAction":"#0C56CC","composeActionInk":"#FFFFFF","calendarActionBorder":"#738296","composeActionBorder":"#0C56CC","calendarSave":"#C4E7FE","calendarSaveInk":"#18334C","calendarSaveBorder":"#738296"},"light:zoho":{"calendarSidebar":"#242934","calendarSidebarInk":"#ECF1F8","todaySurface":"#F4F7FC","calendarSurface":"#FFFFFF"},"light:proton":{"calendarSidebar":"#1C1442","calendarSidebarInk":"#F5F0FF","calendarSurface":"#FFFFFF","miniToday":"#6D4BFC","miniTodayInk":"#FFFFFF","calendarTime":"#6D4BFC"},"light:infomaniak":{"calendarSidebar":"#292D3C","calendarSidebarInk":"#F1F2F5","calendarSurface":"#FFFFFF","calendarSelection":"#ECF8FA","calendarAction":"#03ABC0","calendarActionInk":"#152B32","miniToday":"#0097FE","miniTodayInk":"#142A3B","calendarDialogHeader":"#ECEEF8","calendarDialogBody":"#FFFFFF","calendarSave":"#0097FE","calendarSaveInk":"#142A3B","calendarDialogFocus":"#0097FE","contactsAction":"#7C58C0","contactsActionInk":"#FFFFFF","contactsSidebar":"#292D3C","contactsSidebarInk":"#F1F2F5","contactsSelected":"#E4EEFC","contactsSelectedInk":"#262A34","contactsHover":"#F6F6F5","contactsHoverInk":"#262A34","calendarActionBorder":"#7A8394","calendarSaveBorder":"#7A8394","contactsActionBorder":"#7A8394"},"light:emclient":{"todayBadge":"#1972E7","todayBadgeInk":"#FFFFFF","todayHeader":"#FFFFFF"},"light:tuta":{"composeActionInk":"#8D494D"},"dark:gmail":{"calendarSidebar":"#1C1C1C","calendarSidebarInk":"#E9E9E9","todaySurface":"#131313","calendarSurface":"#131313","calendarAction":"#383A3C","calendarActionInk":"#EDEDED","composeAction":"#0C56CC","composeActionInk":"#FFFFFF","calendarActionBorder":"#969696","composeActionBorder":"#969696","calendarSave":"#FFFFFF","calendarSaveInk":"#252525","calendarSaveBorder":"#FFFFFF"},"dark:zoho":{"calendarSidebar":"#101117","calendarSidebarInk":"#ECF0F8","todaySurface":"#191B1D","calendarSurface":"#242627","calendarTime":"#A16F72"},"dark:proton":{"calendarSidebar":"#16141B","calendarSidebarInk":"#ECEAF2","calendarSurface":"#16141B","miniToday":"#6D49FD","miniTodayInk":"#FFFFFF","calendarDialogHeader":"#2A2733","calendarTime":"#896FFF"},"dark:infomaniak":{"calendarSidebar":"#1B1B1B","calendarSidebarInk":"#F1F2F5","calendarSurface":"#1D1C1E","calendarSelection":"#4C585E","calendarAction":"#03ABC0","calendarActionInk":"#152B32","miniToday":"#0097FE","miniTodayInk":"#142A3B","calendarDialogHeader":"#303030","calendarDialogBody":"#1D1C1E","calendarSave":"#4DB6FE","calendarSaveInk":"#142A3B","calendarDialogFocus":"#4DBEFE","calendarActionBorder":"#03ABC0","calendarSaveBorder":"#4DB6FE"},"dark:emclient":{"todayBadge":"#1972E7","todayBadgeInk":"#FFFFFF","todayHeader":"#393939"},"dark:tuta":{"composeActionInk":"#FEB2B6"},"light:outlook":{"folderHover":"#D0E5FA","inactiveRow":"#E1E1E1","calendarSidebar":"#F6F6F7","calendarSidebarInk":"#26323F","calendarSurface":"#FFFFFF","calendarOff":"#FAFAFA","calendarSelection":"#D0E5FA","calendarTimeSelection":"#106CB9","calendarAction":"#106CB9","calendarActionInk":"#FFFFFF","miniSelection":"#D0E5FA","composeSurface":"#FFFFFF","contactsSurface":"#FFFFFF","tasksSurface":"#FCF9F7","tasksSidebar":"#FFFFFF","tasksRow":"#FFFFFF","tasksSelected":"#EEF6FC","tasksSelectedInk":"#242B34","folderHoverInk":"#26323F","inactiveRowInk":"#242B34","miniSelectionText":"#242B34","calendarActionBorder":"#106CB9"},"dark:outlook":{"folderHover":"#092436","inactiveRow":"#3E3E3E","calendarSidebar":"#151515","calendarSidebarInk":"#F0F0F0","calendarSurface":"#292929","calendarOff":"#202020","calendarSelection":"#0B2F4A","calendarTimeSelection":"#469EF4","calendarAction":"#10619F","calendarActionInk":"#FFFFFF","miniSelection":"#0B2F4A","composeSurface":"#292929","contactsSurface":"#292929","tasksSurface":"#13110F","tasksSidebar":"#272523","tasksRow":"#272523","tasksSelected":"#3D3B39","tasksSelectedInk":"#F2F2F2","folderHoverInk":"#F0F0F0","inactiveRowInk":"#F2F2F2","miniSelectionText":"#F2F2F2","calendarActionBorder":"#818181"}};
const y26AvatarDefaults29={"light:outlook":["#DCEAF8","#20364D"],"dark:outlook":["#193650","#ECF4FF"],"light:spark":["#1169B3","#FFFFFF"],"dark:spark":["#214D75","#F4F8FD"]};
const y26SectionActionSlots={ComposeAction:'composeAction',CalendarAction:'calendarAction',ContactsAction:'contactsAction'};
function y26Auxiliary(value,mode){return y26AuxiliaryDefaults[mode+':'+(value?.basePreset?.presetId||value?.presetId)]||{};}
function y26SectionActions(value,mode,roles) {
  const a=y26Auxiliary(value,mode),out={};
  for(const [slot,r] of Object.entries(y26SectionActionSlots)){
    const explicit=value?.['build'+slot]||value?.buildAction;
    const bg=explicit||a[r]||roles.action;
    out[r]=bg;
    out[r+'Ink']=value?.buildActionText||(explicit?y26BuildInk(bg):a[r+'Ink']||roles.actionText);
    out[r+'Border']=value?.buildActionBorder||(explicit?y26BuildInk(bg):a[r+'Border']||(!a[r]?roles.actionBorderMain:bg));
  }
  const explicit=value?.buildCalendarAction||value?.buildAction;
  out.calendarSave=explicit||a.calendarSave||out.calendarAction;
  out.calendarSaveInk=value?.buildActionText||(explicit?y26BuildInk(explicit):a.calendarSaveInk||out.calendarActionInk);
  out.calendarSaveBorder=value?.buildActionBorder||(explicit?y26BuildInk(explicit):a.calendarSaveBorder||a.calendarSave||out.calendarActionBorder);
  return out;
}
function y26CalendarPreview(value,mode,roles,split,original) {
  const classic=!value||value.basePreset?.kind==='classic';
  const altSurface=classic?(mode==='dark'?'#19181f':'#f6f5fa'):original.base;
  const altHover=classic?(mode==='dark'?'#2c2937':'#e8e4f5'):original.hoverRow;
  const calendarInk=y26SurfaceInk(value,mode,roles).primaryText||original.primaryText;
  const calendarOverride=value?.buildCalendar;
  const provider=y26ProviderCalendarDefaults[mode+':'+(value?.basePreset?.presetId||value?.presetId)]||{};
  const {miniSelection,miniSelectionText,calendarSelection,...independent}=provider;
  const raspberry=(value?.basePreset?.presetId||value?.presetId)==='infomaniak';
  const raspberryDefaults=raspberry?{
    calendarListSelectedText:'#F1F2F5',
    calendarViewText:mode==='dark'?'#67CFDB':'#006E7B',
    calendarViewLine:mode==='dark'?'#67CFDB':'#006E7B',
    calendarViewSelection:mode==='dark'?'#30383C':'#E8F5F6'
  }:{};
  return {
    miniSelection:split.splitCalendar||altHover,
    calendarListFill:split.calendarListSelected||roles.sidebarSelected,
    miniSelectionText:split.splitCalendarText||calendarInk,
    calendarSelection:calendarOverride
      ? 'color-mix(in srgb,'+calendarOverride+' 16%,'+original.base+')'
      : 'color-mix(in srgb,'+original.textAccent+' 12%,'+altSurface+')',
    calendarSelectionText:calendarInk,
    calendarViewSelection:calendarOverride
      ? 'color-mix(in srgb,'+calendarOverride+' 16%,'+altSurface+')'
      : altHover,
    calendarViewText:calendarOverride?calendarInk:original.textAccent,
    calendarViewLine:calendarOverride?y26BuildInk(calendarOverride):split.splitCalendarLine||original.textAccent,
    ...independent,
    ...(!calendarOverride&&!split.splitCalendar?raspberryDefaults:{}),
    calendarSidebar:value?.buildSidebar||provider.calendarSidebar||roles.sidebar,
    calendarSidebarInk:value?.buildSidebarText||(value?.buildSidebar?y26BuildInk(value.buildSidebar):provider.calendarSidebarInk||roles.sidebarText),
    ...(!calendarOverride&&!split.splitCalendar?Object.fromEntries(Object.entries({miniSelection,miniSelectionText,calendarSelection}).filter(([,v])=>v)):{}),
  };
}

function y26UnreadHover(value,mode,roles) {
  return !value||value.basePreset?.kind==='classic'?(mode==='dark'?'#2C2937':'#E8E4F5'):roles.hoverRow;
}
// Compute secondary text per surface, independently of the primary text overrides.
function y26SecondaryDefaults(value,mode,roles) {
  const fallback=y26SurfaceInk(value,mode,roles).secondaryText||roles.secondaryText;
  const standalone=value?.kind==='custom'&&!value.basePreset;
  return {
    list:standalone&&value.buildList?y26BuildInk(roles.list):fallback,
    // Ready-made retains the existing primary-ink Reader timestamp. Standalone
    // uses its independent secondary role and surface contrast fallback.
    reader:value?.buildReader?y26BuildInk(roles.reader):standalone?fallback:roles.primaryText
  };
}

// Default never resolves through the reduced catalogue. For standalone Custom,
 // current linked controls and legacy split choices still determine the fallback.
function y26ExtraDefault(value,mode,field,roles=y26PreviewRoles(value,mode)) {
  const slot=field.slice(5);
  if(slot==='ActionBorder')return {colour:roles.actionBorderMain,other:roles.actionBorderRail};
  if(slot==='SecondaryText'){
    const {list,reader}=y26SecondaryDefaults(value,mode,roles);
    return {colour:list,other:reader};
  }
  const [one,two]=y26ExtraSlots[slot];
  const base=value?.basePreset;
  if(base?.presetId==='infomaniak'&&slot==='Unread')return {colour:roles.unreadRow};
  if(base){
    const values=y26ExtraPresetDefaults[mode+':'+(base.classicAccent||base.presetId)].split(' ');
    const original=role=>'#'+values[y26ExtraDefaultRoles.indexOf(role)];
    return {colour:original(one),other:two?original(two):undefined};
  }
  const split=y26SplitPreview(value,mode,roles), ink=y26SurfaceInk(value,mode,roles);
  if(slot==='SelectedText'&&split.splitRowText)return {colour:split.splitRowText,other:split.splitRowText};
  if(slot==='FolderText'&&(split.splitFolderText||roles.folderInk)){
    const colour=split.splitFolderText||roles.folderInk;return {colour,other:colour};
  }
  if(slot==='SidebarFocus'&&split.splitFocusRail)return {colour:split.splitFocusRail};
  return {colour:ink[one]||roles[one],other:two?roles[two]:undefined};
}

const y26NotificationCatalogues={"NotificationBackground":"Reader","NotificationAccent":"Action","NotificationText":"ReaderText","NotificationSecondaryText":"SecondaryText","NotificationButtonBackground":"Action","NotificationButtonText":"ActionText"};
// Frozen alert-only palette from notification.css, not the message/reader roles.
const y26NotificationRecipes={"light":[["kind=signature,preset=catppuccin-latte",["EFF1F5","8839EF","4C4F69","5C5F77","EFF1F5","7C7F93"]],["kind=signature,preset=rose-pine-dawn",["FFFAF3","286983","464261","65617F","FAF4ED","797593"]],["kind=signature,preset=sunlit-yellow",["FFFFFF","F1C83D","28251C","625D4F","30291C","837B67"]],["kind=custom,palette=dune",["FFFFFB","","3A3026","655646","","9A876A"]],["kind=custom,palette=oled",["FFFFFF","","161616","565656","","777777"]],["kind=custom,palette=warm",["FFFFFB","","3B3020","68563B","","9C8354"]],["kind=custom,palette=slate",["FFFFFF","","23313F","4E6071","","77889A"]],["kind=custom,palette=juniper",["FFFFFE","","303B22","586645","","7B8A5B"]],["kind=custom,palette=neutral",["FFFFFF","","252330","615D70","","818191"]],["kind=signature,preset=marina",["FFFFFF","256E78","233B40","50666A","FFFFFF","758C90"]],["kind=custom,palette=burgundy",["FFFFFF","","42282D","6C4D53","","9D7881"]],["kind=custom,palette=espresso",["FFFDF9","","3B2B22","665345","","9C826B"]],["kind=custom,palette=graphite",["F4F4F4","","2A2C30","50545A","","6E737A"]],["kind=custom,palette=lavender",["FFFFFF","","382B41","63536C","","967DA4"]],["kind=custom,palette=midnight",["FFFFFF","","263753","50617D","","7285A9"]],["kind=custom,palette=mulberry",["FFF7F9","","422A34","684854","","9A7685"]],["kind=custom,palette=tidepool",["FFFFFF","","203D3A","476661","","668B82"]],["kind=signature,preset=atelier",["FFFFFC","986038","342B25","65574C","FFFFFF","8C7965"]],["kind=custom,palette=evergreen",["FFFFFF","","233B2A","4D6651","","6D8F77"]],["kind=signature,preset=bordeaux",["FFFDFC","91454A","402927","6A514B","FFFFFF","997C7A"]],["kind=signature,preset=nocturne",["FFFFFF","6757AA","282A40","565871","FFFFFF","7C809D"]],["kind=signature,preset=rosewood",["FFFFFF","A05076","392C36","685661","FFFFFF","967E8C"]],["kind=mail-inspired,preset=tuta",["FFFFFF","EBCDD0","332B2A","625453","632E38","927D79"]],["kind=mail-inspired,preset=zoho",["FFFFFF","2B65DE","253041","536174","FFFFFF","7787A1"]],["kind=custom,palette=terracotta",["FFFBF8","","432C23","684A3B","","9C705C"]],["kind=signature,preset=evergreen",["FFFFFD","39704E","26392C","556658","FFFFFF","768B78"]],["kind=mail-inspired,preset=apple",["FFFFFF","E7EBF0","232730","555C68","27303B","78818F"]],["kind=mail-inspired,preset=gmail",["FFFFFF","C4E7FE","243141","515E6F","18334C","738296"]],["kind=mail-inspired,preset=spark",["FFFFFF","1170BD","262D36","56616F","FFFFFF","738398"]],["kind=mail-inspired,preset=yahoo",["FFFFFF","7B2CF4","252331","5B5668","FFFFFF","827890"]],["kind=mail-inspired,preset=proton",["FFFFFF","6948E8","262838","565A6A","FFFFFF","767A8C"]],["kind=signature,preset=clay-studio",["FFFAF6","A74C29","42291F","67493B","FFFFFF","9C705E"]],["kind=signature,preset=nordic-mist",["FFFFFF","376F87","26353F","50636E","FFFFFF","718794"]],["kind=mail-inspired,preset=outlook",["FFFFFF","2269B2","242B34","526171","FFFFFF","768397"]],["kind=mail-inspired,preset=emclient",["FFFFFF","FE9303","282828","6B6B6B","161616","798597"]],["kind=mail-inspired,preset=fastmail",["FFFFFF","0769B6","202428","58636B","FFFFFF","8D9194"]],["kind=signature,preset=graphite-silk",["FFFFFF","626B75","292D32","5A6067","FFFFFF","7C848D"]],["kind=signature,preset=obsidian-gold",["FFFFFF","D2B369","292824","5E5A51","2C2519","817C6C"]],["kind=mail-inspired,preset=infomaniak",["FFFFFF","D51C60","262A34","575F6D","FFFFFF","7A8394"]],["kind=custom,accent=a0",["","55558D","","","FFFFFF",""]],["kind=custom,accent=a1",["","605A75","","","FFFFFF",""]],["kind=custom,accent=a2",["","245DA8","","","FFFFFF",""]],["kind=custom,accent=a3",["","174A8B","","","FFFFFF",""]],["kind=custom,accent=a4",["","00668D","","","FFFFFF",""]],["kind=custom,accent=a5",["","0C536A","","","FFFFFF",""]],["kind=custom,accent=a6",["","11675F","","","FFFFFF",""]],["kind=custom,accent=a7",["","176447","","","FFFFFF",""]],["kind=custom,accent=a8",["","0C6534","","","FFFFFF",""]],["kind=custom,accent=a9",["","55501A","","","FFFFFF",""]],["kind=custom,accent=a10",["","526B16","","","FFFFFF",""]],["kind=custom,accent=a11",["","8B5B14","","","FFFFFF",""]],["kind=custom,accent=a13",["","8F4318","","","FFFFFF",""]],["kind=custom,accent=a14",["","A32957","","","FFFFFF",""]],["kind=custom,accent=a15",["","8E3442","","","FFFFFF",""]],["kind=custom,accent=a16",["","883650","","","FFFFFF",""]],["kind=custom,accent=a17",["","823B72","","","FFFFFF",""]],["kind=custom,accent=a18",["","703D75","","","FFFFFF",""]],["kind=custom,accent=a19",["","6040A8","","","FFFFFF",""]],["kind=custom,accent=a20",["","454E99","","","FFFFFF",""]],["kind=custom,accent=a21",["","345C83","","","FFFFFF",""]],["kind=custom,accent=a22",["","007A91","","","FFFFFF",""]],["kind=custom,accent=a23",["","3C5E2F","","","FFFFFF",""]],["kind=custom,accent=a24",["","62601B","","","FFFFFF",""]],["kind=custom,accent=a26",["","824B2C","","","FFFFFF",""]],["kind=custom,accent=a27",["","7A3A19","","","FFFFFF",""]],["kind=custom,accent=a28",["","702543","","","FFFFFF",""]],["kind=custom,accent=a29",["","683F68","","","FFFFFF",""]],["kind=custom,accent=a30",["","763D88","","","FFFFFF",""]],["kind=custom,accent=a31",["","8A4FA8","","","FFFFFF",""]],["kind=custom,accent=a32",["","153D69","","","FFFFFF",""]],["kind=custom,accent=a33",["","126D79","","","FFFFFF",""]],["kind=custom,accent=a37",["","9C4205","","","FFFFFF",""]],["kind=custom,accent=a38",["","6A6B0B","","","FFFFFF",""]],["kind=custom,accent=a39",["","454856","","","FFFFFF",""]],["kind=custom,accent=a40",["","6D22C9","","","FFFFFF",""]],["kind=custom,accent=champagne",["","DCC8A4","","","161616",""]],["kind=custom,accent=dusty-rose",["","C9A9BE","","","161616",""]],["kind=custom,accent=muted-sage",["","A9BCA6","","","161616",""]],["kind=custom,accent=muted-peach",["","E3B89D","","","161616",""]],["kind=custom,accent=dusty-crimson",["","CC9891","","","161616",""]],["kind=custom,palette=neutral,accent=a0",["","55558D","","","",""]],["kind=custom,palette=neutral,accent=a1",["","605A75","","","",""]],["kind=custom,selection=,palette=neutral",["","","252330","615D70","","818191"]],["kind=custom,selection=,palette=graphite",["","","252330","615D70","","818191"]],["kind=custom,selection=,palette=oled",["","","252330","615D70","","818191"]],["kind=custom,selection=,palette=slate",["","","252330","615D70","","818191"]],["kind=custom,selection=,palette=midnight",["","","252330","615D70","","818191"]],["kind=custom,selection=,palette=lavender",["","","252330","615D70","","818191"]],["kind=custom,selection=,palette=tidepool",["","","252330","615D70","","818191"]],["kind=custom,selection=,palette=evergreen",["","","252330","615D70","","818191"]],["kind=custom,selection=,palette=juniper",["","","252330","615D70","","818191"]],["kind=custom,selection=,palette=warm",["","","252330","615D70","","818191"]],["kind=custom,selection=,palette=dune",["","","252330","615D70","","818191"]],["kind=custom,selection=,palette=terracotta",["","","252330","615D70","","818191"]],["kind=custom,selection=,palette=burgundy",["","","252330","615D70","","818191"]],["kind=custom,selection=,palette=mulberry",["","","252330","615D70","","818191"]],["kind=custom,selection=,palette=espresso",["","","252330","615D70","","818191"]],["kind=custom,palette=neutral,accent=soft-graphite",["","65676B","","","FFFFFF",""]],["kind=custom,palette=graphite,accent=soft-graphite",["","65676B","","","FFFFFF",""]],["kind=custom,palette=oled,accent=soft-graphite",["","65676B","","","FFFFFF",""]],["kind=custom,palette=slate,accent=soft-graphite",["","65676B","","","FFFFFF",""]],["kind=custom,palette=midnight,accent=soft-graphite",["","65676B","","","FFFFFF",""]],["kind=custom,palette=lavender,accent=soft-graphite",["","65676B","","","FFFFFF",""]],["kind=custom,palette=tidepool,accent=soft-graphite",["","65676B","","","FFFFFF",""]],["kind=custom,palette=evergreen,accent=soft-graphite",["","65676B","","","FFFFFF",""]],["kind=custom,palette=juniper,accent=soft-graphite",["","65676B","","","FFFFFF",""]],["kind=custom,palette=warm,accent=soft-graphite",["","65676B","","","FFFFFF",""]],["kind=custom,palette=dune,accent=soft-graphite",["","65676B","","","FFFFFF",""]],["kind=custom,palette=terracotta,accent=soft-graphite",["","65676B","","","FFFFFF",""]],["kind=custom,palette=burgundy,accent=soft-graphite",["","65676B","","","FFFFFF",""]],["kind=custom,palette=mulberry,accent=soft-graphite",["","65676B","","","FFFFFF",""]],["kind=custom,palette=espresso,accent=soft-graphite",["","65676B","","","FFFFFF",""]],["kind=custom,palette=neutral,accent=mist-grey",["","B2B4B8","","","000000",""]],["kind=custom,palette=graphite,accent=mist-grey",["","B2B4B8","","","000000",""]],["kind=custom,palette=oled,accent=mist-grey",["","B2B4B8","","","000000",""]],["kind=custom,palette=slate,accent=mist-grey",["","B2B4B8","","","000000",""]],["kind=custom,palette=midnight,accent=mist-grey",["","B2B4B8","","","000000",""]],["kind=custom,palette=lavender,accent=mist-grey",["","B2B4B8","","","000000",""]],["kind=custom,palette=tidepool,accent=mist-grey",["","B2B4B8","","","000000",""]],["kind=custom,palette=evergreen,accent=mist-grey",["","B2B4B8","","","000000",""]],["kind=custom,palette=juniper,accent=mist-grey",["","B2B4B8","","","000000",""]],["kind=custom,palette=warm,accent=mist-grey",["","B2B4B8","","","000000",""]],["kind=custom,palette=dune,accent=mist-grey",["","B2B4B8","","","000000",""]],["kind=custom,palette=terracotta,accent=mist-grey",["","B2B4B8","","","000000",""]],["kind=custom,palette=burgundy,accent=mist-grey",["","B2B4B8","","","000000",""]],["kind=custom,palette=mulberry,accent=mist-grey",["","B2B4B8","","","000000",""]],["kind=custom,palette=espresso,accent=mist-grey",["","B2B4B8","","","000000",""]]],"dark":[["kind=signature,preset=catppuccin-frappe",["303446","CA9EE6","C6D0F5","B5BFE2","232634","838BA7"]],["kind=signature,preset=catppuccin-macchiato",["24273A","C6A0F6","CAD3F5","A5ADCB","181926","8087A2"]],["kind=signature,preset=catppuccin-mocha",["1E1E2E","CBA6F7","CDD6F4","A6ADC8","11111B","7F849C"]],["kind=signature,preset=rose-pine",["191724","EBBCBA","E0DEF4","9894B1","191724","6E6A86"]],["kind=signature,preset=rose-pine-moon",["232136","EA9A97","E0DEF4","A4A0BC","232136","908CAA"]],["kind=signature,preset=sunlit-yellow",["202020","E8BD35","F3F1E8","C6C3B7","30291C","858176"]],["kind=custom,palette=dune",["2B2116","","F6F0E8","D5C6B2","","A08A6E"]],["kind=custom,palette=oled",["090909","","F8F8F8","BABABA","","777777"]],["kind=custom,palette=warm",["2B210F","","F7F2E2","D6C8AA","","B19D6A"]],["kind=custom,palette=slate",["172230","","EDF1F7","B9C6D7","","7A90AA"]],["kind=custom,palette=juniper",["202910","","F3F6E8","C9D2B5","","96A678"]],["kind=custom,palette=neutral",["18171D","","ECEAF2","A29FAD","","81808E"]],["kind=signature,preset=marina",["122C2E","7DD4C9","EBF7F5","B7D4D1","133A37","83AAA4"]],["kind=custom,palette=burgundy",["351A1B","","FCEDEB","DDC1C0","","B18B8B"]],["kind=custom,palette=espresso",["1F140E","","F7EFE6","D7C2AE","","A1846D"]],["kind=custom,palette=graphite",["303030","","F1F1F2","C6C7C8","","96999C"]],["kind=custom,palette=lavender",["251C30","","F4EBF8","CCBBD6","","A28CAD"]],["kind=custom,palette=midnight",["10182D","","EEF1FD","B5C1DF","","8294BF"]],["kind=custom,palette=mulberry",["30202C","","F7ECF3","D5BDCE","","AE8BA4"]],["kind=custom,palette=tidepool",["162E30","","EDF9F6","B4D0CB","","7EAAA2"]],["kind=signature,preset=atelier",["2B241F","C08858","F6EFE6","CDBFB0","282017","987F6A"]],["kind=custom,palette=evergreen",["182B1E","","EEF7EE","BED2BF","","83A388"]],["kind=signature,preset=bordeaux",["272120","D69B96","FBECEB","D9BDBB","3B1D1D","AA8987"]],["kind=signature,preset=nocturne",["1B1E31","A99BE9","EDECF7","B9BED6","25213B","8589AD"]],["kind=signature,preset=rosewood",["2D232A","D28EB1","F5EAF0","CEBEC8","372330","9D8192"]],["kind=mail-inspired,preset=tuta",["241E1E","ECA9B5","F2E9EB","CDBFC3","562B32","987B84"]],["kind=mail-inspired,preset=zoho",["242627","2B65DC","ECEDF4","BDCADE","FFFFFF","7A8FA9"]],["kind=custom,palette=terracotta",["3A261D","","F8EEE5","DEC5B4","","B08B77"]],["kind=signature,preset=evergreen",["222D25","8CC39A","ECF4EC","BBCBBC","203B29","829A85"]],["kind=mail-inspired,preset=apple",["202124","373A42","ECEEF2","B6BCC6","F0F2F6","808796"]],["kind=mail-inspired,preset=gmail",["181818","FFFFFF","E9E9E9","B7B7B7","252525","8A8A8A"]],["kind=mail-inspired,preset=spark",["202328","1973BD","ECF0F4","B9C2CE","FFFFFF","84909E"]],["kind=mail-inspired,preset=yahoo",["1C1B20","7737D0","F0ECF4","C2BACA","FFFFFF","8A799C"]],["kind=mail-inspired,preset=proton",["15141A","6B4CE0","ECEAF2","B2AFBE","FFFFFF","777385"]],["kind=signature,preset=clay-studio",["352A24","ECA07A","F8EDE4","DDC5B5","45251A","A78977"]],["kind=signature,preset=nordic-mist",["222C32","83B7C9","EDF3F5","B7C7CF","18323E","8299A6"]],["kind=mail-inspired,preset=outlook",["292929","4C92E3","F2F2F2","BFC0C3","142034","818181"]],["kind=mail-inspired,preset=emclient",["242524","FE9303","F6F6F6","BDBDBD","21190F","858D99"]],["kind=mail-inspired,preset=fastmail",["1E2022","6DB1E2","E0E3E6","A0A5AA","172C40","646D75"]],["kind=signature,preset=graphite-silk",["2D2D30","BCC0C6","F0F1F2","C3C5CA","25282D","999DA4"]],["kind=signature,preset=obsidian-gold",["1C1C19","D2B369","F2F0E9","C1BDB0","2C2519","8C8573"]],["kind=mail-inspired,preset=infomaniak",["1E1E1E","D51C60","F1F2F5","C1C3CA","FFFFFF","858992"]],["kind=custom,accent=a0",["","9696D0","","","FFFFFF",""]],["kind=custom,accent=a1",["","A49AB9","","","FFFFFF",""]],["kind=custom,accent=a2",["","83B8FF","","","161616",""]],["kind=custom,accent=a3",["","5A96D5","","","161616",""]],["kind=custom,accent=a4",["","BCE5F0","","","161616",""]],["kind=custom,accent=a5",["","5BB8DF","","","161616",""]],["kind=custom,accent=a6",["","64C9AC","","","161616",""]],["kind=custom,accent=a7",["","68C89B","","","161616",""]],["kind=custom,accent=a8",["","67DB71","","","161616",""]],["kind=custom,accent=a9",["","C6B35B","","","161616",""]],["kind=custom,accent=a10",["","C3DF70","","","161616",""]],["kind=custom,accent=a11",["","F0C05D","","","161616",""]],["kind=custom,accent=a13",["","F29A66","","","161616",""]],["kind=custom,accent=a14",["","F58ABB","","","161616",""]],["kind=custom,accent=a15",["","F28B98","","","161616",""]],["kind=custom,accent=a16",["","E88BAA","","","161616",""]],["kind=custom,accent=a17",["","E99BCF","","","161616",""]],["kind=custom,accent=a18",["","D3A0E8","","","161616",""]],["kind=custom,accent=a19",["","B6A2F2","","","161616",""]],["kind=custom,accent=a20",["","A7B1FF","","","161616",""]],["kind=custom,accent=a21",["","91B8D8","","","161616",""]],["kind=custom,accent=a22",["","65E0E8","","","161616",""]],["kind=custom,accent=a23",["","89C86C","","","161616",""]],["kind=custom,accent=a24",["","D4D06C","","","161616",""]],["kind=custom,accent=a26",["","DFA878","","","161616",""]],["kind=custom,accent=a27",["","CE6F31","","","161616",""]],["kind=custom,accent=a28",["","CC5D86","","","161616",""]],["kind=custom,accent=a29",["","CF9FCB","","","161616",""]],["kind=custom,accent=a30",["","F078CF","","","161616",""]],["kind=custom,accent=a31",["","EAB9F2","","","161616",""]],["kind=custom,accent=a32",["","75A5D6","","","161616",""]],["kind=custom,accent=a33",["","70C8D0","","","161616",""]],["kind=custom,accent=a37",["","FFB33F","","","161616",""]],["kind=custom,accent=a38",["","E3F15F","","","161616",""]],["kind=custom,accent=a39",["","B9C0D2","","","161616",""]],["kind=custom,accent=a40",["","6B4CE0","","","FFFFFF",""]],["kind=custom,accent=champagne",["","B7A17C","","","161616",""]],["kind=custom,accent=dusty-rose",["","B58EA7","","","161616",""]],["kind=custom,accent=muted-sage",["","819A83","","","161616",""]],["kind=custom,accent=muted-peach",["","BC907B","","","161616",""]],["kind=custom,accent=dusty-crimson",["","B47D78","","","161616",""]],["kind=custom,palette=neutral,accent=a0",["","55558D","","","",""]],["kind=custom,palette=neutral,accent=a1",["","605A75","","","",""]],["kind=custom,palette=graphite,accent=a0",["","","","","161616",""]],["kind=custom,palette=oled,accent=a0",["","","","","161616",""]],["kind=custom,palette=slate,accent=a0",["","","","","161616",""]],["kind=custom,palette=midnight,accent=a0",["","","","","161616",""]],["kind=custom,palette=lavender,accent=a0",["","","","","161616",""]],["kind=custom,palette=tidepool,accent=a0",["","","","","161616",""]],["kind=custom,palette=evergreen,accent=a0",["","","","","161616",""]],["kind=custom,palette=juniper,accent=a0",["","","","","161616",""]],["kind=custom,palette=warm,accent=a0",["","","","","161616",""]],["kind=custom,palette=dune,accent=a0",["","","","","161616",""]],["kind=custom,palette=terracotta,accent=a0",["","","","","161616",""]],["kind=custom,palette=burgundy,accent=a0",["","","","","161616",""]],["kind=custom,palette=mulberry,accent=a0",["","","","","161616",""]],["kind=custom,palette=espresso,accent=a0",["","","","","161616",""]],["kind=custom,palette=graphite,accent=a1",["","","","","161616",""]],["kind=custom,palette=oled,accent=a1",["","","","","161616",""]],["kind=custom,palette=slate,accent=a1",["","","","","161616",""]],["kind=custom,palette=midnight,accent=a1",["","","","","161616",""]],["kind=custom,palette=lavender,accent=a1",["","","","","161616",""]],["kind=custom,palette=tidepool,accent=a1",["","","","","161616",""]],["kind=custom,palette=evergreen,accent=a1",["","","","","161616",""]],["kind=custom,palette=juniper,accent=a1",["","","","","161616",""]],["kind=custom,palette=warm,accent=a1",["","","","","161616",""]],["kind=custom,palette=dune,accent=a1",["","","","","161616",""]],["kind=custom,palette=terracotta,accent=a1",["","","","","161616",""]],["kind=custom,palette=burgundy,accent=a1",["","","","","161616",""]],["kind=custom,palette=mulberry,accent=a1",["","","","","161616",""]],["kind=custom,palette=espresso,accent=a1",["","","","","161616",""]],["kind=custom,selection=,palette=neutral",["","","ECEAF2","A29FAD","","81808E"]],["kind=custom,selection=,palette=graphite",["","","ECEAF2","A29FAD","","81808E"]],["kind=custom,selection=,palette=oled",["","","ECEAF2","A29FAD","","81808E"]],["kind=custom,selection=,palette=slate",["","","ECEAF2","A29FAD","","81808E"]],["kind=custom,selection=,palette=midnight",["","","ECEAF2","A29FAD","","81808E"]],["kind=custom,selection=,palette=lavender",["","","ECEAF2","A29FAD","","81808E"]],["kind=custom,selection=,palette=tidepool",["","","ECEAF2","A29FAD","","81808E"]],["kind=custom,selection=,palette=evergreen",["","","ECEAF2","A29FAD","","81808E"]],["kind=custom,selection=,palette=juniper",["","","ECEAF2","A29FAD","","81808E"]],["kind=custom,selection=,palette=warm",["","","ECEAF2","A29FAD","","81808E"]],["kind=custom,selection=,palette=dune",["","","ECEAF2","A29FAD","","81808E"]],["kind=custom,selection=,palette=terracotta",["","","ECEAF2","A29FAD","","81808E"]],["kind=custom,selection=,palette=burgundy",["","","ECEAF2","A29FAD","","81808E"]],["kind=custom,selection=,palette=mulberry",["","","ECEAF2","A29FAD","","81808E"]],["kind=custom,selection=,palette=espresso",["","","ECEAF2","A29FAD","","81808E"]],["kind=custom,palette=neutral,accent=soft-graphite",["","96989C","","","000000",""]],["kind=custom,palette=graphite,accent=soft-graphite",["","96989C","","","000000",""]],["kind=custom,palette=oled,accent=soft-graphite",["","96989C","","","000000",""]],["kind=custom,palette=slate,accent=soft-graphite",["","96989C","","","000000",""]],["kind=custom,palette=midnight,accent=soft-graphite",["","96989C","","","000000",""]],["kind=custom,palette=lavender,accent=soft-graphite",["","96989C","","","000000",""]],["kind=custom,palette=tidepool,accent=soft-graphite",["","96989C","","","000000",""]],["kind=custom,palette=evergreen,accent=soft-graphite",["","96989C","","","000000",""]],["kind=custom,palette=juniper,accent=soft-graphite",["","96989C","","","000000",""]],["kind=custom,palette=warm,accent=soft-graphite",["","96989C","","","000000",""]],["kind=custom,palette=dune,accent=soft-graphite",["","96989C","","","000000",""]],["kind=custom,palette=terracotta,accent=soft-graphite",["","96989C","","","000000",""]],["kind=custom,palette=burgundy,accent=soft-graphite",["","96989C","","","000000",""]],["kind=custom,palette=mulberry,accent=soft-graphite",["","96989C","","","000000",""]],["kind=custom,palette=espresso,accent=soft-graphite",["","96989C","","","000000",""]],["kind=custom,palette=neutral,accent=mist-grey",["","52545A","","","FFFFFF",""]],["kind=custom,palette=graphite,accent=mist-grey",["","52545A","","","FFFFFF",""]],["kind=custom,palette=oled,accent=mist-grey",["","52545A","","","FFFFFF",""]],["kind=custom,palette=slate,accent=mist-grey",["","52545A","","","FFFFFF",""]],["kind=custom,palette=midnight,accent=mist-grey",["","52545A","","","FFFFFF",""]],["kind=custom,palette=lavender,accent=mist-grey",["","52545A","","","FFFFFF",""]],["kind=custom,palette=tidepool,accent=mist-grey",["","52545A","","","FFFFFF",""]],["kind=custom,palette=evergreen,accent=mist-grey",["","52545A","","","FFFFFF",""]],["kind=custom,palette=juniper,accent=mist-grey",["","52545A","","","FFFFFF",""]],["kind=custom,palette=warm,accent=mist-grey",["","52545A","","","FFFFFF",""]],["kind=custom,palette=dune,accent=mist-grey",["","52545A","","","FFFFFF",""]],["kind=custom,palette=terracotta,accent=mist-grey",["","52545A","","","FFFFFF",""]],["kind=custom,palette=burgundy,accent=mist-grey",["","52545A","","","FFFFFF",""]],["kind=custom,palette=mulberry,accent=mist-grey",["","52545A","","","FFFFFF",""]],["kind=custom,palette=espresso,accent=mist-grey",["","52545A","","","FFFFFF",""]]]};
function y26NotificationColours(value,mode,legacyAccent,defaultsOnly=false) {
  const base=value?.basePreset;
  const kind=base?.kind||value?.kind;
  const classicAccent=base?.classicAccent||legacyAccent;
  const classic=classicAccent==='lavender'?'#605A75':'#55558D';
  const colours=mode==='dark'
    ? ['#19181F',classic,'#F1EEF6','#C1BBD0','#FFFFFF','#514C60']
    : ['#F6F5FA',classic,'#252330','#615D70','#FFFFFF','#D5D1DF'];
  if(kind&&kind!=='classic'){
    const markers={kind,preset:base?.presetId||value.presetId,palette:value.paletteId,accent:value.accentId};
    if(kind==='custom'&&y26SplitFields.some(k=>value[k]))markers.selection=value.selectionId||'palette';
    for(const [selector,roles] of y26NotificationRecipes[mode]){
      if(selector.split(',').every(pair=>{
        const [k,v]=pair.split('=');
        return v?markers[k]===v:Boolean(markers[k]);
      }))roles.forEach((hex,i)=>{if(hex)colours[i]='#'+hex;});
    }
  }
  const [surface,accent,text,muted,ink,line]=colours;
  const defaults={NotificationBackground:surface,NotificationAccent:accent,NotificationText:text,
    NotificationSecondaryText:muted,NotificationButtonBackground:accent,NotificationButtonText:ink,
    NotificationDivider:line};
  if(!defaultsOnly&&kind!=='application'&&value?.kind==='custom'){
    for(const role of Object.keys(y26NotificationCatalogues))if(value['build'+role])defaults[role]=value['build'+role];
  }
  return defaults;
}

// Resolve initials from the unchanged palette, never from current surface edits.
function y26BuildAvatar(value,mode,selected,legacy) {
  const override=value?.[selected?'buildAvatarSelected':'buildAvatar'];
  if(override)return [override,y26BuildInk(override)];
  const base=value?.basePreset;
  if(!value||base?.kind==='classic')return mode==='dark'?['#403A50','#F7F2FF']:['#E2DEEC','#3D324E'];
  const standalone=value.kind==='custom'&&!base;
  const original=standalone?{kind:'custom',paletteId:value.paletteId,accentId:value.accentId}:
    base?{kind:base.kind,presetId:base.presetId}:value;
  const r=y26PreviewRoles(original,mode,legacy,true);
  const preserved=y26AvatarDefaults29[mode+':'+(base?.presetId||value?.presetId)];if(preserved)return preserved;
  return standalone?(selected?[r.list,r.primaryText]:[r.selectedRow,r.selectedText]):[r.sidebarSelected,r.sidebarSelectedText];
}

function y26LivePanel(get) {
  const panel = get('lpPanel');
  if (!panel) return ()=>{};
  const stage = get('lpStage'), view = get('lpView'), cards = get('sample');
  const pages = Array.from(stage.querySelectorAll('[data-page]'));
  const heading = {mail:'Inbox',table:'Inbox',reader:'Reader',readerEmpty:'Reader',compose:'New message',calendar:'This week',eventEditor:'New event',tasks:'Tasks',contacts:'Contacts',notifications:'New mail alert'};
  function showPage() {
    for (const page of pages) page.hidden = page.dataset.page !== view.value;
    stage.dataset.view = view.value;
    const filter=get('lpQuickFilter'), field=stage.querySelector?.('.lp-filter-field');
    const open=filter?.getAttribute('aria-expanded')==='true' && ['mail','table'].includes(view.value);
    if(field)field.hidden=!open;
    get('lpHeading').textContent = heading[view.value];
  }
  get('lpQuickFilter')?.addEventListener('click',e=>{
    const button=e.currentTarget;
    button.setAttribute('aria-expanded',String(button.getAttribute('aria-expanded')!=='true'));
    showPage();
  });
  const messageRows = page => [...page.children].filter(row=>row.tagName==='DIV');
  function selectPreviewRow(row) {
    const index=messageRows(row.parentElement).indexOf(row);
    // Cards and Table show the same sample messages, with one selection.
    for(const page of pages.filter(p=>['mail','table'].includes(p.dataset.page))){
      messageRows(page).forEach((sample,i)=>{
        sample.classList.toggle('lp-picked',i===index);
        sample.setAttribute('aria-selected',String(i===index));
        sample.tabIndex=i===index?0:-1;
      });
    }
  }
  stage.addEventListener('keydown',e=>{
    if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key)||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey)return;
    const row=e.target?.closest?.('[data-page="mail"] > div,[data-page="table"] > div');
    if(!row)return;
    const rows=messageRows(row.parentElement);
    const index=rows.indexOf(row);
    const next=e.key==='Home'?0:e.key==='End'?rows.length-1:Math.max(0,Math.min(rows.length-1,index+(e.key==='ArrowDown'?1:-1)));
    e.preventDefault();
    selectPreviewRow(rows[next]);
    rows[next].focus();
  });
  stage.addEventListener('click',e=>{
    const row=e.target?.closest?.('[data-page="mail"] > div,[data-page="table"] > div');
    if(!row)return;
    selectPreviewRow(row);
    row.focus();
  });
  view.addEventListener('change',showPage);
  showPage();
  let current;
  function paint() {
    if (!current) return;
    const {value,mode,caption} = current;
    const legacy = get('accent')?.value;
    const roles = y26PreviewRoles(value,mode,legacy);
    const original=value?.kind==='custom'?y26PreviewRoles(value.basePreset?{kind:'custom',paletteId:value.paletteId,accentId:value.accentId,basePreset:value.basePreset}:{kind:'custom',paletteId:value.paletteId,accentId:value.accentId},mode,legacy):roles;
    // Mail-only interaction changes must not leak into auxiliary previews.
    const rawOriginal=value?.kind==='custom'
      ? y26PreviewRoles({kind:'custom',paletteId:value.paletteId,accentId:value.accentId,...(value.basePreset?{basePreset:value.basePreset}:{})},mode,legacy,true)
      : y26PreviewRoles(value,mode,legacy,true);
    const aux=Object.fromEntries(['list','readRow','hoverRow','selectedRow','selectedHover','selectedText','selectedSecondary'].map(k=>['aux'+k[0].toUpperCase()+k.slice(1),rawOriginal[k]]));

    const split=y26SplitPreview(value,mode,roles);
    const secondary=y26SecondaryDefaults(value,mode,roles);
    const calendar=y26CalendarPreview(value,mode,roles,split,rawOriginal);
    const unreadHover=y26UnreadHover(value,mode,roles);
    const auxiliary=y26Auxiliary(value,mode);
    const previewRoles={...roles,...aux,...y26SurfaceInk(value,mode,roles),unreadHover,...auxiliary,...y26SectionActions(value,mode,roles)};
    if(value?.buildSidebar){if(auxiliary.tasksSidebar)previewRoles.tasksSidebar=value.buildSidebar;if(auxiliary.contactsSidebar)previewRoles.contactsSidebar=value.buildSidebar;}
    if(value?.buildSidebarText&&auxiliary.contactsSidebarInk)previewRoles.contactsSidebarInk=value.buildSidebarText;
    const providerIcon=y26ProviderIconDefaults[mode+':'+(value?.basePreset?.presetId||value?.presetId)];
    if(providerIcon&&!value?.buildSidebar&&!value?.buildIcons)previewRoles.sidebarIconContrast=providerIcon;
    if(!value||value.basePreset?.kind==='classic'){
      previewRoles.sidebarIconContrast ||= mode==='dark'?'#B0ADBA':'#686477';
      const base=value?.basePreset?value:{basePreset:{kind:'classic',classicAccent:legacy==='lavender'?'lavender':'indigo'}};
      for(const key of ['SidebarDivider','ControlBorder']){
        previewRoles[key[0].toLowerCase()+key.slice(1)]=y26ExtraDefault(base,mode,'build'+key,roles).colour;
      }
    }
    for (const node of [stage,cards]) {
      if (!node) continue;
      node.dataset.themeMode = mode;
      const effect=y26HoverEffect(value,mode);
      if(effect)node.dataset.hoverEffect=effect;else delete node.dataset.hoverEffect;
      if((value?.basePreset?.presetId||value?.presetId)==='infomaniak')node.dataset.raspberryCalendar='true';else delete node.dataset.raspberryCalendar;
      const base=value?.basePreset;
      node.dataset.themeKind=base?(base.kind==='classic'?'legacy':base.kind):(value?.kind||'legacy');
      if(mode==='light'&&(base?.presetId||value?.presetId)==='fastmail')node.dataset.fastmailLight='true';else delete node.dataset.fastmailLight;
      if(value?.buildCalendar)node.dataset.builtCalendar='true';else delete node.dataset.builtCalendar;

      if(value?.buildList)node.dataset.builtListSurface='true';else delete node.dataset.builtListSurface;
      if(base&&(value.buildList||value.buildText))node.dataset.seededList='true';else delete node.dataset.seededList;
      if(base&&(value.buildReader||value.buildReaderText))node.dataset.seededReader='true';else delete node.dataset.seededReader;
      if(roles.iconColour)node.dataset.builtIcons='true';else{delete node.dataset.builtIcons;node.style.removeProperty?.('--lp-iconColour');}
      for(const [selected,slot] of [[false,'avatarIdle'],[true,'avatarSelected']]){
        const [bg,ink]=y26BuildAvatar(value,mode,selected,legacy);
        node.style.setProperty('--lp-'+slot,bg);
        node.style.setProperty('--lp-'+slot+'Ink',ink);
      }
      for(const role of ['folderFill','folderInk','sidebarIconContrast'])if(!previewRoles[role])node.style.removeProperty?.('--lp-'+role);
      for(const slot of [...Object.keys(y26ExtraSlots),'Focus','ActionBorder']){
        const prop='--lp-custom'+slot, colour=value?.['build'+slot];
        const flag='extra'+slot;
        if(colour){node.style.setProperty(prop,colour);node.dataset[flag]='true';}
        else{node.style.removeProperty?.(prop);delete node.dataset[flag];}
      }
      for(const surface of ['sidebar','list','reader']){
        const prop=surface+'Contrast';
        const flag='built'+surface[0].toUpperCase()+surface.slice(1);
        if(roles[prop])node.dataset[flag]='true';
        else{delete node.dataset[flag];node.style.removeProperty?.('--lp-'+prop);}
      }
      for(const role of ['folderHover','folderHoverInk','inactiveRow','inactiveRowInk','calendarSidebar','calendarSidebarInk','calendarTime','calendarOff','todayBadge','todayHeader','calendarTimeSelection','calendarDialogHeader','calendarDialogBody','calendarDialogFocus','composeSurface','contactsSurface','contactsSidebar','contactsSidebarInk','contactsSelected','contactsSelectedInk','contactsHover','contactsHoverInk','tasksSurface','tasksSidebar','tasksRow','tasksSelected','tasksSelectedInk'])node.style.removeProperty?.('--lp-'+role);
      if((value?.basePreset?.presetId||value?.presetId)==='outlook')node.dataset.outlookPalette='true';else delete node.dataset.outlookPalette;
      for (const [key,colour] of Object.entries(previewRoles)) node.style.setProperty('--lp-'+key,colour);
      for(const key of ['miniToday','miniTodayInk','todaySurface','calendarSurface','calendarGrid'])node.style.removeProperty('--lp-'+key);
      if(calendar.calendarSurface)node.dataset.providerCalendar='true';else delete node.dataset.providerCalendar;
      if(calendar.calendarGrid&&value?.buildDivider)calendar.calendarGrid=value.buildDivider;
      for(const [key,colour] of Object.entries({...calendar,listSecondary:secondary.list,readerSecondary:secondary.reader}))node.style.setProperty('--lp-'+key,colour);
      if(split.splitRow)node.dataset.splitColours='true'; else delete node.dataset.splitColours;
      for(const key of ['splitRow','splitRowText','splitRowHover','splitFolder','splitFolderText','splitCalendar','splitCalendarText','calendarListSelected','calendarListSelectedText','splitSelectionLine','splitCalendarLine','splitFocus','splitFocusRail']) {
        if(split[key])node.style.setProperty('--lp-'+key,split[key]);
        else node.style.removeProperty?.('--lp-'+key);
      }
    }
    if(cards){
      for(const [selected,slot] of [[false,'avatarBackground'],[true,'selectedAvatarBackground']]){
        const [bg,ink]=y26BuildAvatar(value,mode,selected,legacy);
        cards.style.setProperty('--lp-'+slot,bg);
        cards.style.setProperty('--lp-'+slot.replace('Background','Text'),ink);
      }
    }
    stage.dataset.readerActionsMode = get('readerActionsMode')?.value === 'icon' ? 'icon' : 'iconText';
    get('lpCaption').textContent = caption + (value ? '' : legacy === 'lavender' ? ' · Muted Lavender' : ' · Dusty Indigo');
    const notice = get('lpNotifications');
    if(notice){
      notice.dataset.notificationStyle=get('notificationStyle')?.value==='application'?'application':'custom';
      for(const [role,hex] of Object.entries(y26NotificationColours(value,mode,legacy))){
        notice.style.setProperty('--lp-'+role,hex);
      }
    }
    panel.hidden = false;
  }
  // General preferences and theme drafts have independent save/reset paths.
  if (typeof document !== 'undefined') y26RefreshPanel = paint;
  return (value,mode,caption)=>{current={value,mode,caption};paint();};
}
async function y26ThemeChooser(form) {
  const get = id => document.getElementById(id);
  const fields = get('themeFields'), mode = get('themeMode'), group = get('themeGroup');
  const hasBuildUI = () => get('themeBuild')?.tagName === 'FIELDSET';
  const message = get('themeMessage'), save = get('themeSave'), customizeButton=get('themeCustomize');
  const hostScheme = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  let busy = false, saved, hostMode = null, modeRequest = 0;
  const savedCustom={};
  async function readHostMode() {
    try {
      const value = await browser.modernMail?.getHostThemeMode?.();
      if (value === 'light' || value === 'dark') return value;
    } catch { /* Fall back to the options document if there is no native mail window. */ }
    return hostScheme ? (hostScheme.matches ? 'dark' : 'light') : null;
  }
  async function refreshHostMode() {
    const request = ++modeRequest;
    const value = await readHostMode();
    if (request !== modeRequest) return;
    if (!saved || !value) return;
    hostMode = value;
    if (mode.value !== value) {
      mode.value = value;
      render();
    } else status();
  }
  const drafts = {};
  const updatePanel = y26LivePanel(get);
  get('notificationStyle')?.addEventListener('change',()=>{if(saved)status();});
  for(const section of get('themeBuild')?.querySelectorAll('[data-preview-view]')||[]){
    section.addEventListener('toggle',()=>{
      if(!section.open||get('themeBuild').hidden)return;
      const view=get('lpView');
      if(view.value===section.dataset.previewView)return;
      view.value=section.dataset.previewView;
      view.dispatchEvent(new Event('change',{bubbles:true}));
    });
  }
  const key = () => y26ModeKey(mode.value);
  function draft(value) {
    return {kind:value?.kind || 'legacy',
      readyKind:value?.kind==='custom' ? (value.basePreset?.kind==='classic'?'legacy':value.basePreset?.kind||'legacy') : value?.kind || 'legacy',
      ...(value?.basePreset?{basePreset:value.basePreset}:{}),
      'mail-inspired':value?.kind === 'mail-inspired' ? value.presetId : value?.basePreset?.kind==='mail-inspired'?value.basePreset.presetId:y26SelectionIds.mail[0],
      signature:value?.kind === 'signature' ? value.presetId : value?.basePreset?.kind==='signature'?value.basePreset.presetId:y26SelectionIds.signature[0],
      custom:value?.paletteId || 'neutral', accent:value?.accentId || 'a0',
      ...Object.fromEntries([...y26SplitFields,...y26BuildKeys].filter(k=>value?.[k]).map(k=>[k,value[k]]))};
  }
  function selection(d) {
    if (d.kind === 'legacy') return null;
    const result = y26Selection(d.kind === 'custom'
      ? {kind:d.kind, paletteId:d.custom, accentId:d.accent,notificationVersion:1,...(d.basePreset?{basePreset:d.basePreset}:{}),...Object.fromEntries([...y26SplitFields,...y26BuildKeys].filter(k=>d[k]).map(k=>[k,d[k]]))}
      : {kind:d.kind, presetId:d[d.kind]});
    if (!result) throw new TypeError('Invalid selection');
    return result;
  }
  const dirty = k => JSON.stringify(selection(drafts[k])) !== JSON.stringify(saved[k] || null);
  function status() {
    const changed = dirty(key());
    save.disabled = get('themeUndo').disabled = !changed;
    const reset=get('themeReset');
    reset.disabled = drafts[key()].kind === 'legacy';
    if(hasBuildUI()){reset.hidden=drafts[key()].kind!=='custom';reset.textContent='Restore defaults';reset.disabled=!y26BuildKeys.some(k=>drafts[key()][k])&&!y26SplitFields.some(k=>drafts[key()][k])&&drafts[key()].custom==='neutral'&&drafts[key()].accent==='a0';}
    const label = mode.value === 'light' ? 'Light' : 'Dark';
    save.textContent = 'Save ' + mode.value + ' theme';
    const d = drafts[key()];
    if(customizeButton){
      customizeButton.hidden=d.kind==='custom'||!hasBuildUI();
      if(!customizeButton.hidden){
        const title=d.kind==='legacy'?'Modernbird Classic':y26Samples[d.kind][d[d.kind]][1]||y26Samples[d.kind][d[d.kind]][0];
        customizeButton.setAttribute('aria-label','Customize '+title);
      }
    }
    const notice = get('themeModeNotice');
    const otherLabel=mode.value==='dark'?'Light':'Dark';
    get('themeActiveMode').textContent=label+' mode';
    notice.hidden=false;
    notice.textContent=otherLabel+' themes are available when the application is in '+otherLabel+' mode.'
      +(dirty(y26ModeKey(otherLabel.toLowerCase()))?' Return to '+otherLabel+' mode to resume your unsaved draft.':'');
    const name = d.kind === 'legacy' ? (hasBuildUI()?'Modernbird Classic':'Original') :
      d.kind==='custom'&&hasBuildUI()?(d.basePreset?'Build your own · '+baseLabel(d.basePreset):'Build your own'):
      (y26Samples[d.kind][d[d.kind]][1] || y26Samples[d.kind][d[d.kind]][0]) + (d.kind === 'custom' ? ' · ' + y26Samples.accent[d.accent] : '');
    const selected=selection(d);
    updatePanel(selected,mode.value,label + ' · ' + name + (changed ? ' · Unsaved' : ''));
    const contrastNote=get('themeBuildContrast');
    if(contrastNote){
      const warnings=[];
      if(selected?.kind==='custom'){
        const roles=y26PreviewRoles(selected,mode.value),split=y26SplitPreview(selected,mode.value,roles);
        const sections=y26SectionActions(selected,mode.value,roles);
        const alert=get('notificationStyle')?.value==='application'?null:y26NotificationColours(selected,mode.value);
        for(const [colour,backgrounds,caption,min=4.5] of [
          [roles.listContrast||roles.primaryText,[roles.readRow,selected.buildUnread||roles.unreadRow,selected.buildHover||roles.hoverRow],'Message list text'],
          [roles.readerContrast||roles.primaryText,[roles.reader],'Reader text'],
          [roles.sidebarContrast||roles.sidebarText,[roles.sidebar],'Sidebar text'],
          [roles.iconColour||roles.sidebarIconContrast||roles.sidebarMuted,[roles.sidebar],'Sidebar icons',3],
          [selected.buildSecondaryText||y26SecondaryDefaults(selected,mode.value,roles).list,[roles.readRow,selected.buildUnread||roles.unreadRow,selected.buildHover||roles.hoverRow],'Message list secondary text'],
          [selected.buildSecondaryText||y26SecondaryDefaults(selected,mode.value,roles).reader,[roles.reader],'Reader secondary text'],
          [selected.buildSelectedText||split.splitRowText||roles.selectedText,[split.splitRow||roles.selectedRow,split.splitRowHover||roles.selectedHover],'Selected message text'],
          [selected.buildFolderText||split.splitFolderText||roles.folderInk||roles.sidebarSelectedText,[split.splitFolder||roles.folderFill||roles.sidebarSelected],'Selected folder text'],
          [selected.buildActionText||roles.actionText,[roles.action],'Primary button text'],
          ...['composeAction','calendarAction','calendarSave','contactsAction'].map(role=>[sections[role+'Ink'],[sections[role]],({composeAction:'Compose',calendarAction:'Calendar',calendarSave:'Event editor',contactsAction:'Contacts'})[role]+' button text']),
          ...(alert?[
            [alert.NotificationText,[alert.NotificationBackground],'Notification text'],
            [alert.NotificationSecondaryText,[alert.NotificationBackground],'Notification secondary text'],
            [alert.NotificationButtonText,[alert.NotificationButtonBackground],'Notification button text'],
            [alert.NotificationAccent,[alert.NotificationBackground],'Notification accent',3],
            [alert.NotificationDivider,[alert.NotificationBackground],'Notification divider',3]
          ]:[])
        ]){
          if(colour&&backgrounds.some(bg=>{
            const l=y26BuildLuminance(colour), b=y26BuildLuminance(bg);
            return (Math.max(l,b)+.05)/(Math.min(l,b)+.05)<min;
          }))warnings.push(caption);
        }
      }
      contrastNote.hidden=!warnings.length;
      contrastNote.textContent=warnings.length?'Low contrast on a preview surface: '+warnings.join(', ')+'. Your colours will be kept.':'';
    }
    const other = mode.value === 'light' ? 'dark' : 'light';
    message.textContent = label + ' · ' + name + (changed ? ' - Unsaved changes' : ' - Current preference') +
      (dirty(y26ModeKey(other)) ? ' · Unsaved ' + other + ' theme' : '');
  }
  function paint(node, colours) {
    ['--rail','--mail','--paper','--row','--cta','--ink','--folder'].forEach((k,i)=>node.style.setProperty(k,colours[i]));
  }
  function baseLabel(base){
    return base.kind==='classic'?'Modernbird Classic':y26Samples[base.kind][base.presetId][1]||y26Samples[base.kind][base.presetId][0];
  }
  function customize(){
    const k=key(),d=drafts[k];
    if(busy||d.kind==='custom')return;
    const basePreset=d.kind==='legacy'
      ? {version:1,kind:'classic',classicAccent:get('accent')?.value==='lavender'?'lavender':'indigo'}
      : {version:1,kind:d.kind,presetId:d[d.kind]};
    drafts[k]=draft({kind:'custom',paletteId:'neutral',accentId:'a0',basePreset});
    render();group.focus();
  }
  function readyAvailable(kind,id) {
    return kind==='legacy'||(kind==='signature'&&y26ReadyThemes[mode.value].includes(id));
  }
  function grid(collection, target) {
    const d = drafts[key()], isAccent = collection === 'accent';
    target.replaceChildren();
    const entries = collection === 'ready'
      ? [['legacy','original',[hasBuildUI()?'Modernbird Classic':'Original','']],
          ...['mail-inspired','signature'].flatMap(k=>Object.entries(y26Samples[k]).filter(([id])=>readyAvailable(k,id)||(d.kind===k&&d[k]===id)).map(([id,item])=>[k,id,item]))
            .sort((a,b)=>(a[2][1]||a[2][0]).localeCompare(b[2][1]||b[2][0],'en'))]
      : Object.entries(y26Samples[collection]).map(([id,item])=>[collection,id,item]);
    for (const [kind,id,item] of entries) {
      const create = tag => document.createElement(tag);
      const card = create('label'), radio = create('input'), title = create('span'), art = create('span');
      card.className = 't-card';
      radio.type = 'radio';
      radio.name = isAccent ? 'themeAccent' : 'themePalette';
      radio.value = collection === 'ready' ? kind === 'legacy' ? 'original' : kind+':'+id : id;
      radio.checked = collection === 'ready' ? d.kind===kind && (kind==='legacy'||d[kind]===id) : d[collection]===id;
      title.textContent = isAccent ? item : item[1] || item[0];
      if(collection==='ready'&&!readyAvailable(kind,id)){
        const note=create('small');note.textContent='Retained selection';title.append(note);
        card.dataset.retainedSelection='true';
      }
      if (!isAccent && item[1]) {
        const note = create('small');
        note.textContent = item[0];
        title.append(note);
      }
      art.setAttribute('aria-hidden','true');
      art.className = isAccent ? 't-dot' : kind==='custom' ? 't-art t-art-surface' : 't-art';
      if (!isAccent) art.append(create('span'),create('span'),create('span'));
      const original = kind==='legacy' ? y26PreviewRoles(null,mode.value,get('accent')?.value) : null;
      paint(art, original ? ['sidebar','list','reader','selectedRow','action','secondaryText','sidebarSelected'].map(k=>original[k])
        : isAccent ? y26Sample('custom',d.custom,mode.value,id) : y26Sample(kind,id,mode.value,kind==='custom'?'a0':d.accent));
      radio.addEventListener('change',()=>{
        if (!radio.checked || busy) return;
        if (collection === 'ready') {
          const wasRetired=!readyAvailable(d.kind,d[d.kind]);
          d.readyKind = d.kind = kind; if(kind!=='legacy')d[kind]=id;
          if(wasRetired&&readyAvailable(kind,id)){grid('ready',target);target.querySelector('input:checked')?.focus();}
        }
        else d[collection] = id;
        if (isAccent) grid('custom',get('themeGrid'));
        if (collection === 'custom') {
          if(get('themeAccentSelect')){d.selectionId ||= 'palette';
          fillColourControls(d);}
          else grid('accent',get('accentGrid'));
        }
        status();
      });
      card.append(radio,art,title);
      target.append(card);
    }
  }

  const colourFields=[
    ['themeSelectionSelect','selectionId','palette','Match palette'],
    ['themeAccentSelect','accent',null,null],
    ['themeFolderSelect','folderSelectionId','selection','Follow selection'],
    ['themeCalendarSelect','calendarSelectionId','selection','Follow selection'],
    ['themeFocusSelect','focusId','accent','Follow accent']
  ];
  const buildSlots={Sidebar:'sidebar',List:'list',Reader:'reader',Selection:'selectedRow',Folder:'sidebarSelected',Calendar:'sidebarSelected',Focus:'focusMain',Action:'action',Text:'primaryText',ReaderText:'primaryText',SidebarText:'sidebarText',Icons:'sidebarMuted',Divider:'divider'};
  const buildSources={
    Sidebar:['sidebar'],List:['list'],Reader:['reader'],Selection:['selectedRow'],
    Avatar:['selectedRow'],AvatarSelected:['list'],Folder:['sidebarSelected'],Calendar:['sidebarSelected'],Focus:['focusMain'],
    Action:['action'],Text:['primaryText'],ReaderText:['primaryText'],
    SidebarText:['sidebarText'],Icons:['sidebarMuted'],Divider:['divider']
  };
  const buildCatalogueCache={};
  // Final owner-supplied palette CSV: SHA-256 a87a7288e1d309d2cedf402bab59f9a11acc459618ed0f1fd2380caded86051b.
  // Each space-delimited group is retained RGB first, followed by its removed aliases.
  // Scope is one role and one mode; this never normalizes stored or preset RGB values.
  const finalColourGroups={
    "dark:Action":"1973BD 2D65C2 373A42 4C92E35A96D5 52545A 55558D 5BB8DF 605A75 64C9AC 65E0E8 67DB71 68C89B 6B4CE0 70C8D0 75ADDD75A5D6 7737D0 7DD4C9 819A83 83B7C9 83B8FF 89C86C 8CC39A 91B8D8 9696D0 96989C 974552 A49AB9 A7B1FF A99BE9B6A2F2 B47D78 B58EA7 B7A17C B9C0D2 BC907B BCC0C6 BCE5F0 C08858 C3DF70 C6B35B CC5D86 CE6F31 CF9FCB D28EB1 D2B369 D3A0E8 D4D06C D51C60 D9948E DFA878 E29339 E3F15F E88BAA E99BCF EAB9F2 ECA07AF29A66 F078CF F0C05D F28B98 F2F2F2 F58ABB FFB33F",
    "dark:Avatar":"163451203D5A 1C60AE 214963304A59 2263652E5C5C 292929 293F6327396B 304258 315A3C 333C48 353449 365441 3B3A61 434343484A4C46484B 445728 453C2A 46485E 492B66 4E343A 4F3A25 513760 52545A 55558D 594014 5A3B4E57394D 5B3829 605A75 63452F 6B3A2870432F 6B4CE0 713D3D713437 96989C",
    "dark:AvatarSelected":"050505 0B2122102325 1110161D1D2015171B15141A18171D18171B 1316260B1126 161C26101B29 171F19111B14141B0C 1919161E1E1E 1B22271D20251C1E22 1F1726 1F1B1C181818150E0A 201C191E170F1D160A 241B21241620 242426272727222222 251414281113 2E211C301C14",
    "dark:Calendar":"193650 214D75 272727 273D75 2862672A6060 292831 303047 343C4C363F4A 34583D 353A62 382A4B 383329 384C6B354B64 394D3C 394F5C 3D2C32 414954 444444 46485E 485D2B 4A4D5252555752545A 513747 533960 55558D 564030533D29 5A96D5 5BB8DF 605A75 64C9AC 654712 65E0E8 67455D 67DB71 68C89B 6B4CE0 70C8D0 733637723436 734C39 75412D78462F 75A5D6 819A83 83B8FF 89C86C 91B8D8 96989C A7B1FF B47D78 B58EA7 B6A2F2 B7A17C B9C0D2 BC907B BCE5F0 C3DF70 C6B35B CC5D86 CE6F31 CF9FCB D3A0E8 D4D06C DFA878 E3F15F E88BAA E99BCF EAB9F2 F078CF F0C05D F28B98 F29A66 F58ABB FFB33F",
    "dark:Divider":"292929 2E2C3635323E36313D 3152542A4B4D 34394E293554 3440532C3B50 35463A2E4635 36362E 373D453B3E433D434C3B3E45 3838383A3A3A363638 38472B 3D4B54 3E3235 40352B412F20 412D21 43331A 444447474849 463452 47343F4B3546 542F2F532B2D 5D4032593B2E",
    "dark:Focus":"5A96D5 5BB8DF 5D5D5D636363656565646464 64C9AC 65E0E8 67DB71 68C89B 6B6B6B7070706F6F6F6A6A6A6E6E6E6C6C6C 70C8D0 75A5D6 797979737373 819A83 83B5FA8AB9F085B9F29BC0FF83B8FF 89C86C 91B8D8 91C5F48BBFFC94C4F1 9696D0 96989C 9BD3E4 A49AB9 A7B1FF A89AFB A9DBB4 AD56F4 B0E8DA B47D78 B58EA7 B7A17C B9C0D2 BC907B BCE5F0 C3B6FF C3DF70 C6B35B C7A8FFB6A2F2 CC5D86 CE6F31 CF9FCB D3A0E8 D4D06C DCE0E6 DFA878 E3F15F E99BCF EAB9F2 ECA9B5 ECC0D8 F078CF F0C05D F0D38B F19ABEF58ABBE88BAA F1C398 F28B98 F29A66 F2C0BB F8C3A4 FFB33F",
    "dark:Folder":"193650 214D75 272727 273D75 2862672A6060 292831 303047 343C4C363F4A 34583D 353A62 382A4B 383329 384C6B354B64 394D3C 394F5C 3D2C32 414954 444444 46485E 485D2B 4A4D5252555752545A 513747 533960 55558D 564030533D29 5A96D5 5BB8DF 605A75 64C9AC 654712 65E0E8 67455D 67DB71 68C89B 6B4CE0 70C8D0 733637723436 734C39 75412D78462F 75A5D6 819A83 83B8FF 89C86C 91B8D8 96989C A7B1FF B47D78 B58EA7 B6A2F2 B7A17C B9C0D2 BC907B BCE5F0 C3DF70 C6B35B CC5D86 CE6F31 CF9FCB D3A0E8 D4D06C DFA878 E3F15F E88BAA E99BCF EAB9F2 F078CF F0C05D F28B98 F29A66 F58ABB FFB33F",
    "dark:Icons":"000000 A29FAD B5B2C2C1B9CB B7B7B7BBBCC1C0C0C0 B7C5D9B9C6E7 BCB9AE BDCAD1BBC4CFBCC5D0 BDCDBDC1D8C3 C0DED8C1DDD7 C1C3CABFC6CFC9CACCC6C9CDBBC0CA C3C6DABFCBDD D0D9BC D2C0B0D9C7AC D2C3C7D0BCC8 D5BDDF E0C5D8 E4C6C3E8C6C4 E9D4A3 EACAB8F0D5C1EBCFBC FFFFFF",
    "dark:List":"050505 0B2122102325 11101615141A18171D18171B 1316260B1126 141B0C 150E0A 161C26101B29 171F19111B14 181818191916 1B2227 1C1E221D1D2015171B1D2025 1E170F1D160A 1F1726 1F1B1C201C19 2222222727272424261E1E1E 241620 241B21 251414281113 2E211C 301C14",
    "dark:Reader":"090909 122C2E162E30 15141A19181F18171D1C1B20 1818181C1C191E1E1E 182B1E 19202B172230 1B1E3110182D 1F140E 20232824252922262B202124 202910 222C32 222D25 242021 251C30 2929293030302D2D30 2B210F 2B2116 2B241F 2D232A 30202C 341C1C351A1B 3928203A261D",
    "dark:ReaderText":"000000 E9E9E9F1F1F2F0F1F2F2F2F2EDF3F5F8F8F8 EBF7F5ECF4ECEEF7EEEDF9F6 ECEDF4ECEAF2EEF1FDEDECF7ECF0F4F1F2F5ECEEF2EDF1F7F0ECF4 F2F0E9F3F6E8F7F2E2 F5EAF0F4EBF8F7ECF3F2E9EB F8EDE4F6EFE6F6F0E8F7EFE6F8EEE5 FBECEBFCEDEB FFFFFF",
    "dark:Selection":"163451203D5A 1C60AE 214963 2263652E5C5C 292929 293F6327396B 304258 304A59 315A3C 333C48 353449 365441 3B3A61 434343484A4C46484B 445728 453C2A 46485E 492B66 4E343A 4F3A25 513760 52545A 55558D 594014 5A3B4E57394D 5A96D5 5B3829 5BB8DF 605A75 63452F 64C9AC 65E0E8 67DB71 68C89B 6B3A2870432F 6B4CE0 70C8D0 713D3D713437 75A5D6 819A83 83B8FF 89C86C 91B8D8 96989C A7B1FF B47D78 B58EA7 B6A2F2 B7A17C B9C0D2 BC907B BCE5F0 C3DF70 C6B35B CC5D86 CE6F31 CF9FCB D3A0E8 D4D06C DFA878 E3F15F E88BAA E99BCF EAB9F2 F078CF F0C05D F28B98 F29A66 F58ABB FFB33F",
    "dark:Sidebar":"0E1A3D 12121216161610100F0C0C0C 1641441B4445 19181F212026 1B1C1E 1C3D27 1D223D 202E25 212A3B1B2A3D 25262B25272C272B3125272E 273239 282124 302720 31431E 323336 342631 35243D 393A3A 3E2E1B 493043 4E3506 4F2224552125 5C33265E3728 684331",
    "dark:SidebarText":"000000 EBF0F4ECF0F4EDEDEDF0F0F1F0F1F3F0F0F0ECF0F8EDF3F5F7F7F7EAF0F5F1F2F5ECEEF2ECF1F6 ECF4ECEDF7EDEEF9F6EDF9F6 EFEFFAEDF1FF F1EEE6F4F7EA F2E9EBECEAF2F5EDF9F0ECF4 FBF2D9 FCECEBFDECEBF9EEF5F5EAF0 FFF0E6F6EDE2F6EFE6FFF3E7F9EBDF FFFFFF",
    "dark:Text":"000000 E9E9E9F1F1F2F0F1F2F2F2F2EDF3F5F8F8F8 EBF7F5ECF4ECEEF7EEEDF9F6 ECEDF4ECEAF2EEF1FDEDECF7ECF0F4F1F2F5ECEEF2EDF1F7F0ECF4 F2F0E9F3F6E8F7F2E2 F5EAF0F4EBF8F7ECF3F2E9EB F8EDE4F6EFE6F6F0E8F7EFE6F8EEE5 FBECEBFCEDEB FFFFFF",
    "light:Action":"00668D 007A91 0C536A 0C6534 11675F 1170BD2269B2 153D69 174A8B 176447 256E78126D79 285DBB245DA8 345C83 376F87 39704E 3C5E2F 454856 454E99 526B16 537B87 55501A 55558D 6040A8 605A75 62601B 626B75 65676B 6757AA 6A6B0B 702543 703D75683F68 763D88 7725D36D22C9 7A3A19 823B72 824B2C 883650 8A4FA8 8B5B14 8E3442 8F43189C4205 9295C4 986038 9D3F39 A05076 A32957 A74C29 A9BCA6 B2B4B8 C8E5F9 C9A9BE CC9891 D2B369 D51C60 D97714 DCC8A4 E3B89D E7EBF0 EBCDD0",
    "light:Avatar":"1166CC 46485E 55558D 605A75 65676B 9295C4 B2B4B8 BFD5D5 C9E7D1 CDE5E5C5E5DE D1DFB4 D5D9DDCBCDD0 D6E5FAD3E6FAD9E9F9D3DFF5DAE6F9C7D7E8 D8E7D6 D9C4AE DFDDF0DCDCEB E1F1FCD3E2E8 E2E2E2 E3C1C7 E4D3B0 E5D7C6 E8C2AAE5BEA6 E9DDFBE5CFF0 EABACB EAC6C1 EAD8E1 ECD082 ECE3CC F0E3E3",
    "light:AvatarSelected":"F2F6F6F2F3F5FFFFFFEBEBECFDFDFEFCFFFFFFFFFE F2FCFA F9F9FDFDF9FFF7F9FEF7FAFD FDFBF7FFFBF4FBFCF9F8FCF8FBFCF6FFFBF0 FFF0F4 FFF5EFFFF8F4FFF7F6FBF4EBFFF7F0",
    "light:Calendar":"00668D 007A91 0C536A 0C6534 11675F 1169B3 126D79 153D69 174A8B 176447 245DA8 334A82 345C83 353535 354866 35565C 37664B 3C5E2F 40456B 445D4A 454E99 46485E454856 494438 526B16 55501A 55558D 565D65 6040A8 605A75 615042 624659 62601B 65676B 696B7E 6A6B0B 6D22C9 702543 703D75683F68 74513D 763D88 7A3A19 803A3A 823B72 824B2C 844354883650 8A4FA8 8B5B14 8E3442 8F43189C4205 99CFC6 A32957 A8AAADB2B4B8 A9BCA6 B3C387 B7CADC B8CDCF C9A9BE CC9891 D0DFE4 D1E2F8DCEAF8D5E3F6 DB9BB5 DBC6A2DCC8A4 DDA88DD9A387 E0C7EF E0E2E7 E3B89D E5C274 E5E5F2 E6DAFA EEE0E0",
    "light:Divider":"D2E1E2D0DEDFD0E5E2 D6E0C5 D8E0EBDBDFE5DDE0E8E1E5EAD9DFE6D9E0EBE0E2E9E0E3E8D3DDE7DEDEE4 D9DDE1D0D1D3D7E0E4D9D9D9 D9E2D7D3E5D6 DDDEEBD2DEF0 E0D7CBE5DBC8E4D6C5 E3D7DEE1DFE7E2DFEA E5D8EC E7CFC1E6CBB9 E7DEDADDDAD1 E9D3CDE5D0D2 EACDD6 EADAB4",
    "light:Focus":"00668D 007A91 0C536A 0C6534 11675F 153D69 174A8B 176447 1769C3266CAE2D67B2 245EAA2861AB2E64BE245DA8 2A707B126D79 345C83 39704F 3C5E2F 3C718B 3E6F7A 454856 454E99 47634B 4F5963 526B16 55501A 555B9A55558D 6040A8 605A75 62601B 65676B 6657A5 6A6B0B 702543 703D75683F68 735A30 763D88 7926C76D22C9 7A3A19 823B72 824B2C875237 82526D 866721 894843 8A4FA8 8B4250883650 8B5B14 8E3442 8F43189C4205 9292928E8E8E8787879090908D8D8D949494919191 944C70 993F39 9B4C2E 9B633B B1275BA32957",
    "light:Folder":"00668D 007A91 0C536A 0C6534 11675F 1169B3 126D79 153D69 174A8B 176447 245DA8 334A82 345C83 353535 354866 35565C 37664B 3C5E2F 40456B 445D4A 454E99 46485E454856 494438 526B16 55501A 55558D 565D65 6040A8 605A75 615042 624659 62601B 65676B 696B7E 6A6B0B 6D22C9 702543 703D75683F68 74513D 763D88 7A3A19 803A3A 823B72 824B2C 844354883650 8A4FA8 8B5B14 8E3442 8F43189C4205 99CFC6 A32957 A8AAADB2B4B8 A9BCA6 B3C387 B7CADC B8CDCF C9A9BE CC9891 D0DFE4 D1E2F8DCEAF8D5E3F6 DB9BB5 DCC8A4DBC6A2 DDA88DD9A387 E0C7EF E0E2E7 E3B89D E5C274 E5E5F2 E6DAFA EEE0E0",
    "light:Icons":"000000 3B5A55 405467 43464B 46532F 465C61 526776 555D69566274536071516171 594466 594A2F 5A5367 5D3B49 5F5041 614032624031 615D70 645654 B8CFD0 BDBDBD BECBED BECDC0 BED9C5 BFC3D8C1C7D3 BFC5CEC6CBD1BDC9D9 C2BFB4 D4D5E0 D6BCCBE1BBC4 D6C7B7DBC6B3 E5C2BE FFFFFF",
    "light:List":"F2F3F5FDFDFEF7F9FEF9F9FDF7FAFD F2F6F6EBEBEC F2FCFA FDF9FF FDFBF7FFFBF4FBF4EBFFFBF0 FFF0F4 FFF5EFFFF8F4FFF7F6FFF7F0 FFFFFFFBFCF9F8FCF8FBFCF6FCFFFFFFFFFE",
    "light:Reader":"F4F4F4 F6F5FA FFF7F9 FFFAF6FFFBF8 FFFFFCFFFDFBFFFFFFFFFDF9FFFFFDFFFFFEFFFFFB",
    "light:ReaderText":"000000 161616 203D3A 233B4024363B 252331262838252330282A40 253041242B35262D36243141242B34262A3423313F 26353F 263753 26392C233B2A 292824 292D322A2C30232730 303B22 332B2A342B25 382B41 392C36422A34 3A30263B3020 40292742282D 42291F3B2B22432C23 FFFFFF",
    "light:Selection":"00668D 007A91 0C536A 0C6534 1166CC 11675F 126D79 153D69 174A8B 176447 245DA8 345C83 3C5E2F 454E99 46485E454856 526B16 55501A 55558D 6040A8 605A75 62601B 65676B 6A6B0B 6D22C9 702543 703D75683F68 763D88 7A3A19 823B72 824B2C 883650 8A4FA8 8B5B14 8E3442 8F43189C4205 9295C4 A32957 A9BCA6 B2B4B8 BFD5D5CDE5E5 C5E5DE C9A9BE C9E7D1 CC9891 D1DFB4 D3E2E8E1F1FC D5D9DDCBCDD0 D6E5FAD3DFF5C7D7E8 D8E7D6 D9C4AE D9E9F9D3E6FADAE6F9 DCC8A4E4D3B0 DFDDF0DCDCEB E2E2E2 E3C1C7 E5CFF0 E5D7C6 E8C2AAE3B89DE5BEA6 E9DDFB EABACB EAC6C1 EAD8E1 ECD082 ECE3CC F0E3E3",
    "light:Sidebar":"111112 16264C 203B40 232A38282D3A 234733 242421 252A47 273B30 282A2E 3C4045 41372F 44313E 4E5061 513528 60282B 672D3A AFDCD3 B8B9BB BFCC9B CBD8DA CCD9E7 E5D6BC E8EEF0F3F6FAEEF1F4 E9BCA7E7B7A2 E9D8F2 ECC0D0 F0D28C F0F0F3F2F3F5F6F5FAE8EAEF F8F5F1",
    "light:SidebarText":"000000 23413D 24314129354126323F23384E 263B40283B46 2B303B25282D 2D2838252330 2D3C20 382E2D 392C45 3A30263B3020 442632 462A20472C21 ECEEF2F1F2F5F0F2F4ECF1F8F8F8F8 EEF5EDF0F9F0EAF5F5 F0EFFAE9EFFF F1EEE8F8F1E8F9F0E4 FCEFEBFBEFF2F6EBF1 FFFFFF",
    "light:Text":"000000 161616 203D3A 233B4024363B 252331262838252330282A40 253041242B35262D36243141242B34262A3423313F 26353F 263753 26392C233B2A 292824 292D322A2C30232730 303B22 332B2A342B25 382B41 392C36422A34 3A30263B3020 40292742282D 42291F3B2B22432C23 FFFFFF",
  };

  // Approved Modernbird-514-Colour-Names-Proposal.csv (SHA-256 81739c500a167cda030bf8219f4cd882ace19c7e5f3c0297216607f82a39aade).
  // Each HEX maps to [display name, ...former display labels for search].
  const approvedColourNames = {
    "#000000": ["Black", "Black 1"],
    "#00668D": ["Deep Cerulean", "Blue 1"],
    "#007A91": ["Deep Cyan Blue", "Cyan", "Cyan 2"],
    "#050505": ["Near Black"],
    "#090909": ["Soot Black", "Near Black"],
    "#0B2122": ["Deep Teal"],
    "#0C536A": ["Dark Cyan", "Dark Cyan 1"],
    "#0C6534": ["Deep Emerald", "Dark Green 1"],
    "#0E1A3D": ["Sapphire Ink", "Deep Navy 1"],
    "#111016": ["Violet Black"],
    "#111112": ["Cool Carbon Black", "Black"],
    "#1166CC": ["Vivid Azure", "Blue", "Blue 3"],
    "#11675F": ["Bottle Teal", "Dark Teal"],
    "#1169B3": ["Saturated Marine Blue", "Blue 3"],
    "#1170BD": ["Marine Azure", "Blue 3", "Blue 5"],
    "#121212": ["Carbon Black", "Black", "Black 1"],
    "#122C2E": ["Deep Lagoon", "Cool Charcoal 4", "Cool Charcoal 5"],
    "#126D79": ["Dark Turquoise", "Cyan 1"],
    "#131626": ["Indigo Black"],
    "#141B0C": ["Olive Black"],
    "#150E0A": ["Espresso Brown"],
    "#15141A": ["Violet Charcoal"],
    "#153D69": ["Prussian Blue", "Dark Navy", "Dark Navy 1"],
    "#161616": ["Soft Onyx", "Black 2"],
    "#161C26": ["Ink Navy"],
    "#16264C": ["Deep Admiral Blue", "Deep Navy 1"],
    "#163451": ["Deep Fjord", "Dark Navy 1"],
    "#164144": ["Deep Petrol", "Dark Teal", "Dark Teal 1"],
    "#171F19": ["Pine Black"],
    "#174A8B": ["Deep Cobalt", "Dark Blue 1"],
    "#176447": ["Deep Malachite", "Dark Green 2"],
    "#1769C3": ["Vivid Marine Blue", "Blue 3", "Blue 6"],
    "#181818": ["Soft Black"],
    "#182B1E": ["Forest Ink", "Warm Charcoal 5"],
    "#19181F": ["Indigo Charcoal", "Cool Black 1"],
    "#191916": ["Olive Ink", "Warm Black"],
    "#19202B": ["Blue Ink", "Cool Black 2", "Cool Black 4"],
    "#193650": ["Marine Navy", "Dark Navy 1"],
    "#1973BD": ["Azure Blue", "Blue 2"],
    "#1B1C1E": ["Blue Charcoal", "Cool Black 2"],
    "#1B1E31": ["Indigo Night", "Cool Black 1", "Cool Black 3"],
    "#1B2227": ["Cool Black", "Cool Black 2"],
    "#1C1E22": ["Cool Graphite"],
    "#1C3D27": ["Pine Shadow", "Dark Green"],
    "#1C60AE": ["Royal Azure", "Blue", "Blue 1"],
    "#1D223D": ["Dark Indigo", "Deep Navy 2"],
    "#1E170F": ["Dark Umber"],
    "#1F140E": ["Blackened Coffee", "Warm Black", "Warm Black 1"],
    "#1F1726": ["Deep Aubergine"],
    "#1F1B1C": ["Rose Black", "Black"],
    "#201C19": ["Warm Charcoal"],
    "#202328": ["Carbon Slate", "Cool Charcoal 1"],
    "#202910": ["Deep Olive"],
    "#202E25": ["Pine Charcoal", "Warm Charcoal 2"],
    "#203B40": ["Blue Lagoon", "Cool Charcoal 3", "Cool Charcoal 4"],
    "#203D3A": ["Shadow Teal", "Cool Charcoal 7"],
    "#212A3B": ["Midnight Slate", "Cool Charcoal 1"],
    "#214963": ["Fjord Blue", "Dark Navy 4", "Dark Navy 6"],
    "#214D75": ["Marine Blue", "Dark Blue 1"],
    "#222222": ["Graphite Black", "Charcoal"],
    "#222C32": ["Petrol Charcoal", "Cool Charcoal 5", "Cool Charcoal 6"],
    "#222D25": ["Moss Charcoal", "Warm Charcoal 6"],
    "#226365": ["Lagoon Teal", "Dark Teal", "Dark Teal 2"],
    "#232A38": ["Midnight Graphite", "Cool Charcoal 2"],
    "#233B40": ["Lagoon Slate", "Cool Charcoal 6"],
    "#23413D": ["Pine Teal", "Dark Teal"],
    "#234733": ["Evergreen", "Dark Green"],
    "#241620": ["Black Plum", "Cool Black 1"],
    "#241B21": ["Plum Charcoal"],
    "#242021": ["Warm Carbon", "Black"],
    "#242421": ["Olive Charcoal", "Warm Charcoal 1"],
    "#242426": ["Graphite Grey"],
    "#243141": ["Blue Black Slate", "Cool Charcoal 2", "Cool Charcoal 3"],
    "#245DA8": ["Cobalt Denim", "Blue 2"],
    "#245EAA": ["Sapphire Denim", "Blue 2"],
    "#251414": ["Blackened Red"],
    "#251C30": ["Aubergine Ink", "Cool Black 3", "Cool Black 5"],
    "#252331": ["Dusky Indigo Charcoal", "Cool Charcoal 1"],
    "#25262B": ["Cool Slate Grey"],
    "#252A47": ["Indigo Slate", "Deep Navy 2"],
    "#253041": ["Ink Slate", "Cool Charcoal 3"],
    "#256E78": ["Blue Teal", "Muted Cyan 1"],
    "#26353F": ["Deep Steel Grey", "Cool Charcoal 5"],
    "#263753": ["Dark Denim", "Dark Navy"],
    "#26392C": ["Forest Charcoal", "Warm Charcoal 4", "Warm Charcoal 5"],
    "#263B40": ["Petrol Grey", "Cool Charcoal 4", "Cool Charcoal 5"],
    "#272727": ["Soft Charcoal", "Charcoal 1"],
    "#273239": ["Deep Harbour Grey", "Cool Charcoal 3", "Cool Charcoal 4"],
    "#273B30": ["Pine Slate", "Warm Charcoal 2"],
    "#273D75": ["Cobalt Navy", "Dark Navy 3"],
    "#282124": ["Smoked Rose Black", "Charcoal 1"],
    "#282A2E": ["Graphite Slate", "Cool Charcoal 1"],
    "#285DBB": ["Sapphire Blue", "Blue 2", "Blue 3"],
    "#286267": ["Muted Petrol", "Dark Teal"],
    "#292824": ["Ash Olive", "Warm Charcoal 1"],
    "#292831": ["Lilac Charcoal", "Cool Charcoal"],
    "#292929": ["Charcoal", "Charcoal 1"],
    "#292D32": ["Steel Charcoal", "Cool Charcoal 2"],
    "#293F63": ["Denim Navy", "Dark Navy 2", "Dark Navy 4"],
    "#2A707B": ["Deep Turquoise", "Muted Cyan 1"],
    "#2B210F": ["Espresso Amber", "Warm Charcoal 1"],
    "#2B2116": ["Dark Coffee Bean", "Warm Charcoal 2"],
    "#2B241F": ["Coffee Charcoal", "Warm Charcoal 4"],
    "#2B303B": ["Blue Graphite", "Cool Charcoal 3", "Cool Charcoal 4"],
    "#2D232A": ["Heather Charcoal", "Cool Charcoal 3", "Cool Charcoal 4"],
    "#2D2838": ["Aubergine Charcoal", "Cool Charcoal 1"],
    "#2D3C20": ["Dark Fern", "Dark Olive"],
    "#2D65C2": ["Bright Cobalt", "Blue 1"],
    "#2E211C": ["Cocoa Brown"],
    "#2E2C36": ["Violet Graphite", "Cool Charcoal", "Cool Charcoal 1"],
    "#301C14": ["Dark Rust"],
    "#30202C": ["Plum Bark", "Cool Charcoal 2", "Cool Charcoal 3"],
    "#302720": ["Dark Coffee", "Warm Charcoal 1"],
    "#303047": ["Smoked Indigo", "Dark Violet 2"],
    "#303B22": ["Woodland Olive", "Dark Olive"],
    "#304258": ["Blue Flint", "Dark Navy 3", "Dark Navy 5"],
    "#304A59": ["Petrol Steel", "Dark Navy 5", "Dark Navy 7"],
    "#31431E": ["Deep Moss", "Dark Olive"],
    "#315254": ["Smoked Petrol", "Dark Teal", "Dark Teal 2"],
    "#315A3C": ["Forest Leaf", "Dark Green 2"],
    "#323336": ["Graphite Ash", "Cool Charcoal 4", "Cool Charcoal 5"],
    "#332B2A": ["Bark Charcoal", "Warm Charcoal 1", "Warm Charcoal 2"],
    "#333C48": ["Harbour Slate", "Cool Dark Grey 1"],
    "#334A82": ["Twilight Cobalt", "Dark Blue 2"],
    "#341C1C": ["Black Cherry Bark", "Warm Charcoal 3"],
    "#342631": ["Mulberry Charcoal", "Cool Charcoal 2", "Cool Charcoal 3"],
    "#34394E": ["Indigo Ash", "Dark Navy 1", "Dark Navy 3"],
    "#343C4C": ["Smoky Blue Slate", "Cool Dark Grey 1"],
    "#344053": ["Storm Slate", "Dark Navy 2", "Dark Navy 4"],
    "#34583D": ["Woodland Green", "Dark Green 2"],
    "#345C83": ["Harbour Blue", "Dark Blue 3", "Dark Blue 4"],
    "#35243D": ["Deep Plum"],
    "#353449": ["Indigo Graphite", "Cool Charcoal"],
    "#353535": ["Carbon Grey", "Charcoal"],
    "#353A62": ["Indigo Dusk", "Dark Navy 2"],
    "#35463A": ["Sage Charcoal", "Warm Dark Grey"],
    "#354866": ["Smoky Denim", "Dark Navy 2"],
    "#35565C": ["Petrol Slate", "Dark Cyan 2"],
    "#36362E": ["Dark Olive Grey", "Warm Charcoal 2"],
    "#365441": ["Muted Pine", "Dark Green 1"],
    "#373A42": ["Storm Graphite", "Cool Charcoal"],
    "#373D45": ["Steel Graphite", "Cool Dark Grey 2"],
    "#37664B": ["Deep Eucalyptus", "Dark Green 4"],
    "#376F87": ["Ocean Slate", "Muted Cyan 2"],
    "#382A4B": ["Deep Violet Slate", "Dark Violet 1"],
    "#382B41": ["Smoked Aubergine", "Dark Plum"],
    "#382E2D": ["Redwood Charcoal", "Warm Charcoal 1"],
    "#383329": ["Umber Charcoal", "Warm Charcoal"],
    "#383838": ["Slate Charcoal", "Charcoal 3", "Charcoal 4"],
    "#38472B": ["Fern Shadow", "Dark Olive"],
    "#384C6B": ["Denim Slate", "Dark Blue 2"],
    "#392820": ["Coffee Bark", "Warm Charcoal 7"],
    "#392C36": ["Mauve Charcoal", "Cool Charcoal 4", "Cool Charcoal 5"],
    "#392C45": ["Night Aubergine", "Dark Plum"],
    "#393A3A": ["Smoke Charcoal", "Charcoal 2"],
    "#394D3C": ["Muted Moss Grey", "Dark Green 1"],
    "#394F5C": ["Dusky Fjord", "Dark Blue 3"],
    "#39704E": ["Green"],
    "#39704F": ["Jade Leaf", "Muted Green 2"],
    "#3A3026": ["Walnut Charcoal", "Warm Charcoal 2", "Warm Charcoal 3", "Warm Charcoal 4"],
    "#3B3A61": ["Violet Indigo", "Dark Violet 2"],
    "#3B5A55": ["Grey Eucalyptus", "Dark Teal"],
    "#3C4045": ["Gunmetal", "Cool Dark Grey 1"],
    "#3C5E2F": ["Fern Green", "Dark Olive"],
    "#3C718B": ["Muted Marine Blue", "Muted Cyan 3"],
    "#3D2C32": ["Wine Charcoal", "Charcoal 2"],
    "#3D4B54": ["Pacific Grey", "Cool Dark Grey 4", "Cool Dark Grey 5"],
    "#3E2E1B": ["Dark Umberwood", "Dark Umber 1"],
    "#3E3235": ["Wine Ash", "Charcoal 2"],
    "#3E6F7A": ["Petrol Blue", "Muted Cyan 2"],
    "#402927": ["Smoked Redwood", "Warm Charcoal 2", "Warm Charcoal 3"],
    "#40352B": ["Walnut Ash", "Warm Charcoal 3"],
    "#40456B": ["Muted Indigo", "Dark Violet 1"],
    "#405467": ["Dark Blue"],
    "#412D21": ["Deep Walnut", "Warm Charcoal 1"],
    "#41372F": ["Roasted Taupe", "Warm Charcoal 3"],
    "#414954": ["Storm Slate Grey", "Cool Dark Grey 2"],
    "#42291F": ["Deep Brown"],
    "#43331A": ["Bronze Shadow", "Dark Umber"],
    "#434343": ["Dark Graphite", "Dark Grey"],
    "#43464B": ["Steel Grey", "Cool Dark Grey 1"],
    "#442632": ["Black Plum Rose", "Dark Rose"],
    "#44313E": ["Plum Ash", "Cool Charcoal 4", "Cool Charcoal 5"],
    "#444444": ["Iron Grey", "Dark Grey"],
    "#444447": ["Cool Ash Charcoal", "Cool Dark Grey 3", "Cool Dark Grey 4"],
    "#445728": ["Dark Avocado", "Dark Olive"],
    "#445D4A": ["Smoked Sage", "Dark Green 3"],
    "#453C2A": ["Smoked Khaki", "Warm Dark Grey"],
    "#454856": ["Indigo Steel Grey", "Cool Dark Grey", "Cool Dark Grey 1"],
    "#454E99": ["Iris Blue", "Dark Blue 2", "Dark Blue 3"],
    "#462A20": ["Charred Mahogany", "Dark Brown"],
    "#463452": ["Smoky Plum", "Dark Plum", "Dark Plum 1"],
    "#46485E": ["Slate Indigo", "Dark Violet", "Dark Violet 1", "Dark Violet 2", "Dark Violet 3"],
    "#46532F": ["Muted Olive", "Dark Olive"],
    "#465C61": ["Smoky Teal", "Cool Dark Grey 2"],
    "#47343F": ["Mulberry Grey", "Cool Dark Grey 1"],
    "#47634B": ["Slate Sage", "Muted Green 1"],
    "#485D2B": ["Avocado Leaf", "Dark Olive"],
    "#492B66": ["Deep Grape", "Dark Violet 1"],
    "#493043": ["Smoked Mulberry", "Dark Rose"],
    "#494438": ["Olive Taupe", "Warm Dark Grey 1"],
    "#4A4D52": ["Steel Ash", "Cool Dark Grey 3"],
    "#4C92E3": ["Bright Cornflower", "Blue 3"],
    "#4E343A": ["Black Rosewood", "Dark Wine", "Dark Wine 1"],
    "#4E3506": ["Blackened Amber", "Dark Umber 2"],
    "#4E5061": ["Dusky Indigo Grey", "Cool Dark Grey 2"],
    "#4F2224": ["Dark Wine"],
    "#4F3A25": ["Dark Toffee", "Dark Brown 1"],
    "#4F5963": ["Rain Grey", "Cool Dark Grey 2"],
    "#513528": ["Roasted Walnut", "Dark Brown"],
    "#513747": ["Muted Berry", "Dark Rose 1"],
    "#513760": ["Muted Grape", "Dark Plum"],
    "#52545A": ["Mist Graphite", "Cool Dark Grey", "Cool Dark Grey 2", "Cool Dark Grey 3"],
    "#526776": ["Muted Blue"],
    "#526B16": ["Olive"],
    "#533960": ["Aubergine Grey", "Dark Plum"],
    "#537B87": ["Ocean Grey", "Muted Cyan 3"],
    "#542F2F": ["Smoked Mahogany", "Dark Wine"],
    "#55501A": ["Dark Olive Gold", "Dark Ochre"],
    "#55558D": ["Dusty Indigo", "Violet", "Violet 1", "Violet 2"],
    "#555B9A": ["Muted Iris", "Violet 2", "Violet 4"],
    "#555D69": ["Blue Storm Grey", "Cool Dark Grey 3"],
    "#564030": ["Dark Brown", "Dark Brown 1"],
    "#565D65": ["Storm Grey", "Cool Dark Grey", "Cool Dark Grey 2"],
    "#594014": ["Antique Bronze", "Dark Umber"],
    "#594466": ["Heather Violet", "Dark Plum"],
    "#594A2F": ["Olive Umber", "Dark Umber"],
    "#5A3B4E": ["Mulberry Bark", "Dark Rose"],
    "#5A5367": ["Heather Slate", "Dark Violet"],
    "#5A96D5": ["Cornflower Blue", "Blue 1", "Blue 2"],
    "#5B3829": ["Cinnamon Bark", "Dark Brown 2"],
    "#5BB8DF": ["Light Cyan", "Light Cyan 1"],
    "#5C3326": ["Chestnut Brown"],
    "#5D3B49": ["Smoked Rose", "Dark Rose"],
    "#5D4032": ["Cocoa Wood", "Dark Brown", "Dark Brown 2"],
    "#5D5D5D": ["Pewter Grey", "Dark Grey"],
    "#5F5041": ["Ashen Taupe", "Warm Dark Grey 1"],
    "#60282B": ["Blackened Carmine", "Dark Wine 1"],
    "#6040A8": ["Iris Violet", "Dark Violet", "Dark Violet 2", "Dark Violet 3"],
    "#605A75": ["Dusty Violet Slate", "Muted Violet", "Muted Violet 1"],
    "#614032": ["Smoked Cinnamon", "Dark Brown"],
    "#615042": ["Mushroom Brown", "Warm Dark Grey 2"],
    "#615D70": ["Lilac Slate Grey", "Cool Dark Grey 4"],
    "#624659": ["Dusky Mulberry", "Dark Rose 1"],
    "#62601B": ["Mustard Olive", "Ochre 1"],
    "#626B75": ["Rain Slate Grey", "Cool Grey 2"],
    "#63452F": ["Toasted Chestnut", "Dark Brown 4"],
    "#645654": ["Rosy Taupe", "Warm Dark Grey 2"],
    "#64C9AC": ["Seafoam Green", "Light Green 2"],
    "#654712": ["Burnished Bronze", "Dark Ochre"],
    "#65676B": ["Cool Grey", "Cool Grey 1"],
    "#65E0E8": ["Bright Aqua", "Light Teal 2", "Light Teal 3"],
    "#6657A5": ["Violet Blue", "Violet 3", "Violet 5"],
    "#672D3A": ["Mulberry Wine", "Dark Wine 2"],
    "#67455D": ["Heather Plum", "Dark Rose 2"],
    "#6757AA": ["Iris Purple", "Violet 3", "Violet 4"],
    "#67DB71": ["Orchard Green", "Light Leaf Green 2"],
    "#684331": ["Warm Walnut", "Dark Brown"],
    "#68C89B": ["Meadow Mint", "Light Green 1"],
    "#696B7E": ["Indigo Mist Grey", "Cool Grey 2"],
    "#6A6B0B": ["Citron Olive", "Ochre 2"],
    "#6B3A28": ["Deep Copperwood", "Dark Brown 3"],
    "#6B4CE0": ["Electric Iris", "Violet 2", "Violet 3"],
    "#6B6B6B": ["Ash Grey", "Grey 1", "Grey 2"],
    "#6D22C9": ["Electric Grape", "Violet 1"],
    "#702543": ["Deep Raspberry", "Dark Wine"],
    "#703D75": ["Royal Mulberry", "Dark Plum", "Dark Plum 2"],
    "#70C8D0": ["Glacier Teal", "Light Teal 1"],
    "#713D3D": ["Dusty Mahogany", "Dark Red"],
    "#733637": ["Redwood", "Dark Wine"],
    "#734C39": ["Clay Brown", "Dark Brown 3"],
    "#735A30": ["Muted Ochre"],
    "#74513D": ["Cinnamon Taupe", "Dark Orange"],
    "#75412D": ["Smoked Terracotta", "Dark Brown 2"],
    "#75A5D6": ["Faded Cornflower", "Blue 2", "Blue 3"],
    "#75ADDD": ["Soft Azure", "Blue 4", "Blue 5"],
    "#763D88": ["Dark Purple"],
    "#7725D3": ["Electric Violet", "Violet 2", "Violet 3"],
    "#7737D0": ["Bright Iris", "Violet 2"],
    "#7926C7": ["Amethyst Violet", "Violet 1", "Violet 3"],
    "#797979": ["Stone Grey", "Grey 2", "Grey 5"],
    "#7A3A19": ["Burnt Umber", "Dark Brown"],
    "#7DD4C9": ["Spearmint", "Light Teal 2"],
    "#803A3A": ["Burnt Crimson", "Dark Red 1"],
    "#819A83": ["Muted Green"],
    "#823B72": ["Mulberry Jam", "Dark Rose", "Dark Rose 2"],
    "#824B2C": ["Copperwood", "Orange 1"],
    "#82526D": ["Dusty Mulberry", "Muted Rose"],
    "#83B5FA": ["Summer Sky", "Light Blue 1"],
    "#83B7C9": ["Iceberg Blue", "Light Cyan 2"],
    "#83B8FF": ["Bright Sky Blue", "Light Blue 2"],
    "#844354": ["Muted Raspberry", "Dark Red 3", "Dark Red 4"],
    "#866721": ["Old Gold", "Ochre 4"],
    "#883650": ["Berry Wine", "Dark Red 1"],
    "#894843": ["Muted Brick", "Red 2"],
    "#89C86C": ["Spring Leaf", "Light Leaf Green 1"],
    "#8A4FA8": ["Purple"],
    "#8B4250": ["Wine Rose", "Red 1"],
    "#8B5B14": ["Brown Ochre", "Ochre 3"],
    "#8CC39A": ["Soft Fern", "Light Green 3"],
    "#8E3442": ["Claret", "Dark Red", "Dark Red 2", "Dark Red 3"],
    "#8F4318": ["Burnt Copper", "Orange 2"],
    "#91B8D8": ["Powder Denim", "Light Blue 1", "Light Blue 2"],
    "#91C5F4": ["Soft Sky Blue", "Light Blue 3", "Light Blue 5"],
    "#929292": ["Mid Grey", "Mid Grey 2"],
    "#9295C4": ["Wisteria Blue", "Muted Violet 2"],
    "#944C70": ["Heather Rose", "Rose"],
    "#9696D0": ["Periwinkle Slate", "Violet 2", "Violet 4"],
    "#96989C": ["Silver Graphite", "Cool Mid Grey"],
    "#974552": ["Cranberry Rose", "Red 1"],
    "#986038": ["Spiced Toffee", "Orange 4", "Orange 5"],
    "#993F39": ["Iron Oxide", "Red 3", "Red 4"],
    "#99CFC6": ["Seafoam Mist", "Light Teal 1"],
    "#9B4C2E": ["Burnt Sienna", "Orange 3", "Orange 5"],
    "#9B633B": ["Copper Tan", "Orange 4", "Orange 6"],
    "#9BD3E4": ["Glacier Cyan", "Light Cyan 2"],
    "#9D3F39": ["Red Ochre", "Red 2"],
    "#A05076": ["Berry Rose", "Rose"],
    "#A29FAD": ["Lilac Ash", "Cool Mid Grey"],
    "#A32957": ["Raspberry Jam", "Red", "Red 1"],
    "#A49AB9": ["Lilac Slate", "Muted Violet", "Muted Violet 2"],
    "#A74C29": ["Paprika", "Orange 3", "Orange 4"],
    "#A7B1FF": ["Periwinkle Blue", "Light Violet", "Light Violet 1", "Light Violet 2"],
    "#A89AFB": ["Iris Glow", "Violet 3"],
    "#A8AAAD": ["Brushed Silver Grey", "Cool Mid Grey", "Cool Mid Grey 1"],
    "#A99BE9": ["Wisteria Mist", "Violet 5"],
    "#A9BCA6": ["Silver Sage", "Light Leaf Green", "Light Leaf Green 1"],
    "#A9DBB4": ["Apple Mint", "Light Green 3"],
    "#AD56F4": ["Vivid Amethyst", "Violet 1"],
    "#AFDCD3": ["Mint Glass", "Light Teal"],
    "#B0E8DA": ["Mint Foam", "Light Teal 3"],
    "#B1275B": ["Deep Cerise", "Red 4", "Red 5"],
    "#B2B4B8": ["Soft Silver Grey", "Cool Mid Grey"],
    "#B3C387": ["Olive Silk", "Light Leaf Green 2"],
    "#B47D78": ["Dusty Salmon", "Muted Red"],
    "#B58EA7": ["Dusty Orchid", "Muted Rose"],
    "#B5B2C2": ["Mauve Silver", "Light Violet 1"],
    "#B6A2F2": ["Lavender Glow", "Light Violet 1"],
    "#B7A17C": ["Muted Sand"],
    "#B7B7B7": ["Silver Grey", "Light Grey", "Light Grey 1"],
    "#B7C5D9": ["Foggy Denim", "Light Blue"],
    "#B7CADC": ["Powder Blue Grey", "Light Blue"],
    "#B8B9BB": ["Cool Silver Grey", "Light Grey"],
    "#B8CDCF": ["Cyan Haze", "Light Teal 2"],
    "#B8CFD0": ["Glacier Mist", "Light Teal"],
    "#B9C0D2": ["Silver Blue Slate", "Light Blue 3", "Light Blue 4", "Light Blue 7"],
    "#BC907B": ["Muted Clay", "Muted Orange"],
    "#BCB9AE": ["Warm Silver Grey"],
    "#BCC0C6": ["Glacier Silver Grey", "Cool Light Grey"],
    "#BCE5F0": ["Glacial Aqua", "Pale Cyan"],
    "#BDBDBD": ["Cloud Silver", "Light Grey"],
    "#BDCAD1": ["Harbour Silver", "Cool Light Grey 2"],
    "#BDCDBD": ["Sage Silver", "Light Leaf Green 1"],
    "#BECBED": ["Cornflower Mist", "Light Blue", "Light Blue 2"],
    "#BECDC0": ["Mint Silver", "Light Green 1"],
    "#BED9C5": ["Fern Mist", "Light Green 2"],
    "#BFC3D8": ["Silver Indigo", "Light Violet"],
    "#BFC5CE": ["Rain Silver", "Cool Light Grey 1"],
    "#BFCC9B": ["Pale Olive", "Light Leaf Green"],
    "#BFD5D5": ["Pale Lagoon", "Light Teal"],
    "#C08858": ["Honeyed Tan", "Orange 2"],
    "#C0DED8": ["Seafoam Linen", "Light Teal"],
    "#C1C3CA": ["Pearl Slate Grey", "Cool Light Grey 1"],
    "#C2BFB4": ["Warm Light Grey"],
    "#C3B6FF": ["Wisteria Frost", "Light Violet 3", "Light Violet 4"],
    "#C3C6DA": ["Periwinkle Grey", "Light Violet 2", "Light Violet 3"],
    "#C3DF70": ["Lime Leaf", "Light Leaf Green 3"],
    "#C5E5DE": ["Mint Mist", "Pale Teal", "Pale Teal 1"],
    "#C6B35B": ["Brushed Gold", "Light Gold 1"],
    "#C7A8FF": ["Orchid Lavender", "Light Violet 2", "Light Violet 3"],
    "#C8E5F9": ["Ice Blue", "Pale Blue"],
    "#C9A9BE": ["Mauve Silk", "Light Rose", "Light Rose 2"],
    "#C9E7D1": ["Pale Green"],
    "#CBD8DA": ["Glacier Pearl", "Cool Light Grey"],
    "#CC5D86": ["Raspberry Pink", "Red", "Red 3"],
    "#CC9891": ["Faded Coral", "Muted Red"],
    "#CCD9E7": ["Glacier Blue Grey", "Light Blue"],
    "#CDE5E5": ["Ice Teal", "Pale Teal", "Pale Teal 2"],
    "#CE6F31": ["Orange", "Orange 1"],
    "#CF9FCB": ["Orchid Mist", "Light Purple 1"],
    "#D0D9BC": ["Olive Parchment", "Light Leaf Green 2"],
    "#D0DFE4": ["Ice Slate", "Cool Pale Grey 1"],
    "#D1DFB4": ["Meadow Mist", "Light Leaf Green", "Light Leaf Green 2"],
    "#D1E2F8": ["Sky Mist", "Pale Blue", "Pale Blue 1"],
    "#D28EB1": ["Soft Mulberry", "Rose 1"],
    "#D2B369": ["Antique Gold"],
    "#D2C0B0": ["Putty Beige", "Light Peach 1"],
    "#D2C3C7": ["Rose Silver", "Light Grey 2"],
    "#D2E1E2": ["Teal Pearl", "Cool Pale Grey 3"],
    "#D3A0E8": ["Soft Wisteria", "Light Purple 2"],
    "#D3E2E8": ["Cyan Pearl", "Pale Cyan"],
    "#D4D06C": ["Citron Gold", "Light Gold 4"],
    "#D4D5E0": ["Lilac Pearl", "Cool Light Grey 2"],
    "#D51C60": ["Cerise", "Red 2", "Red 3"],
    "#D5BDDF": ["Lilac Silk", "Light Purple"],
    "#D5D9DD": ["Cool Pearl Grey", "Cool Pale Grey"],
    "#D6BCCB": ["Heather Mist", "Light Rose"],
    "#D6C7B7": ["Mushroom Beige", "Light Peach"],
    "#D6E0C5": ["Pale Celadon", "Pale Leaf Green 1"],
    "#D6E5FA": ["Blue Porcelain", "Pale Blue 1"],
    "#D8E0EB": ["Fog Blue Grey", "Cool Pale Grey 4", "Cool Pale Grey 5"],
    "#D8E7D6": ["Pale Celadon Grey", "Pale Leaf Green"],
    "#D97714": ["Tangerine", "Orange 5", "Orange 6"],
    "#D9948E": ["Frosted Terracotta", "Red 4"],
    "#D9C4AE": ["Pecan Beige", "Light Peach 1", "Light Peach 2"],
    "#D9DDE1": ["Blue Pearl Grey", "Cool Pale Grey 2"],
    "#D9E2D7": ["Sage Pearl", "Pale Leaf Green 2"],
    "#D9E9F9": ["Iced Sky", "Pale Blue 2"],
    "#DB9BB5": ["Muted Rose Pink", "Light Rose 1"],
    "#DBC6A2": ["Wheat Beige", "Light Sand"],
    "#DCC8A4": ["Oat Sand", "Light Sand"],
    "#DCE0E6": ["Frosted Slate", "Cool Pale Grey"],
    "#DDA88D": ["Dusty Peach", "Light Orange", "Light Orange 2"],
    "#DDDEEB": ["Pale Violet"],
    "#DFA878": ["Warm Apricot", "Light Orange 2", "Light Orange 3"],
    "#DFDDF0": ["Iris Pearl", "Pale Violet 1"],
    "#E0C5D8": ["Orchid Linen", "Light Rose", "Light Rose 2"],
    "#E0C7EF": ["Lilac Veil", "Light Purple"],
    "#E0D7CB": ["Sand Pearl", "Light Cream"],
    "#E0E2E7": ["Cool Cloud Grey", "Cool Pale Grey 2"],
    "#E1F1FC": ["Sky Frost", "Pale Blue 2", "Pale Blue 3"],
    "#E29339": ["Golden Amber", "Orange 3"],
    "#E2E2E2": ["Pearl Grey", "Pale Grey"],
    "#E3B89D": ["Apricot Sand", "Light Peach"],
    "#E3C1C7": ["Mauve Blush", "Light Red 2"],
    "#E3D7DE": ["Mauve Pearl", "Cool Pale Grey 1", "Cool Pale Grey 2"],
    "#E3F15F": ["Lime Sherbet", "Pale Leaf Green"],
    "#E4C6C3": ["Rose Bisque", "Light Red"],
    "#E4D3B0": ["Parchment Gold", "Light Cream 1"],
    "#E5C274": ["Wheat Gold", "Light Gold"],
    "#E5C2BE": ["Clay Blush", "Light Red", "Light Red 2"],
    "#E5CFF0": ["Lilac Haze", "Light Purple"],
    "#E5D6BC": ["Soft Wheat", "Light Cream 2"],
    "#E5D7C6": ["Biscuit Beige", "Light Cream", "Light Cream 2"],
    "#E5D8EC": ["Lilac Pearl Grey", "Pale Purple"],
    "#E5E5F2": ["Periwinkle Pearl", "Pale Violet 2"],
    "#E6DAFA": ["Lavender Frost", "Pale Violet 1"],
    "#E7CFC1": ["Soft Peach", "Light Peach", "Light Peach 2"],
    "#E7DEDA": ["Warm Shell Grey", "Warm Pale Grey", "Warm Pale Grey 2"],
    "#E7EBF0": ["Silver Cloud Blue", "Cool Pale Grey"],
    "#E88BAA": ["Raspberry Blush", "Light Red 1"],
    "#E8C2AA": ["Peach Sand", "Light Peach 2", "Light Peach 3"],
    "#E8EEF0": ["Glacial Grey", "Cool Pale Grey"],
    "#E99BCF": ["Lilac Pink", "Light Rose 1", "Light Rose 2"],
    "#E9BCA7": ["Powdered Peach", "Light Peach", "Light Peach 2"],
    "#E9D3CD": ["Shell Bisque", "Light Red 2", "Light Red 3"],
    "#E9D4A3": ["Golden Oat", "Light Cream"],
    "#E9D8F2": ["Lilac Porcelain", "Pale Purple"],
    "#E9DDFB": ["Iris Mist", "Pale Violet 2"],
    "#E9E9E9": ["Cloud Grey", "Pale Grey", "Pale Grey 1"],
    "#EAB9F2": ["Orchid Cream", "Light Purple 3"],
    "#EABACB": ["Powder Pink", "Light Red 1"],
    "#EAC6C1": ["Peach Blush", "Light Red 3"],
    "#EACAB8": ["Peach Biscuit", "Light Peach 2"],
    "#EACDD6": ["Rose Porcelain", "Light Red 1"],
    "#EAD8E1": ["Pale Rose"],
    "#EADAB4": ["Creamy Sand", "Pale Cream", "Pale Cream 1"],
    "#EBCDD0": ["Rose Meringue", "Light Red"],
    "#EBF0F4": ["Blue Snow", "Cool Pale Grey 1"],
    "#EBF7F5": ["Sea Glass White", "Off White"],
    "#ECA07A": ["Soft Tangerine", "Light Orange 1", "Light Orange 2"],
    "#ECA9B5": ["Powdered Raspberry", "Light Red 2", "Light Red 3"],
    "#ECC0D0": ["Rose Silk", "Light Rose"],
    "#ECC0D8": ["Pink Orchid Haze", "Light Rose 3", "Light Rose 4"],
    "#ECD082": ["Golden Biscuit", "Light Gold"],
    "#ECE3CC": ["Oat Cream", "Pale Cream"],
    "#ECEDF4": ["Periwinkle White", "Cool Pale Grey 1"],
    "#ECEEF2": ["Snow Grey", "Cool Pale Grey 1"],
    "#ECF4EC": ["Sage White", "Warm Pale Grey"],
    "#EEE0E0": ["Rose Chalk", "Warm Pale Grey"],
    "#EEF5ED": ["Fern White", "Warm Pale Grey 2", "Warm Pale Grey 3"],
    "#EFEFFA": ["Periwinkle Snow", "Cool Pale Grey 2"],
    "#F078CF": ["Orchid Pink", "Rose", "Rose 2"],
    "#F0C05D": ["Honey Gold", "Light Gold 3"],
    "#F0D28C": ["Honey Cream", "Light Cream 1"],
    "#F0D38B": ["Soft Gold"],
    "#F0E3E3": ["Blush Chalk", "Warm Pale Grey"],
    "#F0EFFA": ["Lilac Snow", "Cool Pale Grey 2"],
    "#F0F0F3": ["Cloud Porcelain", "Pale Grey"],
    "#F19ABE": ["Soft Candy Rose", "Light Rose 2", "Light Rose 3"],
    "#F1C398": ["Apricot Cream", "Light Peach 1"],
    "#F1EEE6": ["Ivory White"],
    "#F1EEE8": ["Linen White", "Warm Pale Grey 1"],
    "#F28B98": ["Watermelon Pink", "Light Red 1", "Light Red 2"],
    "#F29A66": ["Candied Apricot", "Light Orange 1"],
    "#F2C0BB": ["Soft Coral Pink", "Light Red 3", "Light Red 4"],
    "#F2E9EB": ["Blush Pearl", "Pale Grey"],
    "#F2F0E9": ["Warm Ivory"],
    "#F2F2F2": ["Pearl White", "Pale Grey"],
    "#F2F3F5": ["Frosted White", "Pale Grey", "Pale Grey 2"],
    "#F2F6F6": ["Cyan White", "Off White 1"],
    "#F2FCFA": ["Mint Snow", "Off White 1", "Off White 2"],
    "#F4F4F4": ["Paper White", "Off White 1"],
    "#F58ABB": ["Candy Rose", "Light Rose 1"],
    "#F5EAF0": ["Mauve Porcelain", "Cool Pale Grey 2"],
    "#F6F5FA": ["Lilac White", "Cool Off White"],
    "#F8C3A4": ["Fresh Peach", "Light Peach 2"],
    "#F8EDE4": ["Peach Linen", "Pale Peach"],
    "#F8F5F1": ["Oat Porcelain", "Warm Off White"],
    "#F9F9FD": ["Icy White", "Cool Off White"],
    "#FBECEB": ["Coral Porcelain", "Pale Red"],
    "#FBF2D9": ["Vanilla Cream", "Pale Cream", "Pale Cream 2"],
    "#FCECEB": ["Peach Rose White", "Pale Red"],
    "#FCEFEB": ["Apricot Porcelain", "Warm Pale Grey 2"],
    "#FDF9FF": ["Orchid White", "Cool Off White"],
    "#FDFBF7": ["Ivory Snow", "Warm Off White 2"],
    "#FFB33F": ["Marigold", "Light Gold 2"],
    "#FFF0E6": ["Peach Porcelain", "Pale Peach"],
    "#FFF0F4": ["Rose Milk", "Pale Red"],
    "#FFF5EF": ["Cream Blush", "Warm Off White 1", "Warm Off White 2"],
    "#FFF7F9": ["Pink Snow", "Off White 1", "Off White 2"],
    "#FFFAF6": ["Peach Snow", "Warm Off White"],
    "#FFFFFC": ["Porcelain White", "Off White 2", "Off White 3"],
    "#FFFFFF": ["White"],
  };

  const y26RoleComplements={"dark:Action":"702543 16264C 0C6534 76551C","dark:ActionText":"F1D4D1 C4DCF1 C9E7D1","dark:Avatar":"A74C29 D51C60 93C5FF 67DB71 64C9AC FFB33F","dark:AvatarSelected":"D9948E B1275B 1166CC 67DB71 11675F F1D593","dark:Calendar":"B1275B 1973BD","dark:ControlBorder":"F1D4D1 D51C60 1166CC","dark:Focus":"D51C60 1166CC","dark:Folder":"B1275B 1973BD","dark:FolderText":"EBB8AE 93C5FF 67DB71","dark:Icons":"A74C29 D51C60 1166CC 39704E 668B82 D97714","dark:List":"365441 1F3C3E 4E3506","dark:Reader":"214D75","dark:ReaderText":"B47D78 83B5FA 67DB71","dark:SecondaryText":"B47D78 4C92E3 89C86C","dark:Selection":"B1275B","dark:SidebarFocus":"D51C60 1166CC","dark:SidebarText":"B47D78 83B8FF 67DB71","dark:Text":"B47D78 83B5FA 67DB71","light:Action":"83B8FF 89C86C 65E0E8 C7A8FF","light:ActionText":"F1D4D1 C4DCF1 C9E7D1","light:Avatar":"A74C29 D51C60 16264C 89C86C 11675F D97714","light:AvatarSelected":"9D3F39 60282B 4C92E3 89C86C 11675F D97714","light:Calendar":"D51C60 5A96D5 89C86C CE6F31","light:ControlBorder":"251414 273D75 0C6534","light:Divider":"D9948E 75ADDD 8CC39A","light:Field":"F2C0BB BECBED A9DBB4","light:Focus":"7285A9 CE6F31","light:Folder":"D51C60 5A96D5 89C86C CE6F31","light:FolderText":"A74C29 B1275B 285DBB","light:Hover":"B7CADC A9DBB4 D5BCE7","light:Icons":"B47D78 D51C60 1166CC 12190B 668B82 9C4205","light:List":"E5C2BE C4DCF1 A9DBB4","light:Reader":"E5C2BE C4DCF1 A9DBB4","light:ReaderText":"A74C29 D51C60 1973BD","light:SecondaryText":"A74C29 D51C60 1166CC","light:SelectedText":"BED9C5 ECD082","light:Selection":"D51C60 83B5FA 89C86C CE6F31","light:Sidebar":"B7CADC","light:SidebarDivider":"E9B5AD 75ADDD A9DBB4","light:SidebarText":"A74C29 D51C60 1166CC","light:Text":"A74C29 D51C60 1973BD","light:Unread":"F2C0BB BECBED A9DBB4"};
  const y26PaletteDelta={"names":{"#991B1B":"Bloodstone Red","#C62828":"Carmine Lacquer","#E53935":"Signal Vermilion","#FF4030":"Flare Scarlet","#005D47":"Deep Jade","#2F780D":"Leaf Green","#005482":"Ocean Petrol","#2157CD":"Ultramarine Blue","#975900":"Burnt Amber","#FFD320":"Sunburst Yellow","#4520A1":"Imperial Indigo","#00A280":"Malachite Teal"},"roles":{"light:Selection":"991B1B C62828 E53935 FF4030 2F780D FFD320 4520A1 00A280","light:Folder":"991B1B C62828 E53935 FF4030 2F780D 2157CD FFD320 4520A1 00A280","light:Calendar":"991B1B C62828 E53935 FF4030 2F780D 2157CD FFD320 4520A1 00A280","light:Focus":"991B1B C62828 E53935 FF4030 2F780D 2157CD 4520A1","light:Action":"991B1B C62828 E53935 FF4030 2F780D FFD320 4520A1 00A280","light:Text":"991B1B C62828 005D47 2F780D 005482 2157CD 975900 4520A1","light:ReaderText":"991B1B C62828 005D47 2F780D 005482 2157CD 975900 4520A1","light:SidebarText":"991B1B C62828 005D47 2F780D 005482 975900 4520A1","light:Icons":"991B1B C62828 E53935 FF4030 005D47 2F780D 005482 975900 4520A1","light:Divider":"991B1B 005482 005D47","light:Avatar":"991B1B C62828 E53935 FF4030 005D47 2F780D 005482 975900 FFD320 4520A1 00A280","light:AvatarSelected":"991B1B C62828 E53935 FF4030 005D47 2F780D 005482 2157CD 975900 FFD320 4520A1 00A280","light:SecondaryText":"991B1B C62828 005D47 2F780D 005482 975900 4520A1","light:SelectedText":"991B1B C62828 005D47 2F780D 005482 2157CD 975900 4520A1","light:FolderText":"991B1B C62828 005D47 2F780D 005482 975900 4520A1","light:ActionText":"991B1B C62828 005D47 2F780D 005482 2157CD 975900 4520A1","light:SidebarDivider":"991B1B 005482 005D47","light:ControlBorder":"991B1B C62828 E53935 FF4030 005D47 2F780D 005482 2157CD 975900 4520A1","light:SidebarFocus":"991B1B C62828 E53935 FF4030 2F780D 2157CD 4520A1","light:ActionBorder":"991B1B C62828 E53935 767A8C D7D9FF 7725D3 285DBB D51C60 D2B369 986038 EAC59D 376F87 6757AA 39704E 768B78 A05076 9D3F39 605A75 005D47 2F780D 005482 FFD320 4520A1 00A280 153D69 25282D 2D3C20 442632 454856 454E99 55501A 5BB8DF 64C9AC 65E0E8 67DB71 683F68 6A6B0B 702543 735A30 7A3A19 83B8FF 883650 8A4FA8 967DA4 9C8354 A9BCA6 B6A2F2 B9C0D2 C3DF70 CC9891 CF9FCB E3F15F EAB9F2 F0C05D F0F9F0 F28B98 F29A66","dark:Sidebar":"991B1B 005D47 005482 4520A1","dark:Selection":"991B1B C62828 E53935 FF4030 2F780D 005482 2157CD 975900 FFD320 4520A1 00A280","dark:Folder":"991B1B C62828 E53935 FF4030 2F780D 2157CD 975900 FFD320 4520A1 00A280","dark:Calendar":"991B1B C62828 E53935 FF4030 2F780D 2157CD 975900 FFD320 4520A1 00A280","dark:Focus":"C62828 E53935 FF4030 2F780D 975900 FFD320 00A280","dark:Action":"991B1B C62828 E53935 FF4030 005D47 2F780D 005482 2157CD 975900 FFD320 4520A1 00A280","dark:Text":"FF4030 FFD320 00A280","dark:ReaderText":"FF4030 FFD320 00A280","dark:SidebarText":"FF4030 FFD320 00A280","dark:Icons":"C62828 E53935 FF4030 2F780D 975900 FFD320 00A280","dark:Divider":"C62828 2157CD 00A280","dark:Avatar":"991B1B C62828 E53935 FF4030 2F780D 005482 2157CD 975900 FFD320 4520A1 00A280","dark:AvatarSelected":"991B1B C62828 E53935 FF4030 005D47 2F780D 005482 975900 FFD320 4520A1 00A280","dark:Unread":"991B1B 005D47 005482 4520A1","dark:Hover":"991B1B 005D47 005482 4520A1","dark:SecondaryText":"FF4030 FFD320 00A280","dark:SelectedText":"FFD320","dark:FolderText":"FFD320","dark:ActionText":"FFD320","dark:SidebarDivider":"C62828 2157CD 00A280","dark:Field":"991B1B 005D47 005482 4520A1","dark:ControlBorder":"C62828 E53935 FF4030 2F780D 975900 FFD320 00A280","dark:SidebarFocus":"C62828 E53935 FF4030 2F780D 975900 FFD320 00A280","dark:ActionBorder":"991B1B C62828 E53935 6B4CE0 F2F2F2 4C92E3 808796 75ADDD 1973BD E29339 D51C60 D2B369 C08858 A99BE9 8CC39A D28EB1 7DD4C9 ECA07A BCC0C6 55558D 005D47 2F780D 005482 2157CD 975900 FFD320 4520A1 00A280 5D5D5D 67DB71 727272 819A83 A28CAD B47D78 B7A17C BCE5F0 C3DF70 CC5D86 CE6F31 D3A0E8 E3F15F E9B5AD EAB9F2 F078CF F0C05D F28B98"}};
  // Targeted 0.1.94.27 picker additions. Preset recipes above retain exact RGB.
  const y26CatalogueCarry={"light:Sidebar":[["#4E5061","Carbon Violet"],["#E9BCA7","Clay Studio"],["#F3F6FA","Cloudline"],["#F0F0F3","Vivid Violet"],["#CBD8DA","Quiet Slate"],["#232A38","Navy Contrast"],["#282A2E","Charcoal Rail"],["#F2F3F5","Blue & Amber"],["#282D3A","Raspberry Slate"],["#60282B","Bordeaux"],["#EEF1F4","outlook"]],"light:Selection":[["#9295C4","Carbon Violet"],["#E8C2AA","Clay Studio"],["#D6E5FA","Cloudline"],["#BFD5D5","Quiet Slate"],["#DAE6F9","Navy Contrast"],["#D3E6FA","Blue & Amber"],["#46485E","Raspberry Slate"],["#EAC6C1","Bordeaux"],["#D9E9F9","outlook"],["#1166CC","apple"],["#E1F1FC","spark"]],"light:Avatar":[["#9295C4","Carbon Violet"],["#E8C2AA","Clay Studio"],["#D6E5FA","Cloudline"],["#BFD5D5","Quiet Slate"],["#DAE6F9","Navy Contrast"],["#D3E6FA","Blue & Amber"],["#46485E","Raspberry Slate"],["#EAC6C1","Bordeaux"],["#D9E9F9","outlook"],["#1166CC","apple"],["#E1F1FC","spark"]],"light:Folder":[["#696B7E","Carbon Violet"],["#DDA88D","Clay Studio"],["#D1E2F8","Cloudline"],["#B8CDCF","Quiet Slate"],["#354866","Navy Contrast"],["#E0E2E7","Blue & Amber"],["#46485E","Raspberry Slate"],["#803A3A","Bordeaux"],["#DCEAF8","outlook"],["#1169B3","spark"]],"light:Calendar":[["#696B7E","Carbon Violet"],["#DDA88D","Clay Studio"],["#D1E2F8","Cloudline"],["#B8CDCF","Quiet Slate"],["#354866","Navy Contrast"],["#E0E2E7","Blue & Amber"],["#46485E","Raspberry Slate"],["#803A3A","Bordeaux"],["#DCEAF8","outlook"],["#1169B3","spark"]],"light:Focus":[["#555B9A","Carbon Violet"],["#3E6F7A","Quiet Slate"],["#993F39","Bordeaux"],["#245EAA","outlook"]],"light:Action":[["#9295C4","Carbon Violet"],["#C8E5F9","Cloudline"],["#7725D3","Vivid Violet"],["#537B87","Quiet Slate"],["#285DBB","Navy Contrast"],["#EBCDD0","Warm Rose"],["#D97714","Blue & Amber"],["#9D3F39","Bordeaux"],["#2269B2","outlook"]],"light:SidebarText":[["#F1F2F5","Carbon Violet"],["#263B40","Quiet Slate"],["#293541","Blue & Amber"]],"light:Icons":[["#D4D5E0","Carbon Violet"],["#465C61","Quiet Slate"]],"dark:Sidebar":[["#282124","Warm Rose"],["#5C3326","Clay Studio"],["#19181F","Carbon Violet"],["#121212","Cloudline"],["#272B31","Quiet Slate"],["#212A3B","Navy Contrast"],["#25262B","Blue & Amber"],["#1B1C1E","Raspberry Slate"],["#4F2224","Bordeaux"],["#161616","outlook"],["#212026","yahoo"]],"dark:List":[["#1F1B1C","Warm Rose"],["#2E211C","Clay Studio"],["#111016","Carbon Violet"],["#181818","Cloudline"],["#1D2025","Quiet Slate"],["#161C26","Navy Contrast"],["#1D1D20","Blue & Amber"],["#1E1E1E","Raspberry Slate"],["#251414","Bordeaux"],["#222222","outlook"],["#18171B","yahoo"],["#15171B","spark"]],"dark:Reader":[["#242021","Warm Rose"],["#392820","Clay Studio"],["#15141A","Carbon Violet"],["#22262B","Quiet Slate"],["#19202B","Navy Contrast"],["#242529","Blue & Amber"],["#1E1E1E","Raspberry Slate"],["#341C1C","Bordeaux"],["#202124","apple"],["#202328","spark"]],"dark:AvatarSelected":[["#1F1B1C","Warm Rose"],["#2E211C","Clay Studio"],["#111016","Carbon Violet"],["#181818","Cloudline"],["#1D2025","Quiet Slate"],["#161C26","Navy Contrast"],["#1D1D20","Blue & Amber"],["#1E1E1E","Raspberry Slate"],["#251414","Bordeaux"],["#222222","outlook"],["#18171B","yahoo"],["#15171B","spark"]],"dark:Action":[["#974552","Warm Rose"],["#6B4CE0","Carbon Violet"],["#F2F2F2","Cloudline"],["#75ADDD","Quiet Slate"],["#2D65C2","Navy Contrast"],["#E29339","Blue & Amber"],["#D9948E","Bordeaux"],["#4C92E3","outlook"],["#7737D0","yahoo"]],"light:List":[["#FFF5EF","Clay Studio"],["#F2F3F5","Carbon Violet"],["#F2F6F6","Quiet Slate"],["#FFF8F4","Bordeaux"],["#FFFFFF","outlook"]],"light:AvatarSelected":[["#FFF5EF","Clay Studio"],["#F2F3F5","Carbon Violet"],["#F2F6F6","Quiet Slate"],["#FFF8F4","Bordeaux"],["#FFFFFF","outlook"]],"dark:Selection":[["#6B3A28","Clay Studio"],["#6B4CE0","Carbon Violet"],["#434343","Cloudline"],["#333C48","Quiet Slate"],["#293F63","Navy Contrast"],["#214963","Charcoal Rail"],["#203D5A","Blue & Amber"],["#46485E","Raspberry Slate"],["#713D3D","Bordeaux"],["#163451","outlook"]],"dark:Avatar":[["#6B3A28","Clay Studio"],["#6B4CE0","Carbon Violet"],["#434343","Cloudline"],["#333C48","Quiet Slate"],["#293F63","Navy Contrast"],["#214963","Charcoal Rail"],["#203D5A","Blue & Amber"],["#46485E","Raspberry Slate"],["#713D3D","Bordeaux"],["#163451","outlook"]],"dark:Folder":[["#75412D","Clay Studio"],["#292831","Carbon Violet"],["#444444","Cloudline"],["#414954","Quiet Slate"],["#384C6B","Navy Contrast"],["#363F4A","Blue & Amber"],["#46485E","Raspberry Slate"],["#733637","Bordeaux"],["#193650","outlook"],["#214D75","spark"]],"dark:Calendar":[["#75412D","Clay Studio"],["#292831","Carbon Violet"],["#444444","Cloudline"],["#414954","Quiet Slate"],["#384C6B","Navy Contrast"],["#363F4A","Blue & Amber"],["#46485E","Raspberry Slate"],["#733637","Bordeaux"],["#193650","outlook"],["#214D75","spark"]],"dark:Divider":[["#5D4032","Clay Studio"],["#383838","Cloudline"],["#3D434C","Quiet Slate"],["#344053","Navy Contrast"],["#542F2F","Bordeaux"]],"light:Text":[["#24363B","Quiet Slate"],["#242B35","Blue & Amber"]],"light:ReaderText":[["#24363B","Quiet Slate"],["#242B35","Blue & Amber"]],"light:Divider":[["#D0DEDF","Quiet Slate"],["#D9E0EB","Navy Contrast"],["#E9D3CD","Bordeaux"]],"dark:Focus":[["#94C4F1","Quiet Slate"],["#F2C0BB","Bordeaux"],["#85B9F2","outlook"]],"dark:Text":[["#ECF0F4","Quiet Slate"],["#ECF0F4","Blue & Amber"]],"dark:ReaderText":[["#ECF0F4","Quiet Slate"],["#ECF0F4","Blue & Amber"]],"dark:SidebarText":[["#EAF0F5","Quiet Slate"],["#EBF0F4","Blue & Amber"]],"dark:Icons":[["#BCC5D0","Quiet Slate"]],"light:Reader":[["#FFFDFB","Bordeaux"]]};
  const y26ReleaseNames={"#191919":"Graphite Night","#1C1718":"Blackened Rosewood","#241E1E":"Soot Rose","#242424":"Charcoal Slate","#262838":"Midnight Periwinkle","#28251C":"Olive Soot","#292223":"Deep Cocoa Rose","#2B2420":"Roasted Umber","#302746":"Aubergine Shadow","#30291C":"Dark Olive Ink","#31264B":"Plum Ink","#322820":"Walnut Shadow","#352A24":"Dark Mocha","#3C3028":"Espresso Clay","#403B29":"Olive Smoke","#42332A":"Roasted Coffee Bark","#48362E":"Walnut Bark","#49372F":"Roasted Chestnut","#4F4320":"Dark Ochre","#504461":"Amethyst Ash","#514036":"Cocoa Ash","#51426F":"Dusky Wisteria","#54416F":"Heather Shadow","#562B32":"Deep Rose Garnet","#5C3D45":"Smoky Merlot","#5C4E25":"Burnished Olive","#5C502E":"Muted Olive Brown","#6244CB":"Royal Iris","#624636":"Chestnut Clay","#625D4F":"Warm Stone Grey","#644633":"Toasted Cinnamon","#644E40":"Walnut Patina","#6948E8":"Violet Current","#72523D":"Russet Umber","#765A12":"Golden Ochre Ink","#80640D":"Antique Ochre","#837B67":"Lichen Stone","#858176":"Warm Flint","#924625":"Burnt Sienna Ink","#AE8C19":"Mustard Gold","#AF9BFF":"Luminous Lilac","#B8542E":"Copper Terracotta","#C6C3B7":"Pewter Linen","#CFBFFF":"Lilac Glow","#D3BFAF":"Sandstone Taupe","#D7CBF5":"Wisteria Veil","#D9D1F4":"Lavender Silk","#DDBDA6":"Apricot Sandstone","#DDE0E8":"Pearl Slate","#DFC5B1":"Almond Clay","#E1DFD5":"Limestone Grey","#E2D9FB":"Iris Frost","#E39AAA":"Rose Petal","#E6D5A2":"Golden Linen","#E8BD35":"Marigold Yellow","#E9D0BC":"Pale Apricot Clay","#EAA1AE":"Blush Coral","#EADDD2":"Almond Linen","#EBE6F5":"Pale Lilac Fog","#EEE2D8":"Pale Sandstone","#EEE5C6":"Oat Gold","#F0EEE6":"Oyster Linen","#F1C83D":"Sunflower Yellow","#F2AA85":"Apricot Coral","#F2E3A2":"Primrose Cream","#F3F1E8":"Ivory Mist","#F4EDE7":"Warm Porcelain","#F5F0FF":"Violet Porcelain","#F5F4EF":"Ivory Paper","#F5F6F8":"Frost Paper","#F6B895":"Peach Nectar","#F7E9AE":"Buttercream Yellow","#F8EDB8":"Pale Sunbeam","#F8F0E9":"Cream Porcelain","#FAF9F6":"Chalk Linen","#FFF4CE":"Lemon Chiffon","#0769B6":"Clear Azure Blue","#0C58CF":"Royal Cobalt Blue","#0F0D13":"Black Violet Ink","#101117":"Night Graphite Blue","#111111":"Coal Black","#131313":"Obsidian Black","#151719":"Ink Graphite","#152D50":"Deep Maritime Blue","#16141B":"Blackened Amethyst","#176BAD":"Atlantic Azure","#191B1D":"Blackened Steel","#1B1B1B":"Soft Carbon Black","#1B1C1F":"Mineral Carbon Slate","#1B1E20":"Graphite Ink","#1C1442":"Mineral Midnight Iris","#1C1E20":"Deep Iron Grey","#1D1C1E":"Charcoal Violet","#1E1A1A":"Blackened Wine","#1E2022":"Blackened Steel Grey","#1F252E":"Deep Storm Slate","#202428":"Deep Iron Slate","#203B60":"Mineral Midnight Denim","#212A31":"Deep Harbour Slate","#21476B":"Deep Ocean Denim","#231D1D":"Sooted Wine","#242627":"Dark Iron Grey","#24282C":"Dark Iron Slate","#242934":"Deep Twilight Slate","#26222C":"Dark Ash Plum","#262A34":"Dark Ink Slate","#272120":"Smoked Cocoa Wine","#27313C":"Deep Storm Blue","#283344":"Dark Mineral Blue","#292D3C":"Dark Blue Graphite","#2A1E59":"Deep Iris Purple","#2A2733":"Dark Heather Charcoal","#2A2C2F":"Dark Carbon Steel","#2B3D48":"Deep Storm Teal","#2B557C":"Ocean Steel Blue","#2B65DC":"Vivid Cornflower Blue","#2B65DE":"Bright Cornflower Blue","#2C2C2C":"Dense Charcoal Grey","#2D2F33":"Graphite Steel","#2D3236":"Dark Gunmetal Slate","#2E3236":"Carbon Gunmetal","#302626":"Smoked Burgundy","#303236":"Dark Alloy Grey","#312F36":"Charcoal Heather","#313131":"Dense Graphite Grey","#313841":"Dark Fjord Slate","#332829":"Smoked Wine Plum","#333333":"Solid Graphite Grey","#33343A":"Coal Slate","#333E48":"Dark Harbour Grey","#342729":"Blackened Claret","#343435":"Mineral Graphite Ash","#344153":"Dark Denim Slate","#354956":"Storm Harbour Blue","#373C41":"Dark Steel Slate","#393B3C":"Dark Ash Steel","#3A2E2D":"Warm Wine Charcoal","#3C2D2D":"Dusky Oxblood","#3C3C3E":"Dark Zinc Grey","#3E414A":"Muted Iron Slate","#403132":"Smoked Claret","#41445A":"Dark Dusky Indigo","#4565C9":"Cornflower Indigo","#474747":"Soft Graphite Grey","#483437":"Deep Mulled Wine","#495760":"Muted Fjord Slate","#4987B8":"Dusty Lake Blue","#4A88B9":"Soft Lake Blue","#4C585E":"Muted Harbour Teal","#4D383A":"Dark Mulled Claret","#4D5D73":"Storm Denim Grey","#4E3436":"Deep Merlot","#518FC0":"Mineral Powdered Steel Blue","#55616A":"Muted Steel Slate","#5683A3":"Dusty Fjord Blue","#585858":"Medium Carbon Grey","#58636B":"Dusty Mineral Slate","#593739":"Deep Wine Red","#593BD5":"Saturated Iris Purple","#6443E5":"Electric Iris Purple","#646D75":"Muted Pewter Blue","#654549":"Dusty Dark Claret","#654B4E":"Muted Mulled Wine","#674244":"Deep Dusty Burgundy","#6D49FD":"Radiant Electric Violet","#6D4BFC":"Brilliant Electric Violet","#6DB1E2":"Clear Sky Blue","#6E9BBB":"Muted Sky Denim","#733337":"Deep Rosewood Red","#743438":"Dark Raspberry Wine","#78B6E1":"Powder Sky Blue","#7B2CF4":"Vivid Orchid Violet","#8D9194":"Cool Pewter Grey","#8EA3F2":"Mineral Periwinkle Blue","#91454A":"Muted Claret Red","#969696":"Neutral Silver Grey","#997C7A":"Dusty Rose Taupe","#A0A5AA":"Cool Steel Mist","#A8C7F5":"Light Cornflower Mist","#A91F55":"Deep Raspberry Pink","#AAB2B9":"Cool Alloy Mist","#B6BBC0":"Silver Alloy Mist","#C4E7FE":"Pale Azure Sky","#C9DBF5":"Pale Denim Mist","#CBD2D7":"Mineral Silver Cloud Blue","#D3E3FA":"Pale Cornflower Fog","#D4E4FC":"Light Cornflower Cloud","#D5D2E8":"Pale Heather Fog","#D69B96":"Dusty Blush Red","#D6D8DA":"Cool Silver Cloud","#D8E6F9":"Soft Cornflower Haze","#D9D6EB":"Light Lavender Fog","#D9E4EC":"Pale Fjord Mist","#DAE9FB":"Pale Sky Denim","#DDE8FC":"Iced Cornflower Blue","#DDEAF5":"Iced Fjord Blue","#DFAAA5":"Dusty Salmon Rose","#DFE7F3":"Frosted Denim Mist","#E0C8C5":"Pale Mulled Rose","#E0E3E6":"Pale Steel Grey","#E4D8D6":"Misty Wine Rose","#E4E0F4":"Frosted Iris Mist","#E4E4E4":"Light Neutral Ash","#E4E6E8":"Frosted Steel Grey","#E4EEFC":"Iced Cornflower Mist","#E5BCB9":"Pale Dusty Claret","#E6BEB7":"Pale Warm Rose","#E7F0F8":"Iced Harbour Blue","#E8E8E8":"Light Pearl Grey","#E9D5D2":"Pale Wine Fog","#E9EBEE":"Iced Silver Slate","#E9ECEE":"Iced Mineral Grey","#EAEFF6":"Frosted Denim Cloud","#EAF0F7":"Glacial Denim Mist","#ECE0E0":"Pale Rose Ash","#ECF2FF":"Glacial Cornflower Blue","#ECF8FA":"Iced Aqua Mist","#EDEFF1":"Iced Alloy Grey","#EFF2F4":"Glacial Steel Grey","#F0E5E3":"Pearled Wine Mist","#F28B09":"Bright Tangerine Gold","#F2F6FB":"Snowy Denim Mist","#F3D1D2":"Pale Blush Raspberry","#F4F5F5":"Snowy Neutral Grey","#F4F7FC":"Snowy Periwinkle Mist","#F5F2FF":"Snowy Iris White","#F5F5F6":"Pearl Ash White","#F6F4F3":"Pearl Warm Grey","#F6F6F5":"Soft Ivory Grey","#F6F7F7":"Frosted Neutral Grey","#F6F9FC":"Arctic Sky White","#F7F3F2":"Pearl Rose White","#F7F7F7":"Chalk Grey","#F7F7F8":"Arctic Ash","#F8F5F4":"Porcelain Wine White","#F8F8F7":"Soft Alabaster White","#F9F9FA":"Pearl Cool White","#F9FAFD":"Snowy Blue White","#FCF9F8":"Porcelain Blush White","#FFDADA":"Mineral Pale Coral Blush","#FFFDFC":"Warm Porcelain White","#121312":"Blackened Forest Ash","#2168B4":"Maritime Royal Blue","#242524":"Neutral Pine Charcoal","#2476CC":"Clear Cobalt Blue","#282828":"Dense Coal Grey","#2D2D2D":"Solid Carbon Grey","#333C45":"Deep Alloy Slate","#393939":"Deep Graphite Ash","#465468":"Dusty Blue Slate","#62ADF9":"Clear Cornflower Sky","#A45600":"Deep Amber Ochre","#E1EDFB":"Iced Denim Sky","#E5ECF5":"Pale Blue Steel","#EBEBEB":"Pearl Neutral Grey","#EBF4FE":"Iced Powder Sky","#F6F6F6":"Frosted Chalk Grey","#F7F3ED":"Warm Parchment White","#FAFAFA":"Snowy Chalk White","#FE9303":"Brilliant Amber Orange","#F6F6F7":"Pale Grey","#D0E5FA":"Pale Blue","#E8E8E9":"Mineral Pale Grey","#106CB9":"Mineral Dark Blue","#EDF3FC":"Mineral Pale Blue","#26323F":"Mineral Deep Blue","#151515":"Deep Grey","#0B2F4A":"Velvet Deep Blue","#469EF4":"Clear Blue","#10619F":"Velvet Dark Blue","#0D3C5B":"Harbour Deep Blue","#F0F0F0":"Velvet Pale Grey","#2F6CD5":"Mineral Clear Blue","#F4F8FF":"Velvet Pale Blue","#29292B":"Mineral Deep Grey","#131314":"Velvet Deep Grey","#141415":"Harbour Deep Grey","#A065EF":"Clear Violet","#29282B":"Glacier Deep Grey","#27292D":"Glacier Deep Blue","#E6F1FD":"Harbour Pale Blue","#B6DBFD":"Light Blue","#0757C8":"Harbour Dark Blue","#F4F6F7":"Glacier Pale Blue","#292B2F":"Cloud Deep Blue","#202225":"Slate Deep Blue","#1A3451":"Silk Deep Blue","#173D67":"Dusk Deep Blue","#30343A":"Mist Deep Blue","#8D8A98":"Muted Violet","#686672":"Muted Grey","#0C56CC":"Velvet Clear Blue","#ECF1F8":"Cloud Pale Blue","#03ABC0":"Dark Teal","#152B32":"Mineral Deep Teal","#0097FE":"Harbour Clear Blue","#142A3B":"Pearl Deep Blue","#ECEEF8":"Slate Pale Blue","#7C58C0":"Mineral Muted Violet","#1972E7":"Glacier Clear Blue","#8D494D":"Dark Rose","#1C1C1C":"Cloud Deep Grey","#383A3C":"Slate Deep Grey","#EDEDED":"Harbour Pale Grey","#ECF0F8":"Silk Pale Blue","#A16F72":"Mineral Muted Rose","#896FFF":"Light Violet","#4DB6FE":"Cloud Clear Blue","#4DBEFE":"Slate Clear Blue","#FEB2B6":"Light Rose","#E1E1E1":"Glacier Pale Grey","#FCF9F7":"Pale Amber","#EEF6FC":"Dusk Pale Blue","#242B34":"Frost Deep Blue","#092436":"Ink Deep Blue","#3E3E3E":"Silk Deep Grey","#13110F":"Deep Amber","#272523":"Dusk Deep Grey","#3D3B39":"Mist Deep Grey","#6EB4F4":"Bright Harbor Cornflower"};
  const y26ReleaseCatalogue={"light:Sidebar":{"#302746":["Carbon Violet","#302746"],"#EADDD2":["Clay Studio","#EADDD2"],"#FFFAF6":["Clay Studio","#FFFAF6"],"#F8F5F1":["Sunlit Yellow","#F5F4EF"],"#FFFFFF":["Sunlit Yellow","#FFFFFF","Quiet Slate","Blue & Amber","#FAFAFA","Sunlit Yellow #FFFFFF Quiet Slate Blue & Amber #FAFAFA Cloudline Harbor Blue Silver Mist Vivid Violet Navy Contrast Warm Rose Charcoal Rail Raspberry Slate Obsidian Gold Nordic Mist Modernbird Classic Muted Lavender Neutral OLED Evergreen Juniper Marina Rosewood"],"#1C1442":["Carbon Violet","#1C1442"],"#F4F4F4":["Carbon Violet","#F8F8F7","Quiet Slate","#F6F7F7"],"#F9FAFD":["Cloudline","#F9FAFD"],"#F2F3F5":["Vivid Violet","#F5F5F6"],"#242934":["Navy Contrast","#242934"],"#1B1C1F":["Charcoal Rail","#1B1C1F"],"#292D3C":["Raspberry Slate","#292D3C"],"#483437":["Bordeaux","#483437"],"#FCF9F8":["Bordeaux","#FCF9F8","#FFFDFC"],"#F6F6F7":["outlook","#F6F6F7"],"#27292D":["spark","#27292D"],"#F4F7FC":["zoho","#F4F7FC"],"#ECEEF8":["infomaniak","#ECEEF8"],"#FAFAFA":["outlook","#FAFAFA"],"#FCF9F7":["outlook","#FCF9F7"],"#E8EEF0":["Nordic Mist Cloudline Harbor Blue Cool Pale Grey"]},"light:Selection":{"#E2D9FB":["Carbon Violet","#E2D9FB"],"#D7CBF5":["Carbon Violet","#D7CBF5"],"#E9D0BC":["Clay Studio","#E9D0BC"],"#DDBDA6":["Clay Studio","#DDBDA6"],"#F8EDB8":["Sunlit Yellow","#F8EDB8"],"#F2E3A2":["Sunlit Yellow","#F2E3A2"],"#6443E5":["Carbon Violet","#6443E5"],"#593BD5":["Carbon Violet","#593BD5"],"#D6E5FA":["Cloudline","#D3E3FA"],"#C9DBF5":["Cloudline","#C9DBF5"],"#E7F0F8":["Quiet Slate","#E7F0F8"],"#DDEAF5":["Quiet Slate","#DDEAF5"],"#ECF2FF":["Navy Contrast","#ECF2FF"],"#DDE8FC":["Navy Contrast","#DDE8FC"],"#EBF4FE":["Blue & Amber","#EBF4FE"],"#E1EDFB":["Blue & Amber","#E1EDFB","Raspberry Slate","#E4EEFC"],"#D8E6F9":["Raspberry Slate","#D8E6F9"],"#E9D5D2":["Bordeaux","#E9D5D2"],"#E0C8C5":["Bordeaux","#E0C8C5"],"#D0E5FA":["outlook","#D0E5FA"],"#2F6CD5":["apple","#2F6CD5"],"#E6F1FD":["spark","#E6F1FD"],"#B6DBFD":["spark","#B6DBFD"],"#E4EEFC":["infomaniak","#E4EEFC"],"#E1E1E1":["outlook","#E1E1E1"],"#EEF6FC":["outlook","#EEF6FC"],"#D3E2E8":["Nordic Mist Charcoal Rail Pale Cyan"],"#D9E9F9":["Harbor Blue Blue & Amber Navy Contrast Pale Blue 2"],"#1166CC":["Silver Mist Blue Blue 3"]},"light:Avatar":{"#54416F":["Carbon Violet","#54416F"],"#DFC5B1":["Clay Studio","#DFC5B1"],"#EEE5C6":["Sunlit Yellow","#EEE5C6"],"#2A1E59":["Carbon Violet","#2A1E59"],"#D6E5FA":["Cloudline","#D4E4FC","Cloudline Blue & Amber Harbor Blue Midnight Dusty Indigo Midnight Muted Lavender Midnight Azure Midnight Cobalt Midnight Sky Midnight Petrol Midnight Teal Midnight Jade Midnight Emerald Midnight Moss Midnight Limeleaf Midnight Gold Midnight Orange Midnight Coral Midnight Red Midnight Rose Midnight Magenta Midnight Berry Midnight Violet Midnight Periwinkle Midnight Denim Midnight Aqua Midnight Pine Midnight Olive Midnight Copper Midnight Rust Midnight Brick Midnight Plum Midnight Orchid Midnight Lilac Midnight Sapphire Midnight Lagoon Midnight Tangerine Midnight Sunflower Midnight Graphite Midnight Electric Iris Midnight Muted Sage Midnight Champagne Midnight Muted Peach Midnight Dusty Rose Midnight Dusty Crimson Midnight Soft Graphite Midnight Mist Grey Navy Contrast Slate Dusty Indigo Slate Muted Lavender Slate Azure Slate Cobalt Slate Sky Slate Petrol Slate Teal Slate Jade Slate Emerald Slate Moss Slate Limeleaf Slate Gold Slate Orange Slate Coral Slate Red Slate Rose Slate Magenta Slate Berry Slate Violet Slate Periwinkle Slate Denim Slate Aqua Slate Pine Slate Olive Slate Copper Slate Rust Slate Brick Slate Plum Slate Orchid Slate Lilac Slate Sapphire Slate Lagoon Slate Tangerine Slate Sunflower Slate Graphite Slate Electric Iris Slate Muted Sage Slate Champagne Slate Muted Peach Slate Dusty Rose Slate Dusty Crimson Slate Soft Graphite Slate Mist Grey Pale Blue 1 #D4E4FC"],"#E9ECEE":["Quiet Slate","#E9ECEE","Blue & Amber","#EBEBEB"],"#3E414A":["Navy Contrast","#3E414A"],"#46485E":["Raspberry Slate","#41445A"],"#654549":["Bordeaux","#654549"],"#E1F1FC":["Charcoal Rail Nordic Mist Pale Blue 2 Pale Blue 3"],"#1166CC":["Silver Mist Blue Blue 3"]},"light:AvatarSelected":{"#54416F":["Carbon Violet","#54416F"],"#DFC5B1":["Clay Studio","#DFC5B1"],"#EEE5C6":["Sunlit Yellow","#EEE5C6"],"#2A1E59":["Carbon Violet","#2A1E59"],"#D4E4FC":["Cloudline","#D4E4FC"],"#E9ECEE":["Quiet Slate","#E9ECEE","Blue & Amber","#EBEBEB"],"#3E414A":["Navy Contrast","#3E414A"],"#41445A":["Raspberry Slate","#41445A"],"#654549":["Bordeaux","#654549"],"#F2F6F6":["Quiet Slate Carbon Violet Cloudline Harbor Blue Silver Mist Vivid Violet Navy Contrast Warm Rose Charcoal Rail Blue & Amber Raspberry Slate Obsidian Gold Nordic Mist Sunlit Yellow Modernbird Classic Muted Lavender Neutral OLED Graphite Graphite Silk Marina Rosewood Off White 1"]},"light:Folder":{"#54416F":["Carbon Violet","#54416F"],"#DFC5B1":["Clay Studio","#DFC5B1"],"#EEE5C6":["Sunlit Yellow","#EEE5C6"],"#2A1E59":["Carbon Violet","#2A1E59"],"#D1E2F8":["Cloudline","#D4E4FC","Cloudline Harbor Blue Silver Mist Pale Blue Pale Blue 1 #D4E4FC"],"#E9ECEE":["Quiet Slate","#E9ECEE"],"#3E414A":["Navy Contrast","#3E414A"],"#EBEBEB":["Blue & Amber","#EBEBEB"],"#41445A":["Raspberry Slate","#41445A"],"#654549":["Bordeaux","#654549"],"#E8E8E9":["outlook","#E8E8E9"],"#0757C8":["spark","#0757C8"],"#D0E5FA":["outlook","#D0E5FA"],"#1169B3":["Charcoal Rail Blue 3"]},"light:Calendar":{"#6244CB":["Carbon Violet","#6244CB"],"#54416F":["Carbon Violet","#54416F"],"#EBE6F5":["Carbon Violet","#EBE6F5"],"#DFC5B1":["Clay Studio","#DFC5B1"],"#EEE2D8":["Clay Studio","#EEE2D8"],"#765A12":["Sunlit Yellow","#765A12"],"#EEE5C6":["Sunlit Yellow","#EEE5C6"],"#F0EEE6":["Sunlit Yellow","#F0EEE6"],"#2A1E59":["Carbon Violet","#2A1E59"],"#6D4BFC":["Carbon Violet","#6D4BFC"],"#D1E2F8":["Cloudline","#D4E4FC","Cloudline Harbor Blue Silver Mist Pale Blue Pale Blue 1 #D4E4FC"],"#EAF0F7":["Cloudline","#EAF0F7"],"#DFE7F3":["Cloudline","#DFE7F3"],"#176BAD":["Quiet Slate","#176BAD"],"#E9ECEE":["Quiet Slate","#E9ECEE"],"#F4F5F5":["Quiet Slate","#F4F5F5","Navy Contrast","#F7F7F7"],"#D9E4EC":["Quiet Slate","#D9E4EC"],"#3E414A":["Navy Contrast","#3E414A"],"#EBEBEB":["Blue & Amber","#EBEBEB"],"#E5ECF5":["Blue & Amber","#E5ECF5"],"#41445A":["Raspberry Slate","#41445A"],"#ECF8FA":["Raspberry Slate","#ECF8FA"],"#91454A":["Bordeaux","#91454A"],"#654549":["Bordeaux","#654549"],"#F0E5E3":["Bordeaux","#F0E5E3"],"#EEE0E0":["Bordeaux","#ECE0E0"],"#0097FE":["infomaniak","#0097FE"],"#1972E7":["emclient","#1972E7"],"#D0E5FA":["outlook","#D0E5FA"],"#106CB9":["outlook","#106CB9"],"#1169B3":["Charcoal Rail Blue 3"]},"light:Focus":{"#6948E8":["Carbon Violet","#6948E8"],"#6244CB":["Carbon Violet","#6244CB"],"#80640D":["Sunlit Yellow","#80640D"],"#FFFFFF":["Carbon Violet","#FFFFFF"],"#518FC0":["Quiet Slate","#518FC0"],"#4987B8":["Quiet Slate","#4987B8"],"#A91F55":["Raspberry Slate","#A91F55"],"#91454A":["Bordeaux","#91454A"],"#E4E0F4":["Modernbird Classic \u00b7 Dusty Indigo","#E4E0F4","Modernbird Classic \u00b7 Muted Lavender"],"#106CB9":["outlook","#106CB9"],"#0097FE":["infomaniak","#0097FE"],"#245EAA":["Harbor Blue Blue & Amber Navy Contrast Neutral Azure Graphite Azure OLED Azure Slate Azure Midnight Azure Lavender Azure Tidepool Azure Evergreen Azure Juniper Azure Warm Azure Dune Azure Terracotta Azure Burgundy Azure Mulberry Azure Espresso Azure Blue 2"]},"light:Action":{"#6948E8":["Carbon Violet","#6948E8"],"#F1C83D":["Sunlit Yellow","#F1C83D"],"#6D4BFC":["Carbon Violet","#6D4BFC"],"#C4E7FE":["Cloudline","#C4E7FE"],"#7B2CF4":["Vivid Violet","#7B2CF4"],"#0769B6":["Quiet Slate","#0769B6"],"#2B65DE":["Navy Contrast","#2B65DE"],"#F3D1D2":["Warm Rose","#F3D1D2"],"#FE9303":["Blue & Amber","#FE9303"],"#91454A":["Bordeaux","#91454A"],"#106CB9":["outlook","#106CB9"],"#FFFFFF":["gmail","#FFFFFF"],"#0C56CC":["gmail","#0C56CC"],"#03ABC0":["infomaniak","#03ABC0"],"#0097FE":["infomaniak","#0097FE"],"#7C58C0":["infomaniak","#7C58C0"],"#1170BD":["Charcoal Rail Harbor Blue Blue 3 Blue 5"]},"light:SidebarText":{"#F0EFFA":["Carbon Violet","#F5F0FF"],"#28251C":["Sunlit Yellow","#28251C"],"#333E48":["Quiet Slate","#333E48"],"#282828":["Blue & Amber","#282828"]},"light:Icons":{"#D9D1F4":["Carbon Violet","#D9D1F4"],"#625D4F":["Sunlit Yellow","#625D4F"],"#495760":["Quiet Slate","#495760"]},"light:Hover":{"#E8E7F3":["Carbon Violet","#EBE6F5"],"#EEE5D9":["Clay Studio","#EEE2D8"],"#EDEBE4":["Sunlit Yellow","#F0EEE6"],"#E8F0F8":["Cloudline","#EAF0F7"],"#F4F5F7":["Quiet Slate","#F4F5F5","Navy Contrast","#F7F7F7"],"#F0E5E3":["Bordeaux","#F0E5E3"],"#EDF3FC":["outlook","#EDF3FC"],"#F4F6F7":["spark","#F4F6F7"],"#F6F6F5":["infomaniak","#F6F6F5"]},"light:SelectedText":{"#31264B":["Carbon Violet","#31264B"],"#51426F":["Carbon Violet","#51426F"],"#30291C":["Sunlit Yellow","#30291C"],"#5C502E":["Sunlit Yellow","#5C502E"],"#FFFFFF":["Carbon Violet","#FFFFFF"],"#F5F2FF":["Carbon Violet","#F5F2FF"],"#202428":["Quiet Slate","#202428"],"#58636B":["Quiet Slate","#58636B"],"#282828":["Blue & Amber","#282828"],"#465468":["Blue & Amber","#465468"],"#262A34":["Raspberry Slate","#262A34"],"#4D5D73":["Raspberry Slate","#4D5D73"],"#D2CFE5":["Modernbird Classic \u00b7 Dusty Indigo","#D5D2E8"],"#D9D6EB":["Modernbird Classic \u00b7 Muted Lavender","#D9D6EB"],"#F4F8FF":["apple","#F4F8FF"]},"light:ActionText":{"#FFFFFF":["Carbon Violet","#FFFFFF"],"#30291C":["Sunlit Yellow","#30291C"],"#733337":["Warm Rose","#733337"],"#243141":["gmail","#243141"],"#152B32":["infomaniak","#152B32"],"#142A3B":["infomaniak","#142A3B"],"#8D494D":["tuta","#8D494D"]},"light:SidebarDivider":{"#504461":["Carbon Violet","#504461"],"#D3BFAF":["Clay Studio","#D3BFAF"],"#E1DFD5":["Sunlit Yellow","#E1DFD5"],"#D9DDE1":["Quiet Slate","#D6D8DA"],"#654B4E":["Bordeaux","#654B4E"]},"light:SidebarFocus":{"#CFBFFF":["Carbon Violet","#CFBFFF"],"#80640D":["Sunlit Yellow","#80640D"],"#4A88B9":["Quiet Slate","#4A88B9"],"#E5BCB9":["Bordeaux","#E5BCB9"],"#106CB9":["outlook","#106CB9"]},"light:ActionBorder":{"#6948E8":["Carbon Violet","#6948E8"],"#AF9BFF":["Carbon Violet","#AF9BFF"],"#AE8C19":["Sunlit Yellow","#AE8C19"],"#6D4BFC":["Carbon Violet","#6D4BFC"],"#7B2CF4":["Vivid Violet","#7B2CF4"],"#0769B6":["Quiet Slate","#0769B6"],"#2B65DE":["Navy Contrast","#2B65DE"],"#A45600":["Blue & Amber","#A45600"],"#91454A":["Bordeaux","#91454A"],"#E5BCB9":["Bordeaux","#E5BCB9"],"#106CB9":["outlook","#106CB9"]},"dark:Sidebar":{"#282124":["Warm Rose","#292223"],"#181818":["Warm Rose","#1C1718","Sunlit Yellow","#191919","Cloudline","#161616"],"#242021":["Warm Rose","#241E1E","Sunlit Yellow","#202020"],"#48362E":["Clay Studio","#48362E"],"#2B241F":["Clay Studio","#2B2420"],"#392820":["Clay Studio","#352A24"],"#222222":["Sunlit Yellow","#242424","Charcoal Sunlit Yellow #242424 Harbor Blue Graphite Graphite Silk Raspberry Slate"],"#16141B":["Carbon Violet","#16141B"],"#111016":["Carbon Violet","#0F0D13","Carbon Violet #0F0D13 Modernbird Classic Muted Lavender Neutral Vivid Violet"],"#121212":["Cloudline","#111111","Cloudline Harbor Blue Obsidian Gold OLED Black Black 1 #111111"],"#1E2022":["Quiet Slate","#1E2022","#1C1E20"],"#101117":["Navy Contrast","#101117"],"#242627":["Navy Contrast","#242627"],"#2D2D2D":["Blue & Amber","#2D2D2D"],"#242524":["Blue & Amber","#242524"],"#1B1B1B":["Raspberry Slate","#1B1B1B"],"#1D1C1E":["Raspberry Slate","#1D1C1E"],"#342729":["Bordeaux","#342729"],"#1F1B1C":["Bordeaux","#1E1A1A"],"#272120":["Bordeaux","#272120"],"#151515":["outlook","#151515"],"#29292B":["apple","#29292B"],"#131314":["yahoo","#131314"],"#141415":["yahoo","#141415"],"#292B2F":["spark","#292B2F"],"#202225":["spark","#202225"],"#1C1C1C":["gmail","#1C1C1C"],"#131313":["gmail","#131313"],"#191B1D":["zoho","#191B1D"],"#2A2733":["proton","#2A2733"],"#303030":["infomaniak","#303030"],"#393939":["emclient","#393939"],"#202020":["outlook","#202020"],"#13110F":["outlook","#13110F"],"#272523":["outlook","#272523"],"#202328":["Charcoal Rail Blue & Amber Quiet Slate Silver Mist Cool Charcoal 1"],"#1C1E22":["Silver Mist Blue & Amber Charcoal Rail Quiet Slate"],"#19181F":["Carbon Violet Modernbird Classic Muted Lavender Neutral Vivid Violet Cool Black 1"]},"dark:Action":{"#ECA9B5":["Warm Rose","#ECA9B5"],"#E8BD35":["Sunlit Yellow","#E8BD35"],"#6D49FD":["Carbon Violet","#6D49FD"],"#FFFFFF":["Cloudline","#FFFFFF"],"#6DB1E2":["Quiet Slate","#6DB1E2"],"#2B65DC":["Navy Contrast","#2B65DC"],"#743438":["Warm Rose","#743438"],"#FE9303":["Blue & Amber","#FE9303"],"#D69B96":["Bordeaux","#D69B96"],"#10619F":["outlook","#10619F"],"#A065EF":["yahoo","#A065EF"],"#383A3C":["gmail","#383A3C"],"#0C56CC":["gmail","#0C56CC"],"#03ABC0":["infomaniak","#03ABC0"],"#4DB6FE":["infomaniak","#4DB6FE"],"#4C92E3":["Harbor Blue Neutral Cobalt Graphite Cobalt OLED Cobalt Slate Cobalt Midnight Cobalt Lavender Cobalt Tidepool Cobalt Evergreen Cobalt Juniper Cobalt Warm Cobalt Dune Cobalt Terracotta Cobalt Burgundy Cobalt Mulberry Cobalt Espresso Cobalt Blue 3"],"#7737D0":["Vivid Violet Violet 2"]},"dark:ActionText":{"#562B32":["Warm Rose","#562B32"],"#30291C":["Sunlit Yellow","#30291C"],"#FFDADA":["Warm Rose","#FFDADA"],"#141414":["yahoo","#141414"],"#EDEDED":["gmail","#EDEDED"],"#152B32":["infomaniak","#152B32"],"#142A3B":["infomaniak","#142A3B"],"#FEB2B6":["tuta","#FEB2B6"]},"dark:ActionBorder":{"#ECA9B5":["Warm Rose","#ECA9B5"],"#E8BD35":["Sunlit Yellow","#E8BD35"],"#6D49FD":["Carbon Violet","#6D49FD"],"#FFFFFF":["Cloudline","#FFFFFF"],"#6DB1E2":["Quiet Slate","#6DB1E2"],"#FE9303":["Blue & Amber","#FE9303"],"#D69B96":["Bordeaux","#D69B96"],"#10619F":["outlook","#10619F"]},"dark:Selection":{"#63452F":["Clay Studio","#644633"],"#72523D":["Clay Studio","#72523D"],"#4F4320":["Sunlit Yellow","#4F4320"],"#5C4E25":["Sunlit Yellow","#5C4E25"],"#6D49FD":["Carbon Violet","#6D49FD"],"#152D50":["Cloudline","#152D50"],"#203B60":["Cloudline","#203B60"],"#2B3D48":["Quiet Slate","#2B3D48"],"#354956":["Quiet Slate","#354956"],"#283344":["Navy Contrast","#283344"],"#344153":["Navy Contrast","#344153"],"#21476B":["Charcoal Rail","#21476B"],"#2B557C":["Charcoal Rail","#2B557C"],"#2476CC":["Blue & Amber","#2476CC"],"#2168B4":["Blue & Amber","#2168B4"],"#343435":["Raspberry Slate","#343435"],"#3C3C3E":["Raspberry Slate","#3C3C3E"],"#593739":["Bordeaux","#593739"],"#674244":["Bordeaux","#674244"],"#0B2F4A":["outlook","#0B2F4A"],"#1A3451":["spark","#1A3451"],"#173D67":["spark","#173D67"],"#3E3E3E":["outlook","#3E3E3E"],"#3D3B39":["outlook","#3D3B39"],"#163451":["Harbor Blue Blue & Amber Dark Navy 1"]},"dark:Avatar":{"#624636":["Clay Studio","#624636"],"#403B29":["Sunlit Yellow","#403B29"],"#26222C":["Carbon Violet","#26222C"],"#585858":["Cloudline","#585858"],"#2E3236":["Quiet Slate","#2E3236"],"#33343A":["Navy Contrast","#33343A"],"#393939":["Blue & Amber","#393939"],"#46485E":["Raspberry Slate","#41445A"],"#4E3436":["Bordeaux","#4E3436"],"#163451":["Harbor Blue Blue & Amber Dark Navy 1"]},"dark:AvatarSelected":{"#624636":["Clay Studio","#624636"],"#403B29":["Sunlit Yellow","#403B29"],"#26222C":["Carbon Violet","#26222C"],"#585858":["Cloudline","#585858"],"#2E3236":["Quiet Slate","#2E3236"],"#33343A":["Navy Contrast","#33343A"],"#393939":["Blue & Amber","#393939"],"#41445A":["Raspberry Slate","#41445A"],"#4E3436":["Bordeaux","#4E3436"],"#242426":["Graphite Silk Graphite Harbor Blue"],"#111016":["Carbon Violet Blue & Amber Charcoal Rail Modernbird Classic Muted Lavender Neutral Vivid Violet"]},"dark:Folder":{"#624636":["Clay Studio","#624636"],"#403B29":["Sunlit Yellow","#403B29"],"#26222C":["Carbon Violet","#26222C"],"#585858":["Cloudline","#585858"],"#2E3236":["Quiet Slate","#2E3236"],"#33343A":["Navy Contrast","#33343A"],"#393939":["Blue & Amber","#393939"],"#41445A":["Raspberry Slate","#41445A"],"#4E3436":["Bordeaux","#4E3436"],"#343434":["outlook","#343434"],"#0757C8":["spark","#0757C8"],"#092436":["outlook","#092436"],"#214D75":["Charcoal Rail Dark Blue 1"],"#193650":["Harbor Blue Dark Navy 1"]},"dark:Calendar":{"#624636":["Clay Studio","#624636"],"#49372F":["Clay Studio","#49372F"],"#E8BD35":["Sunlit Yellow","#E8BD35"],"#403B29":["Sunlit Yellow","#403B29"],"#303030":["Sunlit Yellow","#303030","Cloudline","#333333"],"#26222C":["Carbon Violet","#26222C"],"#6D49FD":["Carbon Violet","#6D49FD"],"#585858":["Cloudline","#585858"],"#1F252E":["Cloudline","#1F252E"],"#78B6E1":["Quiet Slate","#78B6E1"],"#2E3236":["Quiet Slate","#2E3236"],"#212A31":["Quiet Slate","#212A31"],"#33343A":["Navy Contrast","#33343A"],"#2D2F33":["Navy Contrast","#2D2F33"],"#313841":["Navy Contrast","#313841"],"#62ADF9":["Blue & Amber","#62ADF9"],"#393939":["Blue & Amber","#393939"],"#3D3D3D":["Blue & Amber","#3D3D3D"],"#333C45":["Blue & Amber","#333C45"],"#41445A":["Raspberry Slate","#41445A"],"#4C585E":["Raspberry Slate","#4C585E"],"#DFAAA5":["Bordeaux","#DFAAA5"],"#4E3436":["Bordeaux","#4E3436"],"#3C2D2D":["Bordeaux","#3C2D2D"],"#3A2E2D":["Bordeaux","#3A2E2D"],"#A16F72":["zoho","#A16F72"],"#896FFF":["proton","#896FFF"],"#0097FE":["infomaniak","#0097FE"],"#1972E7":["emclient","#1972E7"],"#0B2F4A":["outlook","#0B2F4A"],"#469EF4":["outlook","#469EF4"],"#214D75":["Charcoal Rail Dark Blue 1"],"#193650":["Harbor Blue Dark Navy 1"]},"dark:Divider":{"#514036":["Clay Studio","#514036"],"#383838":["Sunlit Yellow","#363636","Cloudline","#343434"],"#2D3236":["Quiet Slate","#2D3236"],"#393B3C":["Navy Contrast","#393B3C"],"#403132":["Bordeaux","#403132"]},"dark:Unread":{"#3C3028":["Clay Studio","#3C3028"],"#252529":["Sunlit Yellow","#242424"],"#2B2B2B":["Cloudline","#2C2C2C"],"#24282C":["Quiet Slate","#24282C"],"#2A2C2F":["Navy Contrast","#2A2C2F"],"#121312":["Blue & Amber","#121312"],"#302626":["Bordeaux","#302626"],"#292929":["outlook","#292929"],"#29282B":["yahoo","#29282B"],"#30343A":["spark","#30343A"]},"dark:Hover":{"#49372F":["Clay Studio","#49372F"],"#303030":["Sunlit Yellow","#303030","Cloudline","#333333"],"#2E3236":["Quiet Slate","#2E3236"],"#2D2F33":["Navy Contrast","#2D2F33"],"#3D3D3D":["Blue & Amber","#3D3D3D"],"#3C2D2D":["Bordeaux","#3C2D2D"],"#0D3C5B":["outlook","#0D3C5B"],"#202225":["spark","#202225"]},"dark:SidebarDivider":{"#644E40":["Clay Studio","#644E40"],"#343434":["Sunlit Yellow","#363636"],"#312F36":["Carbon Violet","#312F36"],"#393B3F":["Quiet Slate","#373C41"],"#33343A":["Navy Contrast","#33343A"],"#4D383A":["Bordeaux","#4D383A"]},"dark:Field":{"#42332A":["Clay Studio","#42332A"],"#242420":["Sunlit Yellow","#242424"],"#2A2733":["Carbon Violet","#2A2733"],"#474747":["Cloudline","#474747"],"#1B1E20":["Quiet Slate","#1B1E20"],"#303236":["Navy Contrast","#303236"],"#332829":["Bordeaux","#332829"],"#292929":["outlook","#292929"]},"dark:ControlBorder":{"#514036":["Clay Studio","#514036"],"#858176":["Sunlit Yellow","#858176"],"#363636":["Sunlit Yellow","#363636","Cloudline","#343434"],"#969696":["Cloudline","#969696"],"#646D75":["Quiet Slate","#646D75"],"#2D3236":["Quiet Slate","#2D3236"],"#393B3C":["Navy Contrast","#393B3C"],"#403132":["Bordeaux","#403132"],"#686672":["indigo","#686672"]},"light:Text":{"#28251C":["Sunlit Yellow","#28251C"],"#202428":["Quiet Slate","#202428"],"#282828":["Blue & Amber","#282828"]},"light:ReaderText":{"#28251C":["Sunlit Yellow","#28251C"],"#202428":["Quiet Slate","#202428"],"#282828":["Blue & Amber","#282828"]},"light:Divider":{"#E7DEDA":["Sunlit Yellow","#E1DFD5"],"#E9EBEE":["Quiet Slate","#E9EBEE","Navy Contrast","#E4E6E8"],"#E4D8D6":["Bordeaux","#E4D8D6"]},"light:Unread":{"#FFFFFF":["Sunlit Yellow","#FFFFFF"],"#F7F8FA":["Quiet Slate","#F6F9FC"],"#F7F3ED":["Blue & Amber","#F7F3ED"],"#FFFDFB":["Bordeaux","#FFFDFC"]},"light:SecondaryText":{"#625D4F":["Sunlit Yellow","#625D4F"],"#28251C":["Sunlit Yellow","#28251C"],"#58636B":["Quiet Slate","#58636B"],"#202428":["Quiet Slate","#202428"],"#6B6B6B":["Blue & Amber","#6B6B6B"],"#282828":["Blue & Amber","#282828"]},"light:FolderText":{"#30291C":["Sunlit Yellow","#30291C"],"#27313C":["Quiet Slate","#27313C"],"#282828":["Blue & Amber","#282828"],"#26323F":["outlook","#26323F"]},"light:Field":{"#FFFFFD":["Sunlit Yellow","#FFFFFF"],"#F6F4F3":["Carbon Violet","#F6F4F3","Raspberry Slate","#F6F6F5"],"#E6EDF4":["Cloudline","#EAEFF6"],"#FFFDFC":["Bordeaux","#FFFDFC"]},"light:ControlBorder":{"#817C6C":["Sunlit Yellow","#837B67"],"#E1DFD5":["Sunlit Yellow","#E1DFD5"],"#8D9194":["Quiet Slate","#8D9194"],"#E9EBEE":["Quiet Slate","#E9EBEE","Navy Contrast","#E4E6E8"],"#997C7A":["Bordeaux","#997C7A"],"#E4D8D6":["Bordeaux","#E4D8D6"],"#8D8A98":["indigo","#8D8A98"]},"dark:Focus":{"#E8BD35":["Sunlit Yellow","#E8BD35"],"#5683A3":["Quiet Slate","#5683A3"],"#6E9BBB":["Quiet Slate","#6E9BBB"],"#FFFFFF":["Blue & Amber","#FFFFFF"],"#E6BEB7":["Bordeaux","#E6BEB7"],"#E4E0F4":["Modernbird Classic \u00b7 Dusty Indigo","#E4E0F4","Modernbird Classic \u00b7 Muted Lavender"],"#469EF4":["outlook","#469EF4"],"#4DBEFE":["infomaniak","#4DBEFE"],"#83B5FA":["Silver Mist Cloudline Harbor Blue Navy Contrast Neutral Azure Graphite Azure OLED Azure Slate Azure Midnight Azure Lavender Azure Tidepool Azure Evergreen Azure Juniper Azure Warm Azure Dune Azure Terracotta Azure Burgundy Azure Mulberry Azure Espresso Azure Light Blue 1"]},"dark:Text":{"#F2F0E9":["Sunlit Yellow","#F3F1E8"],"#E0E3E6":["Quiet Slate","#E0E3E6"],"#F6F6F6":["Blue & Amber","#F6F6F6"]},"dark:ReaderText":{"#F2F0E9":["Sunlit Yellow","#F3F1E8"],"#E0E3E6":["Quiet Slate","#E0E3E6"],"#F6F6F6":["Blue & Amber","#F6F6F6"]},"dark:SidebarText":{"#F1EEE6":["Sunlit Yellow","#F3F1E8"],"#D6D8DA":["Quiet Slate","#D6D8DA"],"#F4F4F4":["Blue & Amber","#F4F4F4"]},"dark:Icons":{"#C6C3B7":["Sunlit Yellow","#C6C3B7"],"#CBD2D7":["Quiet Slate","#CBD2D7"]},"dark:SecondaryText":{"#C6C3B7":["Sunlit Yellow","#C6C3B7"],"#F2F0E9":["Sunlit Yellow","#F3F1E8"],"#A0A5AA":["Quiet Slate","#A0A5AA"],"#E0E3E6":["Quiet Slate","#E0E3E6"],"#B7B7B7":["Blue & Amber","#BDBDBD"],"#F6F6F6":["Blue & Amber","#F6F6F6"]},"dark:SelectedText":{"#FFF4CE":["Sunlit Yellow","#FFF4CE"],"#E6D5A2":["Sunlit Yellow","#E6D5A2"],"#DDE0E3":["Quiet Slate","#E0E3E6"],"#B6BBC0":["Quiet Slate","#B6BBC0"],"#F8F9FA":["Blue & Amber","#FFFFFF"],"#D2CFE5":["Modernbird Classic \u00b7 Dusty Indigo","#D5D2E8"],"#D9D6EB":["Modernbird Classic \u00b7 Muted Lavender","#D9D6EB"]},"dark:FolderText":{"#F7E9AE":["Sunlit Yellow","#F7E9AE"],"#F3F6FA":["Quiet Slate","#EFF2F4"],"#FFFFFF":["Blue & Amber","#FFFFFF"],"#F0F0F0":["outlook","#F0F0F0"],"#E2E2E2":["outlook","#E2E2E2"]},"dark:SidebarFocus":{"#E8BD35":["Sunlit Yellow","#E8BD35"],"#5683A3":["Quiet Slate","#5683A3"],"#E6BEB7":["Bordeaux","#E6BEB7"],"#469EF4":["outlook","#469EF4"]},"light:NotificationBackground":{"#E8EEF0":["Nordic Mist Cloudline Harbor Blue Cool Pale Grey"],"#FFFFFF":["Sunlit Yellow #FFFFFF Quiet Slate Blue & Amber #FAFAFA Cloudline Harbor Blue Silver Mist Vivid Violet Navy Contrast Warm Rose Charcoal Rail Raspberry Slate Obsidian Gold Nordic Mist Modernbird Classic Muted Lavender Neutral OLED Evergreen Juniper Marina Rosewood"]},"light:NotificationAccent":{"#1170BD":["Charcoal Rail Harbor Blue Blue 3 Blue 5"]},"light:NotificationButtonBackground":{"#1170BD":["Charcoal Rail Harbor Blue Blue 3 Blue 5"]},"dark:NotificationBackground":{"#121212":["Cloudline Harbor Blue Obsidian Gold OLED Black Black 1 #111111"],"#202328":["Charcoal Rail Blue & Amber Quiet Slate Silver Mist Cool Charcoal 1"],"#1C1E22":["Silver Mist Blue & Amber Charcoal Rail Quiet Slate"],"#222222":["Charcoal Sunlit Yellow #242424 Harbor Blue Graphite Graphite Silk Raspberry Slate"],"#19181F":["Carbon Violet Modernbird Classic Muted Lavender Neutral Vivid Violet Cool Black 1"],"#111016":["Carbon Violet #0F0D13 Modernbird Classic Muted Lavender Neutral Vivid Violet"]},"dark:NotificationAccent":{"#4C92E3":["Harbor Blue Neutral Cobalt Graphite Cobalt OLED Cobalt Slate Cobalt Midnight Cobalt Lavender Cobalt Tidepool Cobalt Evergreen Cobalt Juniper Cobalt Warm Cobalt Dune Cobalt Terracotta Cobalt Burgundy Cobalt Mulberry Cobalt Espresso Cobalt Blue 3"],"#7737D0":["Vivid Violet Violet 2"]},"dark:NotificationButtonBackground":{"#4C92E3":["Harbor Blue Neutral Cobalt Graphite Cobalt OLED Cobalt Slate Cobalt Midnight Cobalt Lavender Cobalt Tidepool Cobalt Evergreen Cobalt Juniper Cobalt Warm Cobalt Dune Cobalt Terracotta Cobalt Burgundy Cobalt Mulberry Cobalt Espresso Cobalt Blue 3"],"#7737D0":["Vivid Violet Violet 2"]}};
  function finishCatalogue(id,entries) {
    const extra=y26RoleComplements[id];
    const additional=y26PaletteDelta.roles[id];
    if(additional)for(const rgb of additional.split(' ')){
      const hex='#'+rgb, [label,...aliases]=approvedColourNames[hex]||[y26NewColourNames[hex]||y26PaletteDelta.names[hex]];
      if(!label||entries.some(([h])=>h===hex))throw new Error('Invalid complementary colour '+hex+' in '+id);
      entries.push([hex,{label,names:new Set([...aliases,'Complementary accent'])}]);
    }
    if(extra)for(const rgb of extra.split(' ')){
      const hex='#'+rgb, [label,...former]=approvedColourNames[hex]||[y26NewColourNames[hex]];
      entries.push([hex,{label,names:new Set([...former,'Complementary accent'])}]);
    }
    for(const [hex,aliases] of Object.entries(y26ReleaseCatalogue[id]||{})){
      let row=entries.find(([h])=>h===hex);
      if(!row){
        const [label,...former]=approvedColourNames[hex]||[y26NewColourNames[hex]||y26PaletteDelta.names[hex]||y26ReleaseNames[hex]];
        if(!label)throw new Error('Missing release colour name '+hex);
        row=[hex,{label,names:new Set(former)}];
        entries.push(row);
      }
      for(const alias of aliases)row[1].names.add(alias);
    }
    return buildCatalogueCache[id]=entries.sort((a,b)=>a[1].label.localeCompare(b[1].label,'en'));
  }
  // Original defaults stay exact even when their HEX is not a picker entry.
  function colourLabel(hex) {
    const h=hex?.toUpperCase();
    const name=approvedColourNames[h]?.[0]||y26NewColourNames[h]||y26PaletteDelta.names[h]||y26ReleaseNames[h];
    if(name)return name;
    if(!/^#[A-F0-9]{6}$/.test(h||''))return 'Theme colour';
    if(h==='#1E1E1E')return 'Carbon Charcoal';
    const [r,g,b]=[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)/255);
    const max=Math.max(r,g,b),min=Math.min(r,g,b),chroma=max-min;
    const L=(max+min)/2;
    if(chroma<.018)return L<.11?'Near Black':L<.23?'Charcoal Grey':L<.45?'Dark Grey':L<.65?'Medium Grey':L<.86?'Light Grey':'Soft White';
    const angle=((max===r?(g-b)/chroma:max===g?2+(b-r)/chroma:4+(r-g)/chroma)+6)%6;
    const hue=['Red','Orange','Gold','Lime','Green','Teal','Cyan','Blue','Indigo','Violet','Plum','Rose'][Math.round(angle*2)%12];
    const tone=L<.19?'Blackened':L<.34?'Deep':L>.82?'Pale':chroma<.14?'Muted':chroma>.65?'Vivid':'Soft';
    return tone+' '+hue;
  }

  const sharedSurfaceKeys=['Sidebar','List','Reader'];
  function buildCatalogue(modeName,field) {
    const key=field.replace(/^build/,'');
    if(Object.hasOwn(y26SectionActionSlots,key))return buildCatalogue(modeName,'Action');
    if(Object.hasOwn(y26NotificationCatalogues,key))return buildCatalogue(modeName,y26NotificationCatalogues[key]);
    if(!sharedSurfaceKeys.includes(key))return roleCatalogue(modeName,key);
    const id=modeName+':SharedSurface';
    if(!buildCatalogueCache[id]){
      const union=new Map();
      for(const role of sharedSurfaceKeys)for(const [hex,entry] of roleCatalogue(modeName,role)){
        let combined=union.get(hex);
        if(!combined){
          combined={label:entry.label,names:new Set()};
          union.set(hex,combined);
        }else if(combined.label!==entry.label)throw new Error('Inconsistent surface colour name '+hex);
        for(const alias of entry.names)combined.names.add(alias);
      }
      buildCatalogueCache[id]=[...union].sort((a,b)=>a[1].label.localeCompare(b[1].label,'en'));
    }
    return buildCatalogueCache[id];
  }

  function roleCatalogue(modeName,field) {
    const key=field.replace(/^build/,'');
    const cacheId=modeName+':'+key;
    if(buildCatalogueCache[cacheId])return buildCatalogueCache[cacheId];
    if(key==='ActionBorder')return finishCatalogue(cacheId,[]);
    if(Object.hasOwn(y26ExtraSlots,key)){
      const entries=Object.entries(y26ExtraCatalogue[cacheId]).map(([hex,aliases])=>{
        const [label,...former]=approvedColourNames[hex]||[y26NewColourNames[hex]];
        return [hex,{label,names:new Set([...former,aliases])}];
      });
      return finishCatalogue(cacheId,entries);
    }

    // One option per exact RGB value within this mode and role.
    const byHex=new Map();
    function offer(colour,name,source){
      if(typeof colour!=='string'||!/^#[0-9a-f]{6}$/i.test(colour))return;
      const hex=colour.toUpperCase(), entry=byHex.get(hex);
      if(entry){entry.names.add(name);return;}
      byHex.set(hex,{label:name,names:new Set([name]),source});
    }
    // Keep explicit black/white as the display name for exact foreground matches.
    if(['Text','ReaderText','SidebarText','Icons'].includes(key)){
      offer('#000000','Black','manual');offer('#FFFFFF','White','manual');
    }
    const copy=(name,roles,source)=>{for(const k of buildSources[key]||[])offer(roles[k],name,source);};
    for(const kind of ['mail-inspired','signature'])for(const [presetId,item] of Object.entries(y26Samples[kind])){
      const originalMembers=finalColourGroups[cacheId];
      const values=y26PreviewRoles({kind,presetId},modeName,undefined,true);
      for(const role of buildSources[key]||[]){
        const hex=values[role]?.toUpperCase();
        if(hex&&originalMembers?.match(/.{6}/g)&&originalMembers.split(' ').some(g=>g.match(/.{6}/g).includes(hex.slice(1))))
          offer(hex,item[1]||item[0],'ready');
      }
    }
    for(const [hex,label] of y26CatalogueCarry[cacheId]||[])offer(hex,label,'ready');
    for(const [label,legacy] of [['Modernbird Classic','indigo'],['Muted Lavender','lavender']]){
      copy(label,y26PreviewRoles(null,modeName,legacy),'ready');
    }
    const surface=['Sidebar','List','Reader','Text','ReaderText','SidebarText','Icons','Divider','AvatarSelected'].includes(key);
    for(const paletteId of y26SelectionIds.palette){
      const accents=surface?['a0']:y26SelectionIds.accent;
      for(const accentId of accents){
        const label=y26Samples.custom[paletteId]?.[0]||paletteId;
        const choice={kind:'custom',paletteId,accentId};
        const roles=y26PreviewRoles(choice,modeName);
        copy(surface?label:label+' '+(y26Samples.accent[accentId]||accentId),roles,'custom');
        if(!surface&&['Selection','Folder','Calendar'].includes(key)&&paletteId==='neutral'){
          const old=y26SplitPreview({...choice,selectionId:accentId,folderSelectionId:'selection',calendarSelectionId:'selection'},modeName,roles);
          offer(old[{Selection:'splitRow',Folder:'splitFolder',Calendar:'splitCalendar'}[key]],(y26Samples.accent[accentId]||accentId)+' (Legacy selection)','custom');
        }
      }
    }



    const approved=finalColourGroups[cacheId];
    if(!approved)throw new Error("Missing approved colour catalogue for "+cacheId);
    const seen=new Set();
    const approvedByHex=new Map();
    for(const group of approved.split(" ")){
      const [keep,...others]=group.match(/.{6}/g).map(rgb=>"#"+rgb);
      const entry=byHex.get(keep);
      if(!entry)throw new Error("Missing approved colour "+keep+" in "+cacheId);
      const names=new Set();
      for(const hex of [keep,...others]){
        const source=byHex.get(hex);
        if(!source||seen.has(hex))throw new Error("Invalid approved colour "+hex+" in "+cacheId);
        seen.add(hex);
        for(const name of source.names)names.add(name);
      }
      approvedByHex.set(keep,{...entry,names});
    }
    if(seen.size!==byHex.size)throw new Error("Approved colour catalogue mismatch in "+cacheId);
    byHex.clear();
    for(const [hex,entry] of approvedByHex)byHex.set(hex,entry);

    // Preset and source aliases collected above remain searchable.
    for(const [hex,entry] of byHex){
      const approvedName=approvedColourNames[hex];
      if(!approvedName)throw new Error("Missing approved colour name "+hex);
      const [label,...formerLabels]=approvedName;
      entry.label=label;
      for(const name of formerLabels)entry.names.add(name);
    }
    return finishCatalogue(cacheId,[...byHex]);
  }
  function presetDefault(base,field){
    if(Object.hasOwn(y26NotificationCatalogues,field.slice(5)))return {colour:y26NotificationColours({basePreset:base},mode.value,undefined,true)[field.slice(5)]};
    if(field==='buildActionBorder'||Object.hasOwn(y26ExtraSlots,field.slice(5)))return y26ExtraDefault({kind:'custom',paletteId:'neutral',accentId:'a0',basePreset:base},mode.value,field);
    if(Object.hasOwn(y26SectionActionSlots,field.slice(5))){const v={kind:'custom',paletteId:'neutral',accentId:'a0',basePreset:base};return {colour:y26SectionActions(v,mode.value,y26PreviewRoles(v,mode.value))[y26SectionActionSlots[field.slice(5)]]};}
    const ready=base.kind==='classic'?null:{kind:base.kind,presetId:base.presetId};
    const modeName=mode.value;
    const roles=y26PreviewRoles(ready,modeName,base.classicAccent);
    const classic=base.kind==='classic',dark=modeName==='dark';
    if(field==='buildAvatar'||field==='buildAvatarSelected'){
      return {colour:y26BuildAvatar({basePreset:base},modeName,field==='buildAvatarSelected')[0]};
    }
    // The native Classic monochrome folder icon has its own fallback.
    if(field==='buildIcons'&&classic)return {colour:dark?'#B0ADBA':'#686477'};
    if(field==='buildIcons'&&y26ProviderIconDefaults[modeName+':'+base.presetId])return {colour:y26ProviderIconDefaults[modeName+':'+base.presetId]};
    if(field==='buildFocus')return {colour:roles.focusMain,other:roles.focusSelected};
    return {colour:roles[buildSlots[field.slice(5)]]};
  }
  function defaultOption(option,{colour,other,third,fourth,effect},field){
    if(effect){
      const label=effect==='bottom-shadow'?'bottom-edge shadow':effect==='glow'?'subtle glow':'surrounding shadow';
      option.dataset.defaultEffect=effect;
      option.dataset.triggerLabel='Default · '+label;
      option.textContent='Default · '+label+' (no background fill)';
      return;
    }
    const hex=colour?.toUpperCase(), alt=other?.toUpperCase();
    if(!hex)return;
    const colourName=colourLabel;
    option.dataset.defaultColour=hex;
    const thirdHex=third?.toUpperCase();
    if(thirdHex){
      option.dataset.defaultColourAlt=alt;
      option.dataset.defaultColourThird=thirdHex;
      option.dataset.triggerLabel='Default · calendar';
      option.textContent+=' · Calendar view accent: '+colourName(hex)+' / Calendar list: '+colourName(alt)+' / Mini calendar: '+colourName(thirdHex);
      if(fourth){option.dataset.defaultColourFourth=fourth.toUpperCase();option.textContent+=' / Selected calendar cell: '+colourName(fourth);}
      option.dataset.aliases=[hex,alt,thirdHex,fourth].filter(Boolean).join(' ');
    }else if(alt&&alt!==hex){
      option.dataset.defaultColourAlt=alt;
      const labels=field==='buildFolderText'?['Name','Count']:field==='buildActionBorder'?['Main','Sidebar']:field==='buildFocus'?['Normal','Selected']:field==='buildSecondaryText'?['Message list','Reader']:field==='buildSelectedText'?['Message','Excerpt']:field==='buildControlBorder'?['Input border','Compose underline']:field==='buildHover'?['Read card hover','Unread card hover']:['Primary','Secondary'];
      option.dataset.triggerLabel='Default · '+labels.join(' / ').toLowerCase();
      option.textContent+=' · '+labels[0]+': '+colourName(hex)+' / '+labels[1]+': '+colourName(alt);
      option.dataset.aliases=hex+' '+alt;
    }else{
      option.textContent+=' · '+colourName(hex);
    }
  }
  function buildControls(d){
    const note=get('themeBuildDefaultsNote');
    if(note)note.textContent=d.basePreset
      ? 'Default starts from the original colours of '+baseLabel(d.basePreset)+'. Text and icons adapt when their background is changed.'
      : 'Start with defaults. Change only what you want.';
    for(const key of y26BuildKeys){
      const select=get(key+'Select');if(!select)continue;
      select.replaceChildren();
      const def=document.createElement('option');def.value='';def.textContent='Default';
  
      select.append(def);
      const choices=buildCatalogue(mode.value,key);
      for(const [hex,entry] of choices){
        const opt=document.createElement('option');opt.value=hex;opt.textContent=entry.label;
        opt.dataset.aliases=[...entry.names].join(' ');
        select.append(opt);
      }
      if(d[key]&&!choices.some(([hex])=>hex===d[key])){
        const opt=document.createElement('option');opt.value=d[key];opt.textContent=colourLabel(d[key]);opt.dataset.savedOnly='true';select.append(opt);
      }
      select.value=d[key]||'';
      if(!select.y26BuildBound){select.y26BuildBound=true;select.addEventListener('change',()=>{
        const now=drafts[thisBuildKey()];
        if(busy||now.kind!=='custom')return;
        if(!select.value)delete now[key];else if(/^#[0-9A-F]{6}$/.test(select.value))now[key]=select.value;
        // Refresh only this picker and Defaults derived from this role.
        const derived={
          buildSidebar:['buildSidebarText','buildIcons'], buildReader:['buildReaderText','buildSecondaryText'],
          buildList:['buildText','buildUnread','buildHover','buildSecondaryText'], buildFolder:['buildFolderText'],
          buildSelection:['buildSelectedText'], buildAction:['buildActionText','buildComposeAction','buildCalendarAction','buildContactsAction'], buildDivider:['buildControlBorder']
        }[key]||[];
        for(const k of [key,...derived])get(k+'SelectPicker')?.y26Menu?.update();
        status();
      });}
      colourMenu(select,key,'')?.update();
    }
  }
  const thisBuildKey=()=>key();
  function colourMenu(node, field, first) {
    const shell=get(node.id+'Picker');
    // Preserve native select semantics if the enhanced picker cannot be created.
    if(!shell||typeof shell.contains!=='function')return null;
    if(shell.y26Menu)return shell.y26Menu;
    const doc=node.ownerDocument;
    const make=(tag,cls)=>{const e=doc.createElement(tag);e.className=cls;return e;};
    const trigger=make('button','theme-colour-trigger'),dot=make('span','theme-colour-dot'),value=make('span','theme-colour-value'),list=make('div','theme-colour-list');
    trigger.type='button';
    trigger.id=node.id+'Trigger';value.id=node.id+'Value';list.id=node.id+'Menu';
    dot.setAttribute('aria-hidden','true');
    const label=doc.querySelector('label[for="'+node.id+'"]');
    if(label){label.id=node.id+'Label';label.htmlFor=trigger.id;trigger.setAttribute('aria-labelledby',label.id+' '+value.id);list.setAttribute('aria-labelledby',label.id);}
    trigger.setAttribute('aria-haspopup','listbox');
    trigger.setAttribute('aria-expanded','false');
    trigger.setAttribute('aria-controls',list.id);
    list.setAttribute('role','listbox');
    list.hidden=true;
    trigger.append(dot,value);
    const isBuild=typeof y26BuildKeys!=='undefined'&&y26BuildKeys.includes(field);
    const filter=isBuild?make('input','build-colour-filter'):null;
    if(filter){
      filter.type='search';filter.placeholder='Find a colour';filter.setAttribute('aria-label','Find a colour');
      filter.hidden=true;
      shell.append(trigger,filter,list);
      filter.addEventListener('input',()=>{
        const query=filter.value.trim().toLowerCase();
        for(const option of list.children)option.hidden=!(option.textContent+' '+option.dataset.value+' '+option.dataset.aliases).toLowerCase().includes(query);
      });
      filter.addEventListener('keydown',event=>{
        if(event.key==='Escape'){event.preventDefault();close(true);}
        if(event.key==='ArrowDown'){event.preventDefault();list.querySelector('button:not([hidden])')?.focus();}
      });
    }else shell.append(trigger,list);

    let options=[],menuSource=[],checkedItem=null,search='',lastKey=0;
    const close=(returnFocus=false)=>{list.hidden=true;if(filter){filter.hidden=true;filter.value='';}trigger.setAttribute('aria-expanded','false');if(returnFocus)trigger.focus();};
    function focusAt(i) {
      const visible=options.filter(o=>!o.hidden);const opt=visible[Math.min(visible.length-1,Math.max(0,i))];
      opt?.focus({preventScroll:true});
      opt?.scrollIntoView({block:'nearest',inline:'nearest'});
    }
    function open() {
      list.hidden=false;trigger.setAttribute('aria-expanded','true');search='';
      if(filter){filter.hidden=false;filter.value='';for(const opt of options)opt.hidden=false;filter.focus();}else focusAt(options.findIndex(opt=>opt.dataset.value===node.value));
    }
    trigger.addEventListener('click',()=>list.hidden?open():close());
    trigger.addEventListener('keydown',e=>{
      if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();open();}
    });
    shell.addEventListener('focusout',e=>{
      if(!list.hidden&&!shell.contains(e.relatedTarget))close();
    });
    list.addEventListener('keydown',e=>{
      const i=options.filter(o=>!o.hidden).indexOf(doc.activeElement);
      if(e.key==='Escape'){e.preventDefault();close(true);return;}
      const dir={ArrowDown:1,ArrowUp:-1,Home:-Infinity,End:Infinity}[e.key];
      if(dir){e.preventDefault();focusAt(i+dir);return;}
      if(e.key.length===1&&e.key!==' '&&!e.ctrlKey&&!e.metaKey&&!e.altKey){
        const time=Date.now();
        search=time-lastKey>650?e.key.toLowerCase():search+e.key.toLowerCase();lastKey=time;
        const j=options.filter(o=>!o.hidden).findIndex(opt=>opt.textContent.toLowerCase().startsWith(search));
        if(j>=0){e.preventDefault();focusAt(j);}
      }
    });
    function update() {
      const d=drafts[key()];
      const modeName=mode.value, chosen=selection(d);
      const base=y26PreviewRoles(chosen,modeName);
      const split=y26SplitPreview(chosen,modeName,base);
      function sample(id) {
        if(Object.hasOwn(y26SectionActionSlots,field.slice(5))){if(id)return id;const v={...chosen};delete v[field];return y26SectionActions(v,modeName,y26PreviewRoles(v,modeName))[y26SectionActionSlots[field.slice(5)]];}
        if(!id&&Object.hasOwn(y26NotificationCatalogues,field.slice(5)))return y26NotificationColours(chosen,modeName,undefined,true)[field.slice(5)];
        if(!id&&(field==='buildActionBorder'||Object.hasOwn(y26ExtraSlots,field.slice(5))))return y26ExtraDefault(chosen,modeName,field,base).colour;
        if(isBuild){if(id)return id;const baseline={...chosen};delete baseline[field];const roles=y26PreviewRoles(baseline,modeName);if(field==='buildAvatar'||field==='buildAvatarSelected')return y26BuildAvatar(baseline,modeName,field==='buildAvatarSelected')[0];const ink=y26SurfaceInk(baseline,modeName,roles);if(field==='buildText')return roles.listContrast||ink.primaryText||roles.primaryText;if(field==='buildReaderText')return roles.readerContrast||ink.primaryText||roles.primaryText;if(field==='buildSidebarText')return roles.sidebarContrast||ink.sidebarText||roles.sidebarText;if(field==='buildIcons')return (baseline.buildSidebar&&y26BuildInk(roles.sidebar))||ink.sidebarMuted||roles.sidebarMuted;if(field==='buildSelection')return y26SplitPreview(baseline,modeName,roles).splitRow||roles.selectedRow;if(field==='buildFolder')return y26SplitPreview(baseline,modeName,roles).splitFolder||roles.sidebarSelected;const role=buildSlots[field.slice(5)];return ink[role]||roles[role]||'#777777';}
        if(id===first){
          if(field==='selectionId')return split.splitRow||base.selectedRow;
          if(field==='folderSelectionId')return split.splitFolder||base.sidebarSelected;
          if(field==='calendarSelectionId')return split.splitCalendarLine||base.sidebarMuted;
          return base.focusMain;
        }
        const ref=y26PreviewRoles({kind:'custom',paletteId:field==='accent'?d.custom:'neutral',accentId:id},modeName);
        return field==='focusId'?ref.focusMain:field==='calendarSelectionId'?ref.textAccent:ref.action;
      }
      if(isBuild&&chosen?.kind==='custom'){
        const def=node.options[0];
        def.textContent='Default';
        for(const key of ['defaultColour','defaultColourAlt','defaultColourThird','defaultColourFourth','defaultEffect','triggerLabel','aliases'])delete def.dataset[key];
        const role=field.slice(5);
        const surfaceForText={Text:'buildList',ReaderText:'buildReader',SidebarText:'buildSidebar',Icons:'buildSidebar'}[role];
        const autoInk=surfaceForText&&chosen[surfaceForText]?y26BuildInk(chosen[surfaceForText]):null;
        const baseline={...chosen};
        delete baseline[field];
        const defaults=y26PreviewRoles(baseline,modeName);
        const defaultSplit=y26SplitPreview(baseline,modeName,defaults);
        let values;
        if(Object.hasOwn(y26SectionActionSlots,role))values={colour:y26SectionActions(baseline,modeName,defaults)[y26SectionActionSlots[role]]};
        else if(role==='Calendar'){
          const original=y26PreviewRoles({kind:'custom',paletteId:baseline.paletteId,accentId:baseline.accentId,
            ...(baseline.basePreset?{basePreset:baseline.basePreset}:{})},modeName);
          const applied=y26CalendarPreview(baseline,modeName,defaults,defaultSplit,original);
          values={colour:applied.calendarViewLine,other:applied.calendarListFill,third:applied.miniSelection,fourth:y26ProviderCalendarDefaults[modeName+':'+baseline.basePreset?.presetId]?.calendarSelection};
        }else if(autoInk)values={colour:autoInk};
        else if(role==='Hover'){
          const effect=y26HoverEffect(baseline,modeName);
          values=effect?{effect}:{colour:defaults.hoverRow,other:y26UnreadHover(baseline,modeName,defaults)};
        }
        else if(role==='ControlBorder'){
          values={...y26ExtraDefault(baseline,modeName,field,defaults),
            other:baseline.basePreset?.kind==='classic'?y26ExtraDefault(baseline,modeName,field,defaults).colour:y26SurfaceInk(baseline,modeName,defaults).divider||defaults.divider};
        }
        else if(Object.hasOwn(y26NotificationCatalogues,role))
          values={colour:y26NotificationColours(baseline,modeName,undefined,true)[role]};
        else if(role==='ActionBorder'||Object.hasOwn(y26ExtraSlots,role))values=y26ExtraDefault(baseline,modeName,field,defaults);
        else if(role==='Focus')values={colour:defaultSplit.splitFocus||defaults.focusMain,other:defaultSplit.splitFocus||defaults.focusSelected};
        else values=chosen.basePreset?presetDefault(chosen.basePreset,field):{colour:sample('')};
        defaultOption(def,values,field);
      }
      function paintDot(node,option){
        if(option.dataset.defaultEffect){
          node.dataset.hoverEffect=option.dataset.defaultEffect;
          node.style.removeProperty('--theme-choice-colour');
        }else{
          delete node.dataset.hoverEffect;
          node.style.setProperty('--theme-choice-colour',option.dataset.defaultColour||sample(option.value));
        }
        const alt=option.dataset.defaultColourAlt, third=option.dataset.defaultColourThird, fourth=option.dataset.defaultColourFourth;
        if(fourth){node.dataset.quadSwatch='true';node.style.setProperty('--theme-choice-colour-fourth',fourth);}else{delete node.dataset.quadSwatch;node.style.removeProperty('--theme-choice-colour-fourth');}
        if(third){
          node.dataset.tripleSwatch='true';
          node.style.setProperty('--theme-choice-colour-third',third);
        }else{
          delete node.dataset.tripleSwatch;
          node.style.removeProperty?.('--theme-choice-colour-third');
        }
        if(alt){
          node.dataset.splitSwatch='true';
          node.style.setProperty('--theme-choice-colour-alt',alt);
        }else{
          delete node.dataset.splitSwatch;
          node.style.removeProperty('--theme-choice-colour-alt');
        }
      }
      close();
      const menuOptions=Array.from(node.options).filter(o=>o.dataset?.savedOnly!=='true');
      if(!isBuild||menuOptions.length!==menuSource.length||menuOptions.some((o,i)=>o!==menuSource[i])){
        list.replaceChildren();options=[];menuSource=menuOptions;checkedItem=null;
        for(const option of menuSource){
          const item=make('button','theme-colour-option'),swatch=make('span','theme-colour-dot'),name=make('span','theme-colour-name');
          item.type='button';item.tabIndex=-1;item.dataset.value=option.value;item.dataset.aliases=option.dataset?.aliases||option.dataset?.defaultColour||'';
          item.setAttribute('role','option');
          item.setAttribute('aria-selected','false');
          swatch.setAttribute('aria-hidden','true');
          paintDot(swatch,option);
          name.textContent=option.textContent;item.append(swatch,name);
          item.addEventListener('click',()=>{
            close(true);
            if(node.value===option.value)return;
            node.value=option.value;
            node.dispatchEvent(new Event('change',{bubbles:true}));
          });
          options.push(item);list.append(item);
        }
      }
      // A draft change can affect Default swatches (for example auto contrast),
      // not the thousands of explicit catalogue choices or their aliases.
      const def=menuSource[0], defItem=options[0];
      if(isBuild&&def&&defItem){
        defItem.dataset.aliases=def.dataset.aliases||def.dataset.defaultColour||'';
        paintDot(defItem.children[0],def);
        defItem.children[1].textContent=def.textContent;
      }
      const selected=node.options[node.selectedIndex];
      const current=options[menuSource.indexOf(selected)]||null;
      if(checkedItem!==current){
        checkedItem?.setAttribute('aria-selected','false');
        current?.setAttribute('aria-selected','true');
        checkedItem=current;
      }
      value.textContent=selected?.dataset.triggerLabel||selected?.textContent||'Choose a colour';
      trigger.title=selected?.dataset.triggerLabel?selected.textContent:'';
      if(selected?.dataset.triggerLabel)trigger.setAttribute('aria-description',selected.textContent);
      else trigger.removeAttribute('aria-description');
      if(selected)paintDot(dot,selected);
    }
    node.hidden=true;
    shell.y26Menu={update};
    return shell.y26Menu;
  }
  function fillColourControls(d) {
    for(const [id,field,first,label] of colourFields){
      const node=get(id);
      if(!node)continue;
      node.replaceChildren();
      const colours=Object.entries(y26Samples.accent).sort((a,b)=>a[1].localeCompare(b[1],'en'));
      const choices=first?[[first,label],...colours]:colours;
      for(const [code,name] of choices){
        const item=document.createElement('option');item.value=code;item.textContent=name;
        node.append(item);
      }
      node.value=d[field]||first||'a0';
      colourMenu(node,field,first)?.update();
    }
  }
  for(const [id,field,first] of colourFields)get(id)?.addEventListener('change',event=>{
    const d=drafts[key()], value=event.currentTarget.value;
    if(busy||d?.kind!=='custom'||(value!==first&&!y26SelectionIds.accent.includes(value)))return;
    d.selectionId ||= 'palette';
    d[field]=value;
    if(field==='focusId'){
      const view=get('lpView');
      if(view&&!['mail','calendar','contacts'].includes(view.value)){
        view.value='mail';
        view.dispatchEvent(new Event('change',{bubbles:true}));
      }
    }
    for(const [control] of colourFields)get(control+'Picker')?.y26Menu?.update();
    status();
  });

  function render() {
    const kind = drafts[key()].kind;
    group.value = kind === 'custom' ? 'custom' : 'ready';
    const builder=get('themeBuild');
    if(hasBuildUI()){builder.hidden=kind!=='custom';get('themeChoices').hidden=kind==='custom';get('themeAccents').hidden=true;if(kind==='custom')buildControls(drafts[key()]);else grid('ready',get('themeGrid'));status();return;}
    get('themeAccents').hidden = kind !== 'custom';
    get('themeLegend').textContent = kind === 'custom' ? 'Surface palette' : 'Theme swatches';
    grid(kind==='custom'?'custom':'ready',get('themeGrid'));
    if(kind==='custom' && get('themeAccentSelect'))fillColourControls(drafts[key()]);
    else if (kind === 'custom') grid('accent',get('accentGrid'));
    else get('accentGrid')?.replaceChildren();
    status();
  }
  try {
    let raw;
    [raw, hostMode] = await Promise.all([loadThemeState(), readHostMode()]);
    saved=y26StoredThemes(raw);
    if(hostMode)mode.value=hostMode;
    for(const k of Object.keys(y26CustomizeKeys)){
      savedCustom[k]=y26LastCustom(raw,k);
      drafts[k]=draft(saved[k]);
    }
    render();
  } catch {
    message.textContent = 'Unable to load themes. Reopen settings to retry.';
    return;
  }
  fields.disabled = false;
  hostScheme?.addEventListener?.('change',refreshHostMode);
  if (typeof window !== 'undefined') window.addEventListener?.('focus',refreshHostMode);
  customizeButton?.addEventListener('click',customize);
  group.addEventListener('change',()=>{
    const k=key(),d=drafts[k];
    if(group.value==='custom'){
      drafts[k]={...draft(savedCustom[k]),kind:'custom',readyKind:d.readyKind,'mail-inspired':d['mail-inspired'],signature:d.signature};
    }else {
      d.kind=d.readyKind;
      if(!readyAvailable(d.kind,d[d.kind])){
        const previous=saved[k];
        if(previous?.kind!==d.kind||previous.presetId!==d[d.kind])d.readyKind=d.kind='legacy';
      }
    }
    render();
  });
  get('themeReset').addEventListener('click',()=>{
    const d=drafts[key()];
    if(hasBuildUI()){if(d.kind!=='custom')return;for(const key of [...y26BuildKeys,...y26SplitFields])delete d[key];if(!d.basePreset){d.custom='neutral';d.accent='a0';}}
    else d.readyKind = d.kind = 'legacy';
    render();group.focus();
  });
  get('themeUndo').addEventListener('click',()=>{drafts[key()] = draft(saved[key()]);render();group.focus();});
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if (busy || !dirty(key())) return;
    const k = key(), m = mode.value, value = selection(drafts[k]);
    busy = fields.disabled = true;
    try {
      if (value) await saveThemeSelection(m,value);
      else await resetThemeSelections(m);
      saved[k] = value;
      if(value?.kind==='custom')savedCustom[k]=value;
      status();
      message.textContent = (hostMode && hostMode !== m
        ? 'Saved for ' + (m === 'dark' ? 'Dark' : 'Light') + ' mode. '
        : 'Saved. ') + message.textContent;
    } catch {
      message.textContent = 'Theme could not be saved. Your edits are still available. Try again.';
    } finally {
      busy = fields.disabled = false;
      (save.disabled ? group : save).focus();
    }
  });
}
if (typeof document !== 'undefined' && document.getElementById('themeForm')) {
  appearanceReady.then(()=>y26ThemeChooser(document.getElementById('themeForm')));
}


// Compatibility guidance uses the draft controls and a bounded host snapshot.
// Unknown is deliberately distinct from false.
function y26CompatibilityMessages(host={}, settings={}) {
  const notes={};
  const put=(id,text,kind='info')=>{notes[id]={text,kind};};
  const alertsPath='Settings → General → When new messages arrive';
  const cardsPath='Message list display options (next to Quick Filter) → Cards View.';
  if(host.alerts===false&&settings.notificationStyle==='custom')put('compatAlert','New mail alerts are turned off. Enable Show an alert in '+alertsPath+'.','warning');
  else if(host.alerts===true&&settings.notificationStyle==='custom'){
    if(host.systemAlerts===true)put('compatAlert','System notifications are selected. To use Modernbird alerts, turn off Use the system notification in '+alertsPath+'.','warning');
    else if(host.systemAlerts===false&&settings.notificationPreview===true&&host.previewText===false)
      put('compatPreview','Message Preview Text is off. Enable it via '+alertsPath+' → Customize.','warning');
  }
  if(host.view==='table'){
    const features=['Card height'];
    if(settings.avatars===true)features.push('message-list avatars');
    if(['actionRead','actionReply','actionReplyAll','actionForward','actionArchive','actionSpam','actionDelete'].some(k=>settings[k]===true))features.push('Quick Actions');
    put('compatCards','Table View is active. '+features.join(', ')+' apply in Cards View. Switch via '+cardsPath);
  }
  if(host.unified===false)put('compatAccount','The current mail view is not a combined folder. For account labels, use View → Folders → Unified Folders or a supported combined view.');
  if(host.readerVisible===false)put('compatReader','The Message Pane is hidden. Show it via View → Layout → Message Pane (F8).');
  if(host.indexed===false&&(host.grouped===true||host.threaded===false))
    put('compatThread','Conversation threading is limited in this view. Use View → Sort by → Threaded instead of Unthreaded or Grouped by Sort.','warning');
  if(host.globalIndex===false)put('compatIndex','Open full conversation requires Global Search and Indexer. Enable it in Settings → General → Indexing.','warning');
  if(host.contrast==='forced')put('compatContrast','System high-contrast colours override Modernbird theme colours. To use Modernbird colours, turn off the system contrast theme.','warning');
  else if(host.contrast==='limited')put('compatContrast','System contrast preferences limit some Modernbird colours. Use the system default contrast preference for the full theme.','info');
  return notes;
}
function y26ApplyCompatibilityNotes(doc,host,settings){
  const notes=y26CompatibilityMessages(host,settings);
  for(const id of ['compatAlert','compatPreview','compatCards','compatAccount','compatReader','compatThread','compatIndex','compatContrast']){
    const node=doc.getElementById(id);
    if(!node)continue;
    const note=notes[id];
    const text=note?.text||'';
    if(node.textContent!==text)node.textContent=text;
    node.hidden=!note;
    if(note)node.dataset.kind=note.kind;else delete node.dataset.kind;
  }
}
function y26StartCompatibility(){
  try{
    const version=browser.runtime?.getManifest()?.version;
    if(typeof version==='string'&&version)el('installedVersion').textContent=' · Version '+version;
  }catch{}
  const api=browser.modernMail;
  if(typeof api?.getCompatibilityState!=='function')return;
  let host={},generation=0,closed=false;
  const paint=()=>{if(!closed)y26ApplyCompatibilityNotes(document,host,read());};
  const refresh=async()=>{
    const request=++generation;
    let value={};
    try{value=await api.getCompatibilityState()||{};}catch{}
    if(closed||request!==generation)return;
    host=value;paint();
  };
  const visible=()=>{if(document.visibilityState==='visible')void refresh();};
  const app=el('appearance');
  app.addEventListener('input',paint);
  // The existing Restore handler runs before this listener.
  el('reset')?.addEventListener('click',paint);
  window.addEventListener('focus',refresh);
  document.addEventListener('visibilitychange',visible);
  const media=['(forced-colors: active)','(prefers-contrast: more)','(prefers-contrast: less)','(prefers-contrast: custom)'].map(q=>window.matchMedia(q));
  for(const m of media)m.addEventListener?.('change',refresh);
  api.onCompatibilityChanged?.addListener(refresh);
  window.addEventListener('pagehide',()=>{
    closed=true;generation++;
    app.removeEventListener('input',paint);
    el('reset')?.removeEventListener('click',paint);
    window.removeEventListener('focus',refresh);
    document.removeEventListener('visibilitychange',visible);
    for(const m of media)m.removeEventListener?.('change',refresh);
    api.onCompatibilityChanged?.removeListener(refresh);
  },{once:true});
  void refresh();
}
if(typeof window!=='undefined')appearanceReady.then(y26StartCompatibility);
