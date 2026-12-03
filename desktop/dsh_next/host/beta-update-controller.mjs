import {join} from 'node:path';
import {createInternalBetaUpdater} from './internal-beta-updater.mjs';

const ERRORS={api_rate_limited:'\u0047itHub \u66f4\u65b0\u63a5\u53e3\u6682\u65f6\u9650\u6d41\uff0c\u5b98\u65b9\u540e\u5907\u68c0\u67e5\u672a\u5b8c\u6210\uff0c\u8bf7\u7a0d\u540e\u91cd\u8bd5\u3002',
 windows_security_unavailable:'\u65e0\u6cd5\u4fdd\u7559 Windows \u4e0b\u8f7d\u5b89\u5168\u6807\u8bb0\uff0c\u5df2\u963b\u6b62\u542f\u52a8\u5b89\u88c5\u3002',
 network_error:'无法连接 GitHub 更新服务，请稍后重试。',
 invalid_release:'更新服务返回的信息不完整，未下载或安装任何程序。',
 release_not_ready:'发现发布记录，但 Windows 内测更新包尚未准备完整，请联系维护者。',
 unverified_release:'发行包缺少可验证的 SHA-256，已停止更新。',
 checksum_mismatch:'更新包校验不一致，已阻止安装，请联系维护者。',
 unsafe_cache:'更新缓存目录不安全，已阻止更新。',
 cache_full:'更新缓存过多，请稍后重试或联系维护者。',
 invalid_installer:'更新包大小或文件格式不正确，已阻止安装。',
 install_failed:'无法启动安装向导。Somnus 仍保持运行，请重试。',
 update_failed:'更新操作未完成，请稍后重试。',
};
export function createBetaUpdateController({app,dialog,getWindow=()=>undefined,platform=process.platform,request,launch}){
 let interactive=false,timer,quietScheduled=false,progressOpen=false;
 const supported=platform==='win32'&&process.arch==='x64';
 const state=createInternalBetaUpdater({currentVersion:app.getVersion(),cacheDir:join(app.getPath('userData'),'updates-internal-beta'),
  request,launch,quit:()=>app.quit(),onState:value=>{
   const window=getWindow();if(!window||window.isDestroyed())return;
   window.setProgressBar(value.phase==='downloading'?Math.max(0,Math.min(1,(value.percent||0)/100)):-1);
  }});
 async function box(options){
  const parent=getWindow(),config={title:'Somnus 更新',noLink:true,...options};
  return parent&&!parent.isDestroyed()&&parent.isVisible?.()!==false?dialog.showMessageBox(parent,config):dialog.showMessageBox(config);
 }
 async function display(value){
  if(value.phase==='available'){
   const choice=await box({type:'question',message:'发现 Somnus '+value.version,
    detail:'下载约 '+Math.ceil(value.size/1024/1024)+' MB。\n这是未进行企业代码签名的内测更新。文件固定来自 GitHub GSXTY/Somnus-Releases，下载后会核对 SHA-256；哈希校验不等于企业签名。\n下载期间可以继续使用，不会自动关闭应用。是否下载？',
    buttons:['下载更新','暂不下载'],defaultId:1,cancelId:1});
   if(choice.response!==0)return;
   return display(await state.download());
  }
  if(value.phase==='downloaded'){
   const choice=await box({type:'warning',message:'更新已下载并通过 SHA-256 校验',
    detail:'请先保存正在进行的工作。确认后 Somnus 将正常退出并打开安装向导，未完成的任务会随应用退出而停止。\n首次从便携目录迁移时，请按向导安装；原便携目录不会被本更新器改写。账号和本地文档仍保留在原用户资料目录。\n此内测包尚无企业代码签名，请正常处理 Windows 安全提示；程序不会绕过它们。',
    buttons:['安装并退出 Somnus','稍后安装'],defaultId:1,cancelId:1});
   if(choice.response!==0)return;
   const installed=await state.install();if(installed.phase==='error')await display(installed);return;
  }
  const message=value.phase==='current'?'暂无高于当前版本的已发布内测更新。':
   value.phase==='no-release'?'更新仓库暂未提供可安装的新发行包。':
   value.phase==='downloading'?'更新正在下载，您可以继续使用 Somnus。':
   value.phase==='checking'?'正在检查更新，请稍候。':
   value.phase==='installing'?'安装向导正在启动。':ERRORS[value.code]||ERRORS.update_failed;
  await box({type:value.phase==='error'?'error':'info',message,detail:'当前版本：'+app.getVersion(),buttons:['知道了'],defaultId:0});
 }
 return {
  getState:state.getState,
  async checkForUpdates({interactive:show=true}={}){
   if(!supported){if(show)await box({type:'info',message:'当前运行平台暂不支持 Windows 内测更新。',buttons:['知道了']});return;}
   if(show&&interactive){if(state.getState().phase==='downloading'&&!progressOpen){progressOpen=true;try{await box({type:'info',message:'\u66f4\u65b0\u6b63\u5728\u4e0b\u8f7d\uff08'+Math.floor(state.getState().percent||0)+'%\uff09',detail:'\u60a8\u53ef\u4ee5\u7ee7\u7eed\u4f7f\u7528 Somnus\u3002\u4e0b\u8f7d\u5b8c\u6210\u540e\u4f1a\u518d\u6b21\u8be2\u95ee\u662f\u5426\u5b89\u88c5\uff0c\u4e0d\u4f1a\u81ea\u52a8\u5173\u95ed\u3002',buttons:['\u77e5\u9053\u4e86']});}finally{progressOpen=false;}}return;} if(show)interactive=true;
   try{const value=await state.check();if(show)await display(value);}
   catch{if(show)await display({phase:'error',code:'update_failed'});}
   finally{if(show)interactive=false;}
  },
  scheduleQuietCheck(){if(!supported||quietScheduled)return;quietScheduled=true;timer=setTimeout(()=>{timer=undefined;void this.checkForUpdates({interactive:false});},15000);timer.unref?.();},
  dispose(){if(timer)clearTimeout(timer);timer=undefined;},
 };
}
