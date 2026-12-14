const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const {runInNewContext} = require('node:vm');

const read=name=>readFileSync(join(__dirname,'../auth-page',name),'utf8');
const script=read('status.js');
const fixture='00000000-0000-4000-8000-000000000000';

test('邮箱回跳页区分确认、过期、错误和普通访问，立即清除参数',()=>{
    for(const [suffix,expected] of [
        ['', 'start'],['?code='+fixture,'success'],['?code=invalid','start'],
        ['#access_token=fixture-only','success'],['?error=access_denied','error'],
        ['?code='+fixture+'#error_code=otp_expired&error_description=private-example','error']
    ]) {
        const location=new URL('https://example.org/'+suffix);
        const display={title:{},detail:{}};
        const document={
            documentElement:{dataset:{}},
            getElementById:key=>display[key],
            addEventListener:(name,fn)=>{assert.equal(location.href,'https://example.org/');fn();}
        };
        const history={replaceState:(state,title,url)=>{
            assert.equal(state,null);assert.equal(url,'/');location.href=new URL(url,location.href).href;
        }};
        runInNewContext(script,{URLSearchParams,location,document,history});
        assert.equal(location.href,'https://example.org/');
        assert.equal(document.documentElement.dataset.status,expected);
        assert.doesNotMatch(JSON.stringify(display),/private-example|fixture-only|0000-0000/);
    }
});
test('未配置的页面不允许网络请求，禁用原生提交、外部嵌套、缓存和引用网址',()=>{
    const headers=Object.fromEntries(JSON.parse(read('vercel.json')).headers[0].headers.map(h=>[h.key,h.value]));
    assert.equal(headers['Referrer-Policy'],'no-referrer');
    assert.match(headers['Cache-Control'],/no-store/);
    for (const rule of ["connect-src 'none'","frame-ancestors 'none'","form-action 'none'"]) {
        assert.ok(headers['Content-Security-Policy'].includes(rule));
    }
    assert.doesNotMatch(read('index.html')+script,/localStorage|sessionStorage|\.innerHTML|\.cookie/);
});

const project={url:'https://abcdefghijklmnopqrst.supabase.co',key:'sb_publishable_fixture000000000000000'};
async function callback(fragment,respond) {
    const requests=[];
    const elements={};
    const field=id=>elements[id]??=( {value:'',hidden:true,textContent:'',focus(){},reset(){
        field('password').value=field('repeat').value='';
    },addEventListener(name,fn){this[name]=fn;}} );
    const location=new URL('https://example.org/'+fragment);
    let ready;
    const document={
        documentElement:{dataset:{}},getElementById:field,
        addEventListener:(event,fn)=>{if(event==='DOMContentLoaded'){ready=fn;}}
    };
    const history={replaceState:(state,title,path)=>{location.href=new URL(path,location.href).href;}};
    const fetch=async(url,options)=>{
        assert.equal(location.href,'https://example.org/');
        assert.ok(url.startsWith(project.url+'/auth/v1/'));
        assert.equal(options.redirect,'error');
        assert.equal(options.credentials,'omit');
        assert.equal(options.referrerPolicy,'no-referrer');
        assert.equal(options.headers.apikey,project.key);
        assert.equal(options.headers.Authorization,'Bearer synthetic.access.token');
        requests.push([url,options.method,options.body]);
        return respond(requests.length);
    };
    runInNewContext(script.replace('/*XIAOBU_SERVICE*/null',JSON.stringify(project)),{
        URLSearchParams,location,document,history,fetch,AbortSignal,window:{addEventListener(){}}
    });
    if(ready) {await ready();}
    assert.equal(location.href,'https://example.org/');
    const submit=async(a,b)=>{field('password').value=a;field('repeat').value=b;await field('reset').submit({preventDefault(){}});};
    return {field,requests,submit,document};
}

const recovery='#access_token=synthetic.access.token&refresh_token=unused&type=recovery';
const user={id:'test-user',email:'owner@example.org'};
test('重置链接先验证登录状态，匹配的新密码只提交给自己的 Supabase',async()=>{
    const {field,submit,requests,document}=await callback(recovery,i=>i>2?new Response(null,{status:204}):Response.json(user));
    assert.equal(requests.length,1);
    assert.equal(requests[0][1],'GET');
    assert.equal(field('reset').hidden,false);
    await submit('test-value-1','test-value-2');
    await submit('short','short');
    assert.equal(requests.length,1);
    await submit('test-value-3','test-value-3');
    assert.deepEqual(requests[1],[project.url+'/auth/v1/user','PUT',JSON.stringify({password:'test-value-3'})]);
    assert.equal(field('password').value,'');
    assert.equal(field('repeat').value,'');
    assert.equal(field('reset').hidden,true);
    assert.equal(document.documentElement.dataset.status,'success');
    assert.match(field('title').textContent,/密码已更新/);
    assert.equal(requests[2][0],project.url+'/auth/v1/logout?scope=local');
});
test('无效的重置会话不显示密码框，不误报邮箱确认成功',async()=>{
    for (const hash of ['#type=recovery',recovery,recovery+'&error_code=otp_expired']) {
        const {field,requests,document}=await callback(hash,()=>new Response(null,{status:401}));
        assert.equal(field('reset').hidden,true);
        assert.equal(document.documentElement.dataset.status,'error');
        assert.equal(requests.length,hash===recovery?1:0);
    }
});
test('密码重置被拒绝时不显示成功、不暴露原始响应、允许修正后再提交',async()=>{
    const {field,submit,requests,document}=await callback(recovery,i=>i===2?
        Response.json({error_code:'same_password',msg:'secret-echo'},{status:422}):Response.json(user));
    await submit('test-value-4','test-value-4');
    assert.equal(field('reset').hidden,false);
    assert.doesNotMatch(field('issue').textContent,/secret-echo/);
    assert.match(field('issue').textContent,/旧密码|原密码/);
    await submit('test-value-5','test-value-5');
    assert.equal(requests[2][1],'PUT');
    assert.equal(document.documentElement.dataset.status,'success');
});

test('GitHub 回跳只将一次性授权码交回合法的扩展地址，拒绝重定向注入和访问令牌',()=>{
    const id='a'.repeat(32), nonce=fixture, code=fixture;
    function redirect(query,hash='') {
        let to,clean=false;
        const location={pathname:'/github.html',search:'?'+new URLSearchParams(query),hash,replace:url=>{to=url;}};
        const history={replaceState:(state,title,path)=>{assert.equal(path,'/github.html');clean=true;}};
        const document={documentElement:{dataset:{}}};
        runInNewContext(read('github.js'),{URLSearchParams,location,history,document});
        assert.ok(clean);
        return to;
    }
    const args={extension:id,nonce,code};
    const full=redirect({...args,provider_token:'ignore',redirect_to:'https://evil.example/'});
    const callback=new URL(full);
    assert.equal(callback.origin+callback.pathname,'https://'+id+'.chromiumapp.org/github');
    assert.deepEqual(Object.fromEntries(new URLSearchParams(callback.hash.slice(1))),{nonce,code});
    assert.equal(callback.search,'');
    for(const extension of ['a'.repeat(31),'evil.example','a'.repeat(32)+'@evil.example']) {
        assert.equal(redirect({...args,extension}),undefined);
    }
    assert.equal(redirect({...args,nonce:'anything'}),undefined);
    assert.ok(!String(redirect({...args,code:'evil'})).includes('evil'));
    assert.ok(!String(redirect(args,'#access_token=never')).includes('never'));
});
