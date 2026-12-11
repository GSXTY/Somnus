import test from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';const require=createRequire(import.meta.url),esbuild=require('esbuild'),React=require('react');
const nodes=v=>v&&typeof v==='object'?[v,...[v.props?.children].flat(30).flatMap(nodes)]:[];
async function load(file,initial){let index=0;const states=initial||[],fake={...React,useEffect(){},useRef:v=>({current:v}),useState(v){const i=index++;if(!(i in states))states[i]=typeof v==='function'?v():v;return[states[i],n=>states[i]=typeof n==='function'?n(states[i]):n];}};const out=await esbuild.build({entryPoints:[fileURLToPath(new URL('../src/'+file,import.meta.url))],bundle:true,write:false,format:'cjs',platform:'node',packages:'external',loader:{'.css':'empty','.png':'dataurl'}}),m={exports:{}};new Function('module','exports','require',out.outputFiles[0].text)(m,m.exports,id=>id==='react'?fake:require(id));return{module:m.exports,render(name,props){index=0;return m.exports[name](props);},states};}
const samples=[['a'.repeat(5),false],['a'.repeat(6),true],['a'.repeat(128),true],['a'.repeat(129),false],['\u{1f642}'.repeat(5),false],['\u{1f642}'.repeat(6),true],['\u{1f642}'.repeat(128),true],['\u{1f642}'.repeat(129),false]];
test('shared policy measures Unicode codepoints and preserves the password string',async()=>{const {module}=await load('shared/passwordPolicy.ts');for(const [value,expected] of samples)assert.equal(module.isValidPasswordLength(value),expected);});
test('actual login component uses same boundary and programmatic invalid submit performs no request',async t=>{const previous=globalThis.window,calls=[];globalThis.window={somnusApi:{request:async(...args)=>{calls.push(args);throw Error('invalid submit must not request');}}};t.after(()=>globalThis.window=previous);for(const [password,valid] of samples){const h=await load('login/LoginScreen.tsx',[{url:'https://synthetic.invalid'},'synthetic',password,'https://synthetic.invalid',false,false,false]),tree=h.render('LoginScreen'),button=nodes(tree).find(n=>n.type==='button'&&n.props.type==='submit'),input=nodes(tree).find(n=>n.type==='input'&&n.props.name==='password');assert.equal(button.props.disabled,!valid);assert.equal(input.props.minLength,6);assert.equal(input.props.maxLength,256);if(!valid)nodes(tree).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});}assert.equal(calls.length,0);});
async function accountHarness(t) {
 const previous=globalThis.window,oldRaf=globalThis.requestAnimationFrame,cells=[],effects=[],calls=[];let cursor=0;
 const user={id:'synthetic-admin',username:'synthetic',display_name:'Synthetic',role:'admin',active:true};
 const base={url:'https://synthetic.invalid',auth_mode:'account',account:{authenticated:true,user}};
 const fake={...React,useState(init){const i=cursor++;if(!(i in cells))cells[i]=typeof init==='function'?init():init;return[cells[i],v=>cells[i]=typeof v==='function'?v(cells[i]):v];},useRef(init){const i=cursor++;return cells[i]??={current:init};},useEffect(setup,deps){const i=cursor++,old=cells[i];if(!old||deps.some((v,j)=>old.deps[j]!==v))effects.push(()=>{old?.off?.();cells[i]={deps,off:setup()};});}};
 globalThis.window={somnusApi:{request:async(path,init)=>{calls.push({path,...init});const value=path.endsWith('/account/members')?{members:[user]}:base;return{status:200,headers:{'content-type':'application/json'},body:new TextEncoder().encode(JSON.stringify(value)).buffer};}}};
 globalThis.requestAnimationFrame=()=>1;
 const out=await esbuild.build({entryPoints:[fileURLToPath(new URL('../src/configuration/BusinessServerConnection.tsx',import.meta.url))],bundle:true,write:false,format:'cjs',platform:'node',packages:'external',loader:{'.css':'empty'}}),m={exports:{}};
 new Function('module','exports','require',out.outputFiles[0].text)(m,m.exports,id=>id==='react'?fake:require(id));
 const h={calls,render(){cursor=0;const tree=m.exports.BusinessServerConnection({windowsDesktop:true});while(effects.length)effects.shift()();return tree;},async settle(){for(let i=0;i<5;i++){await new Promise(resolve=>setImmediate(resolve));h.render();}}};
 t.after(()=>{for(const cell of cells)cell?.off?.();globalThis.window=previous;globalThis.requestAnimationFrame=oldRaf;});h.render();await h.settle();return h;
}
const button=(h,label)=>nodes(h.render()).find(n=>n.props?.children===label&&typeof n.props?.onClick==='function');
const field=(h,label)=>nodes(h.render()).find(n=>n.props?.['aria-label']===label&&n.props?.onChange);
const fill=(h,label,value)=>field(h,label).props.onChange({target:{value}});
const form=(h,label)=>nodes(h.render()).find(n=>n.type==='form'&&n.props['aria-label']===label);
const submit=f=>f.props.onSubmit({preventDefault(){},currentTarget:{querySelector(){return null;}}});

test('collapsed account password forms enforce Unicode boundaries on submit and retain admin-only reset',async t=>{
 const h=await accountHarness(t);
 assert.equal(form(h,'修改密码表单'),undefined);
 button(h,'修改密码').props.onClick();
 for(const [password,valid] of samples){
  fill(h,'当前密码','old');fill(h,'新密码',password);fill(h,'确认新密码',password);
  const before=h.calls.filter(c=>c.method==='POST').length;
  // Invalid values stay submittable so the form can show accessible field errors.
  assert.equal(nodes(form(h,'修改密码表单')).find(n=>n.props?.htmlType==='submit').props.disabled,false);
  submit(form(h,'修改密码表单'));await h.settle();
  assert.equal(h.calls.filter(c=>c.method==='POST').length-before,valid?1:0);
  if(valid)button(h,'修改密码').props.onClick();
  else assert.equal(field(h,'新密码').props['aria-invalid'],true);
 }
 button(h,'团队成员').props.onClick();await h.settle();
 assert.equal(form(h,'创建成员表单'),undefined);
 button(h,'创建成员').props.onClick();
 fill(h,'新成员用户名','synthetic-user');
 for(const [password,valid] of samples){
  fill(h,'新成员初始密码',password);
  const before=h.calls.filter(c=>c.method==='POST').length;
  submit(form(h,'创建成员表单'));await h.settle();
  assert.equal(h.calls.filter(c=>c.method==='POST').length-before,valid?1:0);
  if(valid){button(h,'创建成员').props.onClick();fill(h,'新成员用户名','synthetic-user');}
  else assert.equal(field(h,'新成员初始密码').props['aria-invalid'],true);
 }
 button(h,'刷新成员列表').props.onClick();await h.settle();
 button(h,'重置密码').props.onClick();
 for(const [password,valid] of samples){
  fill(h,'重置成员密码',password);
  const modal=nodes(h.render()).find(n=>n.props?.title?.startsWith?.('重置密码'));
  assert.ok(modal);assert.equal(modal.props.okButtonProps.disabled,!valid);
 }
});
