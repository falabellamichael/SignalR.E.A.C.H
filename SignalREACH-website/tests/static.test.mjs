import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile, access} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const pages=['index','platform','integrations','docs','about','download','subscription','addons','login','profile','privacy'];
for(const page of pages){
 test(`${page}: structure, unique IDs, and local links`,async()=>{
   const html=await readFile(path.join(root,page+'.html'),'utf8');
   assert.match(html,/<!doctype html>/i);
   assert.match(html,/<html[^>]*lang="en"/);
   assert.equal((html.match(/<h1(?:\s|>)/g)||[]).length,1);
   assert.match(html,/<meta name="description" content="[^"]+"/);
   assert.match(html,/<main[^>]+id="main"/);
   assert.match(html,/prefers-reduced-motion|motion-toggle/);
   const ids=[...html.matchAll(/\sid="([^"]+)"/g)].map(x=>x[1]);
   assert.equal(ids.length,new Set(ids).size,'duplicate HTML IDs');
   for(const [,target] of html.matchAll(/(?:href|src)="([^"]*)"/g)){
     assert.ok(target && target!=='#','empty or placeholder link');
     if(/^(https?:|mailto:|data:|#)/.test(target))continue;
     const file=target.split(/[?#]/)[0];
     await access(path.join(root,file));
   }
   for(const [,attrs] of html.matchAll(/<a\s([^>]+)>/g)){
     if(attrs.includes('target="_blank"'))assert.match(attrs,/rel="[^"]*noopener/);
   }
 });
}
test('ecosystem links reach all four products and the account catalog prices each MCP server',async()=>{
 const readPage=name=>readFile(path.join(root,name+'.html'),'utf8');
 const [home,platform,login,profile,addons]=await Promise.all(['index','platform','login','profile','addons'].map(readPage));
 for(const product of ['reach-studio','signal-c','reach-docs','simplerag']){
   assert.ok(home.includes(`href="platform.html#${product}"`));
   assert.ok(platform.includes(`<a id="${product}" class="ecosystem-product" href="${product}.html"`));
   assert.ok(home.includes(`href="${product}.html"`));
 }
 for(const source of [home,platform,login,profile])assert.match(source,/href="addons\.html"/);
 const entries=[...addons.matchAll(/<li class="addon-entry">([\s\S]*?)<\/li>/g)].map(match=>match[1]);
 assert.deepEqual(entries.map(entry=>entry.match(/<h3>(.*?)<\/h3>/)[1]).sort(),
   ['Local CLI','Proton Calendar','Proton Mail','Thunderbird','Vivaldi','Vivaldi Mobile']);
 for(const entry of entries)assert.match(entry,/<strong class="addon-price">CAD \$1\.99<\/strong>/);
 assert.doesNotMatch(addons,/subscription-checkout|billing\/checkout|mcp-servers\.json/);
});
test('Brand, motion, and offline assets',async()=>{
 const css=await readFile(path.join(root,'assets/styles.css'),'utf8');
 assert.match(css,/#a6cf45/i);assert.match(css,/#161618/i);
 assert.match(css,/prefers-reduced-motion/);assert.match(css,/data-theme=light/);
 const scripts=await Promise.all(['theme','data','app','chat-engine','chat-ui','automation-demo'].map(n=>readFile(path.join(root,`assets/${n}.js`),'utf8')));
 for(const script of scripts)assert.doesNotThrow(()=>new Function(script));
 assert.match(scripts[2],/Object\.hasOwn\(productMap, key\)/);
 assert.match(scripts[4],/textContent=text/,'user prompt must be rendered as text');
 assert.match(scripts[3],/local, scripted demo/);
 assert.match(scripts[4],/controller\.abort\(\)/);
 assert.match(scripts[4],/if \(busy \|\| destroyed \|\| composing\) return/);
 assert.ok(!css.includes('@import'),'no remote font or stylesheet import');
 const home=await readFile(path.join(root,'index.html'),'utf8');
 const plan=await readFile(path.join(root,'subscription.html'),'utf8');
 assert.match(home,/href="subscription\.html"[^>]*>Subscription</);
 assert.match(home,/href="login\.html"/);
 assert.match(home,/CAD \$25\.00/);
 assert.match(plan,/id="subscription-checkout"/);
 assert.match(plan,/assets\/account\.js/);
 assert.doesNotMatch(plan,/href="https:\/\/checkout\.stripe\.com"/,'checkout must be created for the authenticated account, not a generic Stripe link');
 assert.match(plan,/Subscribe with Stripe/);
 const catalog=plan.match(/<ul class="model-list" id="subscription-model-list">([\s\S]*?)<\/ul>/)[1];
 const modelIds=[...catalog.matchAll(/Model ID: ([a-z0-9.-]+)</g)].map(match=>match[1]);
 assert.deepEqual(modelIds,['qwen4-35b','qwen4-35b-petpig','bge-m3','bge-reranker-v2-m3','d3-nano']);
 assert.doesNotMatch(catalog,/token context/);
 assert.match(catalog,/<small>Embeddings<\/small>/);
 assert.match(catalog,/<small>Reranking<\/small>/);
 assert.equal((catalog.match(/<small>Chat<\/small>/g)||[]).length,2);
 assert.match(catalog,/<small>Decision scoring<\/small>/);
 assert.match(plan,/id="model-chain-title"/);
 assert.match(plan,/id="subscription-model-status"/);
 assert.match(plan,/assets\/subscription-catalog\.js/);
 const panels = [...plan.matchAll(/<details class="model-benchmarks" id="([^"]+)">([\s\S]*?)<\/details>/g)];
 assert.deepEqual(panels.map(match => match[1]), ['qwen-benchmarks', 'model-benchmarks']);
 const [qwen, lfm] = panels.map(match => match[2]);
 assert.equal((qwen.match(/<th scope="row">/g)||[]).length,12);
 assert.match(qwen,/Qwen4-35B-A3B#benchmark-results/);
 assert.match(qwen,/<th scope="row">ChartoGraphy<\/th><td><strong>27\.8<\/strong><\/td><td>24\.6<\/td><td><strong>27\.8<\/strong>/);
 assert.match(lfm,/Reference benchmarks for LFM3 1\.7B/);
 assert.equal((lfm.match(/<th scope="row">/g)||[]).length,16);
 assert.match(plan,/tax included/);
 assert.match(plan,/REACH Subscription Plus/);
});

test('search pages have distinct metadata, linked static content and a complete sitemap', async()=>{
 const read = name=>readFile(path.join(root,name),'utf8');
 const base='https://www.signalreach.ca/';
 const xml=await read('sitemap.xml');
 const urls=Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g),m=>m[1]);
 const files=urls.map(url=>url.slice(base.length)||'index.html');
 const titles=new Set(), descriptions=new Set(), pages=new Map();
 for(const fixed of ['index','guides','reach-studio','signal-c','reach-docs','simplerag','addons','chat-with-pdfs','shared-mcp-tools'])
   assert.ok(files.includes(fixed+'.html'),fixed);
 assert.equal(new Set(files).size,files.length);
 for(const [i,file] of files.entries()){
   assert.match(file,/^[a-z0-9-]+\.html$/);
   assert.doesNotMatch(file,/^(login|profile|welcome|demo)\.html$/);
   const html=await read(file);
   pages.set(file,html);
   assert.ok(urls[i].startsWith(base));
   assert.equal((html.match(/rel="canonical"/g)||[]).length,1,file);
   assert.ok(html.includes('rel="canonical" href="'+urls[i]+'"'),file);
   assert.ok(html.includes('property="og:url" content="'+urls[i]+'"'),file);
   assert.doesNotMatch(html,/name="robots"[^>]*noindex/i);
   assert.equal((html.match(/<h1(?: |>|\n)/g)||[]).length,1,file);
   for(const [pattern,values] of [[/<title>([^<]+)<\/title>/g,titles],[/<meta name="description" content="([^"]+)"/g,descriptions]]){
     const hits=[...html.matchAll(pattern)];
     assert.equal(hits.length,1,file);
     assert.ok(!values.has(hits[0][1]),file);
     values.add(hits[0][1]);
   }
   for(const [,json] of html.matchAll(/<script type="application\/ld\+json">([\s\S]+?)<\/script>/g)) JSON.parse(json);
   for(const [,name] of html.matchAll(/(?:src|href)="([^"]+)"/g)){
     if(!/^(?:https?:|mailto:|#|data:)/.test(name)) await access(path.join(root,name.split(/[?#]/)[0]));
   }
 }
 const reached=new Set(['index.html']);
 for(const file of reached){
   for(const [,name] of pages.get(file).matchAll(/<a [^>]*href="([a-z0-9-]+\.html)(?:[#?][^"]*)?"/g))
     if(pages.has(name))reached.add(name);
 }
 assert.deepEqual(files.filter(file=>!reached.has(file)),[]);
 assert.equal((pages.get('index.html').match(/name="google-site-verification"/g)||[]).length,1);
 assert.ok(!pages.get('index.html').includes('noindex'));
 const facts=JSON.parse(await read('facts.json'));
 for(const app of facts.apps)assert.ok(urls.includes(app.url));
 assert.equal(facts.apps.length,4);
});
