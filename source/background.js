browser.modernMail.onExcerptRequested.addListener(async (id,ticket)=>{
  let ok=false,text='';
  try {
    const consent=await browser.storage.local.get({previews:false,mimePreviews:false});
    if(consent.previews&&consent.mimePreviews){text=await extractExcerpt(browser,id);ok=true;}
  }catch{/* Never log message content or addresses. */}
  try{await browser.modernMail.provideExcerpt(ticket,ok,text);}catch{}
});
browser.modernMail.onLogoRequested?.addListener((provider,domain,ticket,subdomain)=>fetchLogo(provider,domain,ticket,subdomain));
browser.modernMail.onLogoConsentChanged?.addListener(()=>{abortLogoJobs();schedule();});
browser.permissions?.onRemoved?.addListener(removed=>{
  abortLogoJobs();schedule();
  // The native guard already revoked authorization. Removing the obsolete
  // storage record is best-effort cleanup, including after a write failure.
  if(removed?.permissions?.includes(LOGO_SENSITIVE_PERMISSION)||removed?.origins?.some(o=>Object.values(LOGO_ORIGINS).includes(o))){
    (async()=>{
      const s=await browser.storage.local.get({avatars:true,logoProvider:'none',logoSubdomainFallback:false,logoConsentV1:null});
      if(!logoConsentCovers(s))return;
      const spec=logoPermissionSpec(s.logoProvider);
      if(!removed.permissions?.includes(LOGO_SENSITIVE_PERMISSION)&&!removed.origins?.some(o=>spec.origins.includes(o)))return;
      // Recheck before invalidating; a completed, explicit replacement Save may already have changed the selection.
      const current=await browser.storage.local.get({avatars:true,logoProvider:'none',logoSubdomainFallback:false,logoConsentV1:null});
      if(JSON.stringify(current.logoConsentV1)===JSON.stringify(s.logoConsentV1)&&current.logoProvider===s.logoProvider&&
          current.avatars===s.avatars&&current.logoSubdomainFallback===s.logoSubdomainFallback)
        await browser.storage.local.set({logoConsentV1:null});
    })().catch(()=>{});
  }
});
const defaults = {height:94, accent:'indigo', timeMode:'today', readerActionsMode:'iconText', readerSenderAddress:false, avatars:true,localContactPhotos:false,logoProvider:'none',logoSubdomainFallback:false, notificationStyle:'custom', notificationPreview:true, notificationImapPreview:false, senderNameOnly:false, shortNames:true, accountLabelMode:null, previews:false,mimePreviews:false,includeDrafts:false,actionRead:true,actionReply:true,actionReplyAll:true,actionForward:true,actionArchive:false,actionSpam:false,actionDelete:false};
// Y26 frozen selection IDs. Keep the three isolated script contexts in sync.
const y26SelectionIds = {
  "mail": [ "proton", "gmail", "outlook", "apple", "yahoo", "fastmail", "zoho", "tuta", "spark", "emclient", "infomaniak" ],
  "signature": [ "obsidian-gold", "atelier", "nordic-mist", "nocturne", "evergreen", "rosewood", "marina", "clay-studio", "bordeaux", "graphite-silk", "sunlit-yellow", "catppuccin-latte", "catppuccin-frappe", "catppuccin-macchiato", "catppuccin-mocha", "rose-pine-dawn", "rose-pine", "rose-pine-moon" ],
  "palette": [ "neutral", "graphite", "oled", "slate", "midnight", "lavender", "tidepool", "evergreen", "juniper", "warm", "dune", "terracotta", "burgundy", "mulberry", "espresso" ],
  "accent": [ "a0", "a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8", "a9", "a10", "a11", "a13", "a14", "a15", "a16", "a17", "a18", "a19", "a20", "a21", "a22", "a23", "a24", "a26", "a27", "a28", "a29", "a30", "a31", "a32", "a33", "a37", "a38", "a39", "a40", "muted-sage", "champagne", "muted-peach", "dusty-rose", "dusty-crimson", "soft-graphite", "mist-grey" ]
};
const y26BuildKeys=["buildSidebar","buildList","buildReader","buildSelection","buildFolder","buildCalendar","buildFocus","buildAction","buildText","buildReaderText","buildSidebarText","buildIcons","buildDivider","buildAvatar","buildAvatarSelected","buildUnread","buildHover","buildSecondaryText","buildSelectedText","buildFolderText","buildActionText","buildSidebarDivider","buildField","buildControlBorder","buildSidebarFocus","buildActionBorder","buildNotificationBackground","buildNotificationAccent","buildNotificationText","buildNotificationSecondaryText","buildNotificationButtonBackground","buildNotificationButtonText","buildComposeAction","buildCalendarAction","buildContactsAction"];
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
async function apply(themeOnly) {
  const s = await browser.storage.local.get({...defaults, themeLightSelection:null, themeDarkSelection:null, themeLightCustomizeV1:null, themeDarkCustomizeV1:null,logoConsentV1:null});
  const online=s.avatars===true&&['ddg','google','google-ddg','ddg-google'].includes(s.logoProvider)&&await logoModePermission(s);
  await browser.modernMail.configure({
    ...y26StoredThemes(s),
    ...(themeOnly ? {themeOnly:true} : {}),
    ...(online ? {logoConsentRevision:s.logoConsentV1.revision} : {}),
    height: Number.isInteger(s.height) && s.height >= 70 && s.height <= 105 ? s.height : 94,
    accent: s.accent === 'lavender' ? 'lavender' : 'indigo',
    timeMode: ['today','all','none'].includes(s.timeMode)?s.timeMode:'today',
    readerActionsMode: ['icon','iconText'].includes(s.readerActionsMode)?s.readerActionsMode:'iconText',
    readerSenderAddress: s.readerSenderAddress === true,
    avatars: s.avatars === true, localContactPhotos: s.localContactPhotos === true, logoProvider: online?s.logoProvider:'none', logoSubdomainFallback:s.logoSubdomainFallback===true, notificationStyle:s.notificationStyle==='application'?'application':'custom', notificationPreview:s.notificationPreview!==false, notificationImapPreview:s.notificationImapPreview===true, senderNameOnly: s.senderNameOnly === true, shortNames: s.shortNames === true, accountLabelMode: ['short','full','sender','color'].includes(s.accountLabelMode)?s.accountLabelMode:s.shortNames===false?'full':'short', includeDrafts: s.includeDrafts === true, previews: s.previews === true, mimePreviews: s.mimePreviews === true, actionRead: s.actionRead === true, actionReply: s.actionReply === true, actionReplyAll: s.actionReplyAll === true, actionForward: s.actionForward === true, actionArchive: s.actionArchive === true, actionSpam: s.actionSpam === true, actionDelete: s.actionDelete === true
  });
}
let pending = Promise.resolve();
function schedule(themeOnly=false) { pending = pending.catch(()=>{}).then(()=>apply(themeOnly)).catch(()=>console.error('Y26: configuration failed')); }
browser.storage.onChanged.addListener((changes, area)=>{if(area==='local'){if(changes.logoProvider||changes.logoSubdomainFallback||changes.avatars||changes.logoConsentV1)abortLogoJobs();
  const keys = Object.keys(changes);
  schedule(keys.length > 0 && keys.every(k=>Object.hasOwn(y26CustomizeKeys,k)||Object.values(y26CustomizeKeys).includes(k)));
}});
schedule();
