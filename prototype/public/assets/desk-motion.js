const dialogs=new WeakMap(),disclosures=new WeakMap(),pages=new WeakMap();
export const reducedMotion=()=>typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches;
export function playMotion(element,frames,{duration=180,...options}={}){
 if(!element?.animate||reducedMotion())return null;
 return element.animate(frames,{duration,easing:'cubic-bezier(.2,.8,.2,1)',...options});
}
export function openDialogMotion(dialog,replacement=false){
 const previous=dialogs.get(dialog);previous?.animation?.cancel();dialogs.delete(dialog);dialog.classList.remove('dialog-leaving','dialog-entering');if(!replacement)dialog.classList.add('dialog-entering');
 const el=replacement?dialog.querySelector('.dialog-body'):dialog,animation=playMotion(el,replacement?[{opacity:.45},{opacity:1}]:[{opacity:0,transform:'translateY(12px) scale(.98)'},{opacity:1,transform:'translateY(0) scale(1)'}],{duration:replacement?140:220});
 const token={animation};dialogs.set(dialog,token);
 (animation?.finished||Promise.resolve()).catch(()=>{}).then(()=>{if(dialogs.get(dialog)===token){dialog.classList.remove('dialog-entering');dialogs.delete(dialog);}});
}
export function closeDialogMotion(dialog,finish){
 if(dialogs.get(dialog)?.closing)return;
 const previous=dialogs.get(dialog);previous?.animation?.cancel();dialog.classList.remove('dialog-entering');dialog.classList.add('dialog-leaving');
 const animation=playMotion(dialog,[{opacity:1,transform:'translateY(0) scale(1)'},{opacity:0,transform:'translateY(8px) scale(.985)'}],{duration:150}),token={animation,closing:true};dialogs.set(dialog,token);
 (animation?.finished||Promise.resolve()).catch(()=>{}).then(()=>{if(dialogs.get(dialog)!==token)return;dialogs.delete(dialog);dialog.classList.remove('dialog-leaving');finish();});
}
export function revealPage(main){
 pages.get(main)?.cancel();const animation=playMotion(main,[{opacity:0,transform:'translateY(6px)'},{opacity:1,transform:'translateY(0)'}],{duration:200});if(animation)pages.set(main,animation);
}
export function toggleDisclosure(details){
 const old=disclosures.get(details),height=details.getBoundingClientRect().height,want=!(old?.want??details.open);old?.animation?.cancel();
 const summary=details.querySelector(':scope > summary');if(!summary)return;
 if(reducedMotion()||!details.animate){details.open=want;return;}
 details.open=true;details.classList.add('disclosure-moving');
 const end=want?details.getBoundingClientRect().height:summary.getBoundingClientRect().height+parseFloat(getComputedStyle(details).paddingTop||0)+parseFloat(getComputedStyle(details).paddingBottom||0)+parseFloat(getComputedStyle(details).borderTopWidth||0)+parseFloat(getComputedStyle(details).borderBottomWidth||0),animation=playMotion(details,[{height:height+'px'},{height:end+'px'}],{duration:210}),token={want,animation};disclosures.set(details,token);
 (animation?.finished||Promise.resolve()).catch(()=>{}).then(()=>{if(disclosures.get(details)!==token)return;details.open=want;details.classList.remove('disclosure-moving');disclosures.delete(details);});
}
let installed=false;
export function installDisclosures(){
 if(installed||typeof document==='undefined')return;installed=true;
 document.addEventListener('click',event=>{const summary=event.target.closest?.('summary');if(!summary||summary.parentElement?.tagName!=='DETAILS'||event.target.closest('a,button,input,select,textarea'))return;event.preventDefault();toggleDisclosure(summary.parentElement);});
}
