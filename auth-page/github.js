// Only return an authorization code to the requesting Chrome identity window.
// No credentials, provider tokens or arbitrary return URLs are forwarded.
(() => {
    'use strict';
    const fields=new URLSearchParams(location.search);
    const fragment=location.hash;
    history.replaceState(null,'',location.pathname);
    const id=fields.get('extension') || '';
    const nonce=fields.get('nonce') || '';
    const code=fields.get('code') || '';
    const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
    if (!/^[a-p]{32}$/.test(id) || !uuid.test(nonce)) {return;}
    const answer=new URLSearchParams({nonce});
    const failed=fragment || fields.has('error') || fields.has('error_code') ||
        fields.has('access_token') || fields.getAll('code').length!==1 || !uuid.test(code);
    if (!failed) {answer.set('code',code);}
    else {answer.set('error','cancelled');}
    document.documentElement.dataset.status=failed?'error':'returning';
    location.replace('https://'+id+'.chromiumapp.org/github#'+answer);
})();
