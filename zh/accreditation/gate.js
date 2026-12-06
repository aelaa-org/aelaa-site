/* 中文版 (aelaa.org/zh/accreditation/): a Chinese copy of /accreditation/gate.js. Keep the two in step:
   same access rule, same config, only the visitor-facing text differs.
   AELAA Accreditation gate: shared sign-in and access check for every page in the Accreditation area.
   Access = signed in + on the member list + not suspended + Premium membership ($5,000 first year, then $500/year) paid
            through today or later (admins always pass). An earlier $500 Accreditation donation
            with a current accred_until also counts, on top of a current membership. A seat at an
            institution with a current Premium membership counts too, and so does a paying member's
            one free week of Premium (upgrade_level/upgrade_ends_at, see upgrade-trial.sql). That week
            is approved and started by an AELAA admin for Standard members who ask.
   The database enforces the same rule (has_accreditation() in aelaa-setup/membership-levels.sql);
   this file only decides what the visitor sees.

   Page requirements: <section id="gate"><div id="panel"></div></section> somewhere in the body,
   and the supabase-js script loaded before this file.
   Usage: AELAAGate.start({ title: 'Page name', onReady: async (sb, me) => { ... } }); */
(function(){
'use strict';
const CONFIG={
  supabaseUrl:'https://klovxeutlqrsgdrbkgpm.supabase.co',
  supabaseAnonKey:'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imtsb3Z4ZXV0bHFyc2dkcmJrZ3BtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTUyOTk2MjMsImV4cCI6MjExMDg3NTYyM30.pArb7kEohW1QOIliudpComam0G4j9BvZQKmigJFGvcQ',
  joinUrl:'https://aelaa.org/zh/#membership',
  graderUrl:'https://grader.aelaa.org/zh/',
  // Where to pay for Premium. The "AELAA Accreditation" form on Zeffy: $500 there now buys the
  // Premium membership. If it is ever emptied, visitors are asked to email AELAA instead.
  donateUrl:'https://www.zeffy.com/en-US/donation-form/aelaa-accreditation',
  // While Premium/Accreditation is still being developed: no payment link, a "Coming soon" note instead.
  comingSoon:true,
  contactEmail:'contactaelaa@gmail.com',
  premium:'首年 ¥36,000，之后每年 ¥3,600'
};
let sb=null, me=null, opts={};
const $=s=>document.querySelector(s);
const el=(tag,cls,text)=>{const e=document.createElement(tag); if(cls) e.className=cls; if(text!=null) e.textContent=text; return e;};
const todayISO=()=>{ const d=new Date(); return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10); };
const fmtDate=iso=>new Date(iso+'T00:00').toLocaleDateString('zh-CN',{year:'numeric',month:'long',day:'numeric'});

function show(mode,o){
  o=o||{};
  if(opts.onLock) opts.onLock();
  const gate=$('#gate'); gate.hidden=false;
  const p=$('#panel'); p.replaceChildren();
  const h=t=>p.append(el('h1',null,t));
  const para=(t,c)=>{const x=el('p',c,t); p.append(x); return x;};
  function copyText(t){ return (navigator.clipboard?navigator.clipboard.writeText(t):Promise.reject()).catch(()=>{ const a=document.createElement('textarea'); a.value=t; a.setAttribute('readonly',''); a.style.cssText='position:fixed;opacity:0'; document.body.append(a); a.select(); const ok=document.execCommand('copy'); a.remove(); if(!ok) throw new Error('copy'); }); }
  const link=(text,href)=>{const a=el('a',null,text); a.href=href; return a;};
  const back=()=>{const b=el('button','linkbtn','返回登录'); b.type='button'; b.onclick=()=>show('signin'); p.append(b);};
  const outBtn=()=>{const b=el('button','btn ghost','退出登录'); b.type='button'; b.onclick=signOut; p.append(b);};
  if(mode==='loading'){ h(opts.title||'AELAA 认证工具'); para('正在检查您的登录状态…'); return; }
  if(mode==='signin'||mode==='reset'||mode==='newpw'){
    h({signin:opts.title||'AELAA 认证工具',reset:'重置密码',newpw:'设置新密码'}[mode]);
    if(mode==='signin') para('供 AELAA 高级版会员使用。请使用与 AELAA 阅卷系统账户相同的邮箱和密码登录。');
    const f=el('form','stack');
    const field=(label,id,type,ac)=>{const l=el('label','f',label); const i=el('input'); i.id=id; i.type=type; i.required=true; i.autocomplete=ac; if(mode==='newpw') i.minLength=8; l.append(i); f.append(l); return i;};
    let em,pw,pw2;
    if(mode!=='newpw') em=field('邮箱','gEmail','email','email');
    if(mode==='signin') pw=field('密码','gPw','password','current-password');
    if(mode==='newpw'){ pw=field('新密码（至少 8 个字符）','gPw','password','new-password'); pw2=field('确认新密码','gPw2','password','new-password'); }
    if(em&&o.email) em.value=o.email;
    if(o.err) f.append(el('p','err',o.err));
    const sub=el('button','btn',{signin:'登录',reset:'发送重置链接到我的邮箱',newpw:'保存新密码'}[mode]); sub.type='submit'; f.append(sub);
    f.onsubmit=async e=>{
      e.preventDefault(); sub.disabled=true;
      const email=em?em.value.trim().toLowerCase():'';
      try{
        if(mode==='signin'){ const {data,error}=await sb.auth.signInWithPassword({email,password:pw.value}); if(error) throw error; await check(data.user); return; }
        if(mode==='reset'){ const {error}=await sb.auth.resetPasswordForEmail(email,{redirectTo:location.origin+location.pathname}); if(error) throw error;
          show('message',{title:'请查收邮件',text:'如果 '+email+' 已有账户，密码重置链接正在发送中。请在本设备上打开该链接并设置新密码。'}); return; }
        if(mode==='newpw'){ if(pw.value!==pw2.value) throw new Error('两次输入的密码不一致。');
          const {data,error}=await sb.auth.updateUser({password:pw.value}); if(error) throw error; await check(data.user); return; }
      }catch(err){ show(mode,{email,err:authError(err)}); }
    };
    p.append(f);
    if(mode==='signin'){
      const r=el('button','linkbtn','忘记密码？'); r.type='button'; r.onclick=()=>show('reset',{email:em.value}); p.append(r);
      const n=el('p','small','还没有账户？请先用会员邮箱在 '); n.append(link('AELAA 阅卷系统',CONFIG.graderUrl),' 创建账户，然后在这里登录。'); p.append(n);
    } else back();
    const first=p.querySelector('input'); if(first&&!first.value) first.focus();
    return;
  }
  if(mode==='message'){ h(o.title); para(o.text); back(); return; }
  if(mode==='notmember'){ h('不在会员名单中'); para(me.email+' 不在 AELAA 会员名单中。认证工具区供 AELAA 高级版会员使用（'+CONFIG.premium+'）。'); const j=el('p'); j.append(link('加入 AELAA',CONFIG.joinUrl)); p.append(j); outBtn(); return; }
  if(mode==='expired'){ h('会员已到期'); para(me.email+' 的 AELAA 会员'+(me.paid_until?'已于 '+fmtDate(me.paid_until)+' 到期':'尚无有效的付费会员期限')+'。请续费后使用认证工具区。'); const j=el('p'); j.append(link('在 aelaa.org 续费',CONFIG.joinUrl)); p.append(j); outBtn(); return; }
  if(mode==='suspended'){ h('账户已暂停'); para('AELAA 已暂停 '+me.email+' 的使用权限。如需了解原因或申请恢复，请发邮件至 '+CONFIG.contactEmail+'。'); outBtn(); return; }
  if(mode==='nodonation'){
    h('需要高级版会员');
    const lvl={basic:'基础版',standard:'标准版'}[me.level], inst=me.instActive&&me.institution;
    const now=me.trial?'您正在免费试用，试用包含阅卷系统（口试系统即将推出）。'
      :inst?'您来自 '+inst.name+' 的名额为'+({basic:'基础版',standard:'标准版'}[inst.level]||inst.level)+'，不包含认证工具。高级版不以机构名额形式出售，请以个人身份开通。'
      :lvl?'您的'+lvl+'会员不包含认证工具。':'';
    if(CONFIG.comingSoon){
      para(now+'认证工具区（课程映射、CIR 报告生成器和 AACSB 问答资料库）属于高级版会员，目前仍在开发中。');
      const s=el('p'); s.append(el('b',null,'即将推出。高级版暂未开放购买。')); p.append(s);
      outBtn(); return;
    }
    para(now+'认证工具区（课程映射、CIR 报告生成器和 AACSB 问答资料库）属于高级版会员（'+CONFIG.premium+'），高级版同时包含 AELAA 阅卷系统和口试系统。付款后通常几分钟内即可使用。');
    const j=el('p');
    if(CONFIG.donateUrl){ const a=link('在 Zeffy 开通高级版',CONFIG.donateUrl); a.className='btn'; j.append(a); }
    else { j.append('如需付款，请发邮件至 ',el('b',null,CONFIG.contactEmail),'。'); }
    p.append(j);
    if(CONFIG.donateUrl){ const t=el('p'); t.append(el('b',null,'结账时 Zeffy 会默认添加一笔付给 Zeffy 平台（而非 AELAA）的自愿小费；您可以将其改为 $0，只支付会员费。')); p.append(t); }
    para('请使用与您账户相同的邮箱（'+me.email+'）付款，以便与账户对应。','small');
    if(me.canAskPremium){
      const q=el('p'); q.append('还没决定？标准版会员可以向 AELAA 申请一周免费高级版。');
      const subj='Free Premium week request', body='请为我的 AELAA 账户开通一周免费高级版 / Please start a free Premium week for my AELAA account: '+me.email;
      const to=encodeURIComponent(CONFIG.contactEmail), su=encodeURIComponent(subj), bo=encodeURIComponent(body);
      const a=link('向 AELAA 申请一周免费高级版','mailto:'+CONFIG.contactEmail+'?subject='+su+'&body='+bo);
      q.append(a,'。批准后立即生效，结束后恢复为标准版。'); p.append(q);
      // A mailto: link does nothing on computers with no mail app set up, so clicking also shows
      // the address and message, with Copy and webmail links.
      const box=el('div','small'); box.hidden=true;
      box.style.cssText='border:1px solid #ccc;border-radius:6px;padding:10px 12px;margin:0 0 14px';
      const line=(label,text)=>{ const d=el('div'); d.append(el('b',null,label+' '),text); box.append(d); };
      box.append(el('div',null,'如果没有弹出邮件窗口，请自行发送以下邮件。'));
      line('收件人：',CONFIG.contactEmail); line('主题：',subj); line('正文：',body);
      const row=el('div'); row.style.cssText='display:flex;gap:14px;flex-wrap:wrap;align-items:center;margin-top:8px';
      const cp=el('button','linkbtn','复制邮件'); cp.type='button'; cp.style.fontSize='14px';
      cp.onclick=async()=>{ try{ await copyText('To: '+CONFIG.contactEmail+'\nSubject: '+subj+'\n\n'+body); cp.textContent='已复制'; }catch(e){ cp.textContent='无法复制：请使用上面的文字'; } };
      row.append(cp);
      [['在 Gmail 中打开','https://mail.google.com/mail/?view=cm&fs=1&to='+to+'&su='+su+'&body='+bo],
       ['Outlook','https://outlook.live.com/mail/0/deeplink/compose?to='+to+'&subject='+su+'&body='+bo],
       ['Yahoo Mail','https://compose.mail.yahoo.com/?to='+to+'&subject='+su+'&body='+bo]].forEach(([t,h])=>{ const w=link(t+' ↗',h); w.target='_blank'; w.rel='noopener'; row.append(w); });
      box.append(row); p.append(box);
      a.addEventListener('click',()=>{ box.hidden=false; });
    }
    outBtn(); return;
  }
  if(mode==='error'){ h('无法连接登录服务'); if(o.err) para(o.err,'err'); para('请检查网络连接并刷新页面。'); if(me) outBtn(); return; }
}
function authError(e){
  const m=String(e&&e.message||e||'');
  if(/Invalid login credentials/i.test(m)) return '邮箱或密码错误，请重试或重置密码。';
  if(/Email not confirmed/i.test(m)) return '请先验证邮箱：点击注册时发到您邮箱的验证链接。';
  if(/rate limit|too many/i.test(m)) return '尝试次数过多，请几分钟后再试。';
  if(/password/i.test(m)) return '请设置更长、更难猜的密码（至少 8 个字符）。';
  return '出错了，请重试。';
}
async function signOut(){ try{ await sb.auth.signOut(); }catch(e){} location.reload(); }

async function check(user){
  if(!user) return show('signin');
  const email=String(user.email||'').toLowerCase();
  me={email};
  const res=await sb.from('members').select('email,paid_until,accred_until,role,level,suspended,trial_ends_at,upgrade_level,upgrade_ends_at,institution:institutions(name,level,paid_until,suspended)').eq('email',email).maybeSingle();
  if(res.error) return show('error',{err:'无法检查您的会员资格。'});
  if(!res.data) return show('notmember');
  me=Object.assign({},res.data,{email});
  const t=todayISO();
  if(me.role!=='admin'){
    if(me.suspended) return show('suspended');
    const paid=me.paid_until&&me.paid_until>=t, i=me.institution;
    me.instActive=!!(i&&!i.suspended&&i.paid_until&&i.paid_until>=t);
    me.trial=!paid&&!me.instActive&&me.trial_ends_at&&new Date(me.trial_ends_at)>new Date();
    if(!paid&&!me.instActive&&!me.trial) return show('expired');
    const legacy=me.accred_until&&me.accred_until>=t;
    me.viaInstitution=me.instActive&&i.level==='premium'&&!(paid&&(me.level==='premium'||legacy));
    const own=(paid&&(me.level==='premium'||legacy))||me.viaInstitution;
    me.upgradeTrial=!own&&(paid||me.instActive)&&me.upgrade_level==='premium'&&me.upgrade_ends_at&&new Date(me.upgrade_ends_at)>new Date();
    const R={basic:1,standard:2,premium:3}, paidRank=Math.max(paid?R[me.level]||0:0, me.instActive?R[i.level]||0:0);
    me.canAskPremium=paidRank===2&&!(me.upgrade_level==='premium'&&me.upgrade_ends_at);
    if(!own&&!me.upgradeTrial) return show('nodonation');
  }
  $('#gate').hidden=true;
  try{ await opts.onReady(sb,me,{signOut}); }
  catch(err){ const m=String(err&&err.message||''); show('error',{err:/^(无法打开|该账户)/.test(m)?m:'出错了，请重试。'}); }
}

// Copyright line and Terms of Use link at the bottom of every Accreditation page.
function legalFooter(){
  if(document.querySelector('.aelaa-legal')) return;
  const f=document.createElement('footer'); f.className='aelaa-legal';
  f.style.cssText='max-width:1100px;margin:32px auto 24px;padding:0 20px;text-align:center;font:12.5px/1.5 system-ui,sans-serif;color:#5b6478';
  f.innerHTML='版权所有 © 2026 Alliance of Educators for Learning, Assessment &amp; Accreditation（学习、评估与认证教育者联盟）。保留所有权利。 · <a href="/zh/terms/" style="color:inherit">使用条款</a> · <a href="/accreditation/" lang="en" style="color:inherit">English</a>';
  document.body.append(f);
}

window.AELAAGate={
  config:CONFIG,
  signOut:()=>signOut(),
  footer:legalFooter,
  async start(o){
    opts=o||{};
    legalFooter();
    if(!window.supabase) return show('error',{err:'登录服务未能加载。'});
    sb=window.supabase.createClient(CONFIG.supabaseUrl,CONFIG.supabaseAnonKey);
    show('loading');
    let recovering=false;
    sb.auth.onAuthStateChange(ev=>{ if(ev==='PASSWORD_RECOVERY'){ recovering=true; setTimeout(()=>show('newpw'),0); } });
    let session=null;
    try{ ({data:{session}}=await sb.auth.getSession()); }catch(err){ return show('error',{err:'登录服务没有响应。'}); }
    if(recovering) return;
    if(session) await check(session.user); else show('signin');
  }
};
})();
