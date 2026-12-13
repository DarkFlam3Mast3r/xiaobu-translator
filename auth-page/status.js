// Only password recovery uses a session. Normal confirmation links stay offline.
(() => {
    'use strict';
    const service = /*XIAOBU_SERVICE*/null;
    const result = (() => {
        const query = new URLSearchParams(location.search);
        const fragment = new URLSearchParams(location.hash.slice(1));
        const parts = [query,fragment];
        if (location.search || location.hash) {history.replaceState(null,'',location.pathname);}
        const failed = parts.some(p => ['error','error_code','error_description'].some(key=>p.has(key)));
        const expired = parts.some(p=>p.get('error_code')==='otp_expired');
        const recovery = parts.some(p=>p.get('type')==='recovery');
        if (failed) {return {status:'error',expired,recovery};}
        if (recovery) {
            // Supabase implicit recovery returns the session in the fragment only.
            const token=fragment.get('type')==='recovery' && fragment.get('access_token');
            return token && service ? {status:'reset',token} : {status:'error',recovery:true};
        }
        const confirmed = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(query.get('code') || '') ||
            !!fragment.get('access_token');
        return {status:confirmed?'success':'start'};
    })();
    const el = id => document.getElementById(id);
    function show(status,title,detail) {
        document.documentElement.dataset.status=status;
        document.title=title+' · 小布翻译';
        el('title').textContent=title;
        el('detail').textContent=detail;
    }
    document.documentElement.dataset.status=result.status;
    if (result.status==='start') {return;}
    document.addEventListener('DOMContentLoaded',()=>{
        if (result.status==='reset') {return recover();}
        if (result.status==='success') {
            show('success','邮箱确认完成','现在可以关闭此页，回到小布翻译，用刚注册的邮箱和密码登录。');
        } else {
            show('error',result.expired?'链接已失效':'链接无法使用',
                '请使用最新邮件中的链接。如果链接已使用或过期，请重新发起相应的验证或密码重置。');
        }
    },{once:true});

    async function recover() {
        const form=el('reset'), password=el('password'), repeat=el('repeat');
        const issue=el('issue'), save=el('save'), retry=el('retry');
        let currentId, busy=false;
        const request = (method,body) => fetch(service.url+'/auth/v1/'+(method==='POST'?'logout?scope=local':'user'), {
            method, cache:'no-store', credentials:'omit', redirect:'error', referrerPolicy:'no-referrer',
            headers:{apikey:service.key, Authorization:'Bearer '+result.token, 'Content-Type':'application/json'},
            signal:AbortSignal.timeout(18000),body:body && JSON.stringify(body)
        });
        const clear = () => {
            form.reset();
            form.hidden=true;
            retry.hidden=true;
            result.token=null;
            currentId=null;
        };
        const expired = () => {
            clear();
            show('error','重置链接已失效','请使用最新的密码重置邮件。如果链接已经使用，请重新申请。');
            el('notice').textContent='此页面可以安全关闭。';
        };
        window.addEventListener('pagehide',clear,{once:true});
        window.addEventListener('pageshow',event=>{if(event.persisted){location.reload();}});
        const verify=async()=>{
            if (busy || !result.token) {return;}
            busy=true;
            retry.hidden=true;
            show('reset','正在验证重置链接','请稍候，正在向小布账号服务确认本次请求。');
            try {
                const response=await request('GET');
                if (response.status===401 || response.status===403) {return expired();}
                if (!response.ok) {throw Error();}
                const user=await response.json();
                if (!result.token || !user?.id || typeof user.email!=='string' || !user.email.includes('@')) {
                    return expired();
                }
                currentId=user.id;
                const [name,domain]=user.email.split('@');
                const hint=name.slice(0,2)+'•••@'+domain;
                show('reset','设置新密码','正在为 '+hint+' 重置小布翻译密码。');
                el('notice').textContent='请核对账号。新密码直接提交给 Supabase，无需提供旧密码。';
                form.hidden=false;
                password.focus();
            } catch {
                show('reset','暂时无法验证','请检查网络连接，保留此页并重试。');
                retry.hidden=false;
            } finally {busy=false;}
        };
        retry.addEventListener('click',verify);
        form.addEventListener('submit',async event=>{
            event.preventDefault();
            if (busy || !currentId || !result.token) {return;}
            issue.textContent='';
            if (password.value.length<8) {issue.textContent='请至少输入 8 位密码。';password.focus();return;}
            if (password.value!==repeat.value) {issue.textContent='两次输入的密码不一致。';repeat.focus();return;}
            busy=save.disabled=true;
            save.textContent='正在保存…';
            try {
                const response=await request('PUT',{password:password.value});
                if (response.status===401 || response.status===403) {return expired();}
                if (!response.ok) {
                    const code=(await response.json().catch(()=>null))?.error_code;
                    issue.textContent=code==='same_password'?'请使用与原密码不同的新密码。':
                        code==='weak_password'?'请使用更长、更难猜的密码。':
                        response.status===429?'操作频繁，请稍后再试。':'未能保存，请稍后再试。';
                    return;
                }
                const updated=await response.json();
                if (!currentId || updated?.id!==currentId) {return expired();}
                // Revoke only the temporary browser session, never other devices.
                void request('POST',{}).catch(()=>{});
                clear();
                show('success','密码已更新','请回到小布翻译，用原来的邮箱和新密码登录。');
                el('notice').textContent='此页面可以安全关闭。';
            } catch {
                issue.textContent='未能确认结果。请检查网络，也可以回到小布尝试用新密码登录。';
            } finally {
                busy=save.disabled=false;
                save.textContent='保存新密码';
            }
        });
        await verify();
    }
})();
