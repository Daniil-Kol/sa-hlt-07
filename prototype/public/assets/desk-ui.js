import {installDisclosures} from './desk-motion.js';
installDisclosures();
export const icon=name=>`<svg class="ds-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/desk-icons.svg#${name}"/></svg>`;
export function enhanceUI(root=document){
 if(document.body?.classList.contains('desk-demo'))return;
 root.querySelectorAll('button,a.button').forEach(el=>{if(el.matches('.inline-button,.text-link,.title-button,.restore-request'))return;el.dataset.slot='button';el.dataset.variant=el.matches('.demo-scenarios button,.menu-toggle,.dialog-close')?'ghost':el.classList.contains('danger')?'destructive':el.matches('.primary,.dark')?'default':el.classList.contains('quiet')?'ghost':'outline';el.dataset.size=el.matches('.menu-toggle,.dialog-close')?'icon':el.classList.contains('small')?'sm':'default';});
 root.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=hidden]),textarea,select').forEach(el=>el.dataset.slot=el.tagName==='TEXTAREA'?'textarea':el.tagName==='SELECT'?'select':'input');
 root.querySelectorAll('.panel,.stat,.product-example,.research-card,.feature-card,.onboarding,.contact-panel,.auth-card,.example-project').forEach(el=>{el.dataset.slot='card';if(el.classList.contains('emphasis'))el.dataset.variant='accent';});
 root.querySelectorAll('.badge').forEach(el=>{el.dataset.slot='badge';if(el.classList.contains('orange'))el.dataset.variant='warning';});
 root.querySelectorAll('table').forEach(el=>el.dataset.slot='table');root.querySelectorAll('dialog').forEach(el=>el.dataset.slot='dialog');
 if(root.tagName==='DIALOG')root.dataset.slot='dialog';
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>enhanceUI(),{once:true});else enhanceUI();
