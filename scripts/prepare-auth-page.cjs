// Prepare only the standalone site. Never copy the extension, private config or source maps.
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const input = name => fs.readFileSync(path.join(root, 'auth-page', name), 'utf8');
const {url,key} = JSON.parse(fs.readFileSync(path.join(root, 'config/cloud.local.json'), 'utf8'));
if (!/^https:\/\/[a-z0-9]{12,36}\.supabase\.co$/.test(url) ||
    !/^sb_publishable_[A-Za-z0-9_-]{16,200}$/.test(key)) {
    throw Error('Expected a Supabase project URL and publishable key only.');
}
const dir = path.resolve(process.argv[2] || path.join(root,'auth-page-build'));
const verify = process.argv[3] === '--verify';
const source = input('status.js');
const config = input('vercel.json');
if (!source.includes('/*XIAOBU_SERVICE*/null') || !config.includes("connect-src 'none'")) {
    throw Error('Check page template.');
}
const files = {
    'index.html':input('index.html'),
    'github.html':input('github.html'),
    'github.js':input('github.js'),
    'mail.css':input('mail.css'),
    'status.js':source.replace('/*XIAOBU_SERVICE*/null',JSON.stringify({url,key})),
    'vercel.json':config.replace("connect-src 'none'",'connect-src '+url+'/auth/v1/user '+url+'/auth/v1/logout'),
    'xiaobu.png':fs.readFileSync(path.join(root,'public/image/icon-128.png'))
};
if (!verify) {fs.mkdirSync(dir,{recursive:true});}
for (const entry of fs.readdirSync(dir,{withFileTypes:true})) {
    if (entry.isSymbolicLink() || !['.vercel','.gitignore',...Object.keys(files)].includes(entry.name)) {
        throw Error('Use a dedicated site directory.');
    }
}
for (const [name,bytes] of Object.entries(files)) {
    const file = path.join(dir,name);
    if (!verify) {fs.writeFileSync(file,bytes);}
    if (!Buffer.from(bytes).equals(fs.readFileSync(file))) {throw Error('Content mismatch: '+name);}
}
console.log('Verified seven static files for GitHub, email confirmation and password recovery.');
